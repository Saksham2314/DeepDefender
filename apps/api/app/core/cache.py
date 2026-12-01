"""Redis-backed counters and short-lived cache, with an in-process fallback.

Redis is used when REDIS_URL is set and reachable (docker-compose,
production). Without it (local dev, tests) a thread-safe in-memory store
gives the same semantics for a single API process.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from collections import OrderedDict

from app.core.config import get_settings

logger = logging.getLogger("cdd.cache")


class _MemoryStore:
    def __init__(self, max_items: int = 5000):
        self._lock = threading.Lock()
        self._data: OrderedDict[str, tuple[float, str]] = OrderedDict()
        self._max = max_items

    def _purge(self, now: float) -> None:
        for k in [k for k, (exp, _) in self._data.items() if exp <= now]:
            self._data.pop(k, None)

    def incr_window(self, key: str, window_s: int, amount: int = 1) -> int:
        now = time.time()
        with self._lock:
            exp, val = self._data.get(key, (0.0, "0"))
            if exp <= now:
                exp, val = now + window_s, "0"
            val = str(int(val) + amount)
            self._data[key] = (exp, val)
            return int(val)

    def get(self, key: str) -> str | None:
        now = time.time()
        with self._lock:
            item = self._data.get(key)
            if not item or item[0] <= now:
                self._data.pop(key, None)
                return None
            self._data.move_to_end(key)
            return item[1]

    def set(self, key: str, value: str, ttl_s: int) -> None:
        with self._lock:
            self._data[key] = (time.time() + ttl_s, value)
            self._data.move_to_end(key)
            if len(self._data) > self._max:
                self._purge(time.time())
                while len(self._data) > self._max:
                    self._data.popitem(last=False)

    def delete_prefix(self, prefix: str) -> None:
        with self._lock:
            for k in [k for k in self._data if k.startswith(prefix)]:
                self._data.pop(k, None)


class _RedisStore:
    def __init__(self, client):
        self._r = client

    def incr_window(self, key: str, window_s: int, amount: int = 1) -> int:
        pipe = self._r.pipeline()
        pipe.incrby(key, amount)
        pipe.expire(key, window_s, nx=True)
        count, _ = pipe.execute()
        return int(count)

    def get(self, key: str) -> str | None:
        return self._r.get(key)

    def set(self, key: str, value: str, ttl_s: int) -> None:
        self._r.set(key, value, ex=ttl_s)

    def delete_prefix(self, prefix: str) -> None:
        for k in self._r.scan_iter(match=f"{prefix}*", count=500):
            self._r.delete(k)


_store = None
_backend = "memory"


def store():
    global _store, _backend
    if _store is None:
        url = get_settings().redis_url
        if url:
            try:
                import redis

                client = redis.Redis.from_url(url, decode_responses=True, socket_timeout=2)
                client.ping()
                _store, _backend = _RedisStore(client), "redis"
            except Exception as exc:  # noqa: BLE001 - degrade, never crash startup
                logger.warning("Redis unavailable (%s); using in-memory store.", exc)
        if _store is None:
            _store, _backend = _MemoryStore(), "memory"
    return _store


def backend_name() -> str:
    store()
    return _backend


def cache_get_json(key: str):
    raw = store().get(key)
    return json.loads(raw) if raw else None


def cache_set_json(key: str, value, ttl_s: int) -> None:
    if ttl_s > 0:
        store().set(key, json.dumps(value), ttl_s)


def reset_for_tests() -> None:
    global _store, _backend
    _store, _backend = None, "memory"

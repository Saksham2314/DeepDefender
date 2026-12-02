"""Run the CDD native engine on this machine and connect it to the live API.

    python services/native-engine/run_local.py

1. Starts the engine service on 127.0.0.1:7861 (GPU with the original weights
   if CUDA is available, otherwise the ONNX bundle on CPU).
2. Opens a free Cloudflare quick tunnel to it (needs `cloudflared` on PATH;
   no Cloudflare account). The tunnel's public URL changes on every start.
3. Reports that URL to the API every 60 s (POST /native-engine/heartbeat with
   the engine key), so "CDD Native" and "Hybrid" work while this runs. When it
   stops (Ctrl+C), it tells the API right away; if the machine just goes off,
   the API notices within NATIVE_ENGINE_STALE_S and uses Claude meanwhile.

The engine key is read from services/native-engine/.engine_key (git-ignored),
or CDD_ENGINE_KEY. The API must have the same value as NATIVE_ENGINE_KEY.
Page text sent for classification is never logged or stored here.
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import sys
import threading
import time

import httpx

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
KEY_FILE = os.path.join(HERE, ".engine_key")
DEFAULT_API = "https://codemix-deepdefender-api.vercel.app/api/v1"
TUNNEL_RE = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com")
HEARTBEAT_S = 60


def log(msg: str) -> None:
    print(time.strftime("%H:%M:%S"), msg, flush=True)


def engine_key() -> str:
    key = os.environ.get("CDD_ENGINE_KEY") or (open(KEY_FILE, encoding="utf-8").read().strip() if os.path.exists(KEY_FILE) else "")
    if len(key) < 24:
        sys.exit(f"No engine key: put the API's NATIVE_ENGINE_KEY in {KEY_FILE} (or set CDD_ENGINE_KEY).")
    return key


def start_service(port: int, key: str) -> None:
    os.environ["CDD_ENGINE_KEY"] = key
    import uvicorn

    import app as service

    server = uvicorn.Server(uvicorn.Config(service.app, host="127.0.0.1", port=port, log_level="warning", access_log=False))
    threading.Thread(target=server.run, daemon=True).start()
    while True:
        try:
            h = httpx.get(f"http://127.0.0.1:{port}/health", timeout=5).json()
            if h["status"] == "ready":
                log(f"engine ready: {h['backend']}, models {', '.join(h['models'])} (loaded in {h['loaded_in_s']} s)")
                return
            if h["status"] == "error":
                sys.exit(f"engine failed to load: {h['error']}")
        except httpx.HTTPError:
            pass
        time.sleep(0.5)


def cloudflared_path() -> str:
    found = shutil.which("cloudflared")
    if found:
        return found
    for guess in (r"C:\Program Files (x86)\cloudflared\cloudflared.exe", r"C:\Program Files\cloudflared\cloudflared.exe"):
        if os.path.exists(guess):
            return guess
    sys.exit("cloudflared not found. Install it: winget install --id Cloudflare.cloudflared")


class Tunnel:
    def __init__(self, port: int):
        self.port, self.proc, self.url = port, None, None

    def start(self) -> str:
        self.url = None
        self.proc = subprocess.Popen(
            [cloudflared_path(), "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{self.port}"],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
        )
        found = threading.Event()

        def read():
            for line in self.proc.stdout:
                m = TUNNEL_RE.search(line)
                if m and not self.url:
                    self.url = m.group(0)
                    found.set()

        threading.Thread(target=read, daemon=True).start()
        if not found.wait(60):
            self.stop()
            raise RuntimeError("cloudflared did not report a tunnel URL within 60 s")
        # the new hostname can take a few seconds to resolve
        for _ in range(60):
            try:
                if httpx.get(self.url + "/health", timeout=10).status_code == 200:
                    return self.url
            except httpx.HTTPError:
                pass
            time.sleep(2)
        self.stop()
        raise RuntimeError("the tunnel URL never answered")

    def alive(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def stop(self) -> None:
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(10)
            except subprocess.TimeoutExpired:
                self.proc.kill()


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--api", default=os.environ.get("CDD_API", DEFAULT_API))
    ap.add_argument("--port", type=int, default=7861)
    args = ap.parse_args()
    key = engine_key()
    auth = {"Authorization": f"Bearer {key}"}

    start_service(args.port, key)
    tunnel = Tunnel(args.port)
    backend = httpx.get(f"http://127.0.0.1:{args.port}/health", timeout=5).json()["backend"]
    backend_short = "gpu" if backend.startswith("gpu") else "cpu"
    connected = False
    try:
        while True:
            if not tunnel.alive():
                try:
                    url = tunnel.start()
                except RuntimeError as exc:  # quick tunnels are best-effort: try again
                    tunnel.stop()
                    log(f"tunnel failed: {exc}; retrying in 15 s")
                    time.sleep(15)
                    continue
                log(f"tunnel up: {url}")
                connected = False
            try:
                r = httpx.post(f"{args.api}/native-engine/heartbeat", json={"url": tunnel.url, "backend": backend_short},
                               headers=auth, timeout=20)
                if r.status_code == 401:
                    sys.exit("The API rejected the engine key: NATIVE_ENGINE_KEY on the API must match .engine_key.")
                if r.status_code != 200:
                    log(f"heartbeat failed: HTTP {r.status_code} {r.text[:120]}")
                    connected = False
                elif not connected:
                    log("connected to the API: CDD Native and Hybrid are online (Ctrl+C to stop)")
                    connected = True
            except httpx.HTTPError as exc:
                log(f"heartbeat failed: {type(exc).__name__} (will retry)")
                connected = False
            for _ in range(HEARTBEAT_S):
                if not tunnel.alive():
                    log("tunnel dropped, reopening")
                    break
                time.sleep(1)
    except KeyboardInterrupt:
        log("stopping")
    finally:
        try:
            httpx.request("DELETE", f"{args.api}/native-engine/heartbeat", headers=auth, timeout=10)
            log("told the API the engine is offline (Claude takes over)")
        except httpx.HTTPError:
            pass
        tunnel.stop()


if __name__ == "__main__":
    main()

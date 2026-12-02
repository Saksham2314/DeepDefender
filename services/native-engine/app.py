"""HTTP service for the CDD native engine (runs as a Hugging Face Docker Space).

    POST /classify   {"texts": ["...", ...]}   (Authorization: Bearer $CDD_ENGINE_KEY)
    GET  /health

The model bundle is either baked next to this file (./bundle) or downloaded at
startup from the private Hugging Face model repo named by $MODEL_REPO (using
the Space secret $HF_TOKEN). Loading happens in the background so /health
answers immediately; /classify returns 503 until the models are ready.
Texts are never logged or stored.
"""

from __future__ import annotations

import hmac
import os
import threading
import time

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from native import NativeEngine

HERE = os.path.dirname(os.path.abspath(__file__))
MAX_TEXTS = 40
MAX_CHARS = 5000

app = FastAPI(title="CDD native engine", docs_url=None, redoc_url=None)
_state: dict = {"engine": None, "backend": None, "error": None, "loaded_in_s": None}


def _bundle_dir() -> str:
    local = os.path.join(HERE, "bundle")
    if os.path.exists(os.path.join(local, "stacking.json")):
        return local
    from huggingface_hub import snapshot_download

    return snapshot_download(repo_id=os.environ["MODEL_REPO"], token=os.environ.get("HF_TOKEN"))


def _engine():
    """CDD_BACKEND=gpu|onnx|auto (default auto): the original fine-tuned weights on
    a CUDA GPU when available (CDD_MODELS_DIR), otherwise the ONNX bundle on CPU."""
    want = os.environ.get("CDD_BACKEND", "auto")
    models_dir = os.environ.get("CDD_MODELS_DIR", os.path.join(HERE, "..", "..", "artifacts", "models"))
    bundle = _bundle_dir()
    if want in ("auto", "gpu"):
        try:
            import torch

            if torch.cuda.is_available() and os.path.isdir(models_dir):
                from native import TorchEngine

                return TorchEngine(models_dir, bundle), f"gpu ({torch.cuda.get_device_name(0)})"
        except ImportError:
            pass
        if want == "gpu":
            raise RuntimeError("CDD_BACKEND=gpu but no CUDA GPU / torch / model weights are available")
    return NativeEngine(bundle), "cpu (onnx)"


def _load() -> None:
    started = time.time()
    try:
        _state["engine"], _state["backend"] = _engine()
        _state["loaded_in_s"] = round(time.time() - started, 1)
    except Exception as exc:  # surfaced on /health, never crashes the server
        _state["error"] = f"{type(exc).__name__}: {exc}"[:300]


threading.Thread(target=_load, daemon=True).start()


class ClassifyIn(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=MAX_TEXTS)


@app.get("/health")
def health():
    eng = _state["engine"]
    return {
        "status": "ready" if eng else ("error" if _state["error"] else "loading"),
        "models": eng.order if eng else [],
        "backend": _state["backend"],
        "loaded_in_s": _state["loaded_in_s"],
        "error": _state["error"],
    }


@app.post("/classify")
def classify(body: ClassifyIn, authorization: str = Header(default="")):
    key = os.environ.get("CDD_ENGINE_KEY", "")
    if not key or not hmac.compare_digest(authorization.encode(), f"Bearer {key}".encode()):
        raise HTTPException(401, "unauthorized")
    eng = _state["engine"]
    if eng is None:
        raise HTTPException(503, _state["error"] or "models are loading")
    if any(len(t) > MAX_CHARS for t in body.texts):
        raise HTTPException(422, f"each text may have at most {MAX_CHARS} characters")
    started = time.time()
    results = eng.classify(body.texts)
    return {"results": results, "models": eng.order, "backend": _state["backend"], "ms": int((time.time() - started) * 1000)}

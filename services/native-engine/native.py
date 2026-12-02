"""CDD native engine: the trained XLM-R / IndicBERT v2 / mBERT classifiers and
their stacking meta-classifier, running as int8 ONNX on CPU.

Mirrors the training pipeline exactly:
  * text cleaning = src/preprocessing.py with configs/config.yaml defaults
    (lowercase, URLs and @mentions removed, '#' dropped, whitespace collapsed);
  * each model sees the cleaned text, truncated to its max_length (128);
  * meta-classifier = multinomial LogisticRegression over the 9 base-model
    probabilities in the order of stacks.baseline.
"""

from __future__ import annotations

import json
import os
import re
import threading

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

_URL_RE = re.compile(r"https?://\S+|www\.\S+")
_MENTION_RE = re.compile(r"@\w+")
_HASHTAG_RE = re.compile(r"#(\w+)")
_WS_RE = re.compile(r"\s+")


def clean_text(text: str) -> str:
    t = _URL_RE.sub("", str(text or ""))
    t = _MENTION_RE.sub("", t)
    t = _HASHTAG_RE.sub(r"\1", t)
    return _WS_RE.sub(" ", t.lower()).strip()


def _softmax(x: np.ndarray) -> np.ndarray:
    e = np.exp(x - x.max(axis=-1, keepdims=True))
    return e / e.sum(axis=-1, keepdims=True)


class _Base:
    def __init__(self, folder: str, threads: int):
        self.meta = json.load(open(os.path.join(folder, "meta.json"), encoding="utf-8"))
        self.tok = Tokenizer.from_file(os.path.join(folder, "tokenizer.json"))
        self.tok.enable_truncation(max_length=self.meta["max_length"])
        self.tok.no_padding()
        so = ort.SessionOptions()
        so.intra_op_num_threads = threads
        so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        self.sess = ort.InferenceSession(os.path.join(folder, "model.onnx"), so, providers=["CPUExecutionProvider"])

    def probs(self, texts: list[str]) -> np.ndarray:
        encs = self.tok.encode_batch(texts)
        width = max(len(e.ids) for e in encs)
        ids = np.full((len(encs), width), self.meta["pad_id"], dtype=np.int64)
        mask = np.zeros((len(encs), width), dtype=np.int64)
        for i, e in enumerate(encs):
            ids[i, : len(e.ids)] = e.ids
            mask[i, : len(e.ids)] = 1
        (logits,) = self.sess.run(["logits"], {"input_ids": ids, "attention_mask": mask})
        return _softmax(logits.astype(np.float64))


class NativeEngine:
    """Thread-safe; models are loaded once."""

    def __init__(self, bundle: str, threads: int | None = None):
        threads = threads or max(1, (os.cpu_count() or 2))
        stack = json.load(open(os.path.join(bundle, "stacking.json"), encoding="utf-8"))
        self.order = stack["models"]
        self.classes = stack["classes"]
        self.coef = np.asarray(stack["coef"], dtype=np.float64)
        self.intercept = np.asarray(stack["intercept"], dtype=np.float64)
        self.models = {k: _Base(os.path.join(bundle, k), threads) for k in self.order}
        self._lock = threading.Lock()

    def classify(self, texts: list[str], batch: int = 16) -> list[dict]:
        cleaned = [clean_text(t) or "." for t in texts]
        per_model: dict[str, np.ndarray] = {}
        with self._lock:
            for k in self.order:
                parts = [self.models[k].probs(cleaned[i : i + batch]) for i in range(0, len(cleaned), batch)]
                per_model[k] = np.concatenate(parts, axis=0)
        return self._combine(texts, per_model)

    def _combine(self, texts: list[str], per_model: dict) -> list[dict]:
        feats = np.concatenate([per_model[k] for k in self.order], axis=1)
        ens = _softmax(feats @ self.coef.T + self.intercept)
        out = []
        for i in range(len(texts)):
            p = ens[i]
            j = int(p.argmax())
            out.append({
                "classification": self.classes[j],
                "confidence": float(p[j]),
                "probabilities": {c: float(p[n]) for n, c in enumerate(self.classes)},
                "models": {k: {c: float(per_model[k][i][n]) for n, c in enumerate(self.classes)} for k in self.order},
            })
        return out


class TorchEngine(NativeEngine):
    """Same models and output as NativeEngine, from the original fine-tuned
    weights (artifacts/models/*/final) on a CUDA GPU in fp16. Used by
    run_local.py when a GPU is available; needs torch + transformers."""

    def __init__(self, models_root: str, bundle: str, dtype: str = "float16"):
        import torch
        from transformers import AutoModelForSequenceClassification, AutoTokenizer

        stack = json.load(open(os.path.join(bundle, "stacking.json"), encoding="utf-8"))
        self.order, self.classes = stack["models"], stack["classes"]
        self.coef = np.asarray(stack["coef"], dtype=np.float64)
        self.intercept = np.asarray(stack["intercept"], dtype=np.float64)
        self._torch = torch
        self._dtype = getattr(torch, dtype)
        self.models = {}
        for k in self.order:
            src = os.path.join(models_root, k, "final")
            cfg = json.load(open(os.path.join(src, "training_config.json"), encoding="utf-8"))
            model = AutoModelForSequenceClassification.from_pretrained(src, dtype=self._dtype).to("cuda").eval()
            self.models[k] = (AutoTokenizer.from_pretrained(src), model, cfg["max_length"])
        self._lock = threading.Lock()

    def classify(self, texts: list[str], batch: int = 32) -> list[dict]:
        torch = self._torch
        cleaned = [clean_text(t) or "." for t in texts]
        per_model = {}
        with self._lock, torch.inference_mode():
            for k in self.order:
                tok, model, max_len = self.models[k]
                parts = []
                for i in range(0, len(cleaned), batch):
                    enc = tok(cleaned[i : i + batch], truncation=True, max_length=max_len, padding=True, return_tensors="pt").to("cuda")
                    parts.append(torch.softmax(model(**enc).logits.float(), dim=-1).cpu().numpy().astype(np.float64))
                per_model[k] = np.concatenate(parts, axis=0)
        return self._combine(texts, per_model)

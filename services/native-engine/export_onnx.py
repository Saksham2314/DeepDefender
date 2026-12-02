"""Export the trained CDD models (XLM-R, IndicBERT v2, mBERT + stacking
meta-classifier) to a compact, CPU-friendly bundle for the native engine.

    python services/native-engine/export_onnx.py            # -> services/native-engine/bundle/

For each base model: ONNX export, plus its tokenizer.json. mBERT is quantized to
uint8 (per-channel, reduced range; 97% same top class as fp32). XLM-R and
IndicBERT stay fp32: every int8 variant tried changed too many of their
predictions (88% / 74% same top class), see validate.py.
The LogisticRegression meta-classifier is written as plain JSON weights (no scikit-learn needed at inference time).

The original safetensors / joblib files are only read, never modified.
"""

from __future__ import annotations

import json
import os
import shutil
import sys

import joblib
import torch
from onnxruntime.quantization import QuantType, quantize_dynamic
from transformers import AutoModelForSequenceClassification, AutoTokenizer

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(os.path.dirname(__file__), "bundle")
STACK = ["xlm_roberta", "indicbert", "mbert"]  # configs/models.yaml -> stacks.baseline (order matters)
QUANTIZE = {"mbert"}


class _Logits(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, input_ids, attention_mask):
        return self.model(input_ids=input_ids, attention_mask=attention_mask).logits


def export(key: str) -> dict:
    src = os.path.join(ROOT, "artifacts", "models", key, "final")
    dst = os.path.join(OUT, key)
    os.makedirs(dst, exist_ok=True)
    tok = AutoTokenizer.from_pretrained(src)
    model = AutoModelForSequenceClassification.from_pretrained(src).eval()
    cfg = json.load(open(os.path.join(src, "training_config.json"), encoding="utf-8"))
    enc = tok(["abe tu kya kar raha hai", "nice video bhai"], padding=True, return_tensors="pt")
    fp32 = os.path.join(dst, "model.fp32.onnx")
    torch.onnx.export(
        _Logits(model), (enc["input_ids"], enc["attention_mask"]), fp32,
        input_names=["input_ids", "attention_mask"], output_names=["logits"],
        dynamic_axes={"input_ids": {0: "b", 1: "t"}, "attention_mask": {0: "b", 1: "t"}, "logits": {0: "b"}},
        opset_version=17, dynamo=False,
    )
    final = os.path.join(dst, "model.onnx")
    if key in QUANTIZE:
        quantize_dynamic(fp32, final, weight_type=QuantType.QUInt8, per_channel=True, reduce_range=True,
                         op_types_to_quantize=["MatMul", "Gather"])
        os.remove(fp32)
        for extra in [p for p in os.listdir(dst) if p.endswith(".data")]:
            os.remove(os.path.join(dst, extra))  # fp32 external weights, now inside model.onnx
    else:
        os.replace(fp32, final)
    shutil.copy(os.path.join(src, "tokenizer.json"), os.path.join(dst, "tokenizer.json"))
    meta = {
        "key": key,
        "checkpoint": cfg["checkpoint"],
        "max_length": cfg["max_length"],
        "classes": cfg["classes"],
        "pad_id": tok.pad_token_id,
    }
    json.dump(meta, open(os.path.join(dst, "meta.json"), "w"), indent=1)
    size = os.path.getsize(os.path.join(dst, "model.onnx")) / 1e6
    print(f"[export] {key}: {'uint8' if key in QUANTIZE else 'fp32'} {size:.0f} MB")
    return meta


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    keys = sys.argv[1:] or STACK
    for key in keys:
        export(key)
    stack = joblib.load(os.path.join(ROOT, "artifacts", "stacking", "meta_classifier.joblib"))
    lr = stack["model"]
    json.dump({
        "models": STACK,
        "classes": stack["classes"],
        "feature_columns": stack["feature_columns"],
        "coef": lr.coef_.tolist(),
        "intercept": lr.intercept_.tolist(),
    }, open(os.path.join(OUT, "stacking.json"), "w"), indent=1)
    print("[export] stacking.json written")


if __name__ == "__main__":
    main()

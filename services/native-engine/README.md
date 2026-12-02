---
title: CDD Native Engine
emoji: 🛡️
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
---

# CDD native engine

DeepDefender's own Hinglish aggression classifiers (XLM-R, IndicBERT v2, mBERT
fine-tuned on NAG / CAG / OAG) and their stacking meta-classifier, served on CPU
with ONNX Runtime. Used by the CodeMix DeepDefender API for the "CDD Native" and
"Hybrid Intelligence" engines.

* `POST /classify` with `{"texts": [...]}` and `Authorization: Bearer <CDD_ENGINE_KEY>`
* `GET /health`

The model weights live in a private model repo (`MODEL_REPO`), downloaded at
startup with the `HF_TOKEN` Space secret. Texts are never logged or stored.

Rebuild the bundle: `python services/native-engine/export_onnx.py`, then check
it with `python services/native-engine/validate.py` (test split: macro-F1 0.652,
matching the original fp32 ensemble).

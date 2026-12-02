"""Check the int8 bundle against the original fp32 models on the test split.

    python services/native-engine/validate.py
"""
import os, sys, time
import numpy as np, pandas as pd
from sklearn.metrics import accuracy_score, f1_score

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, HERE)
from native import NativeEngine, clean_text  # noqa: E402

df = pd.read_csv(os.path.join(ROOT, "data", "splits", "test.csv"))
ref = pd.read_csv(os.path.join(ROOT, "data", "processed", "meta_features_test.csv"))
assert (df["id"].values == ref["id"].values).all()
# the service cleans raw text itself: it must reproduce the stored clean_text
same = (df["original_text"].astype(str).map(clean_text) == df["clean_text"].astype(str)).mean()
print(f"cleaning matches training clean_text: {same:.4f}")

eng = NativeEngine(os.path.join(HERE, "bundle"))
t = time.time()
res = eng.classify(df["original_text"].astype(str).tolist())
print(f"{len(df)} texts in {time.time() - t:.1f}s")
for k in eng.order:
    got = np.array([[r["models"][k][c] for c in eng.classes] for r in res])
    want = ref[[f"{k}_{c}" for c in eng.classes]].values
    agree = (got.argmax(1) == want.argmax(1)).mean()
    print(f"{k:12s} mean |p_int8 - p_fp32| = {np.abs(got - want).mean():.4f}   same top class {agree:.4f}")
pred = [r["classification"] for r in res]
print(f"ensemble int8: accuracy {accuracy_score(df['label'], pred):.4f}  macro-F1 {f1_score(df['label'], pred, average='macro'):.4f}  (fp32 reported: 0.6561 / 0.6518)")

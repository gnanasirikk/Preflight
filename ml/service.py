"""Preflight ML service: turns scan findings into a deployment risk level (LOW, MEDIUM, HIGH).

The model's raw score is not a calibrated probability (there are few failures to learn from), so
the service reports a level, with cut-offs set during training from cross-validated scores, and
how many repos at that level failed in testing.

Run (from the project folder):
    pip3 install fastapi uvicorn scikit-learn joblib pandas
    python3 ml/train.py                      # creates ml/model.joblib
    python3 -m uvicorn ml.service:app --port 8000

Then set ML_SERVICE_URL=http://localhost:8000 in .env.
"""
import os
import joblib
import numpy as np
from fastapi import FastAPI
from pydantic import BaseModel

HERE = os.path.dirname(os.path.abspath(__file__))
bundle = joblib.load(os.path.join(HERE, "model.joblib"))
model, FEATURES = bundle["model"], bundle["features"]
# Models trained before levels existed: fall back to the old fixed cut-offs.
LEVELS = bundle.get("levels", {"medium": 0.35, "high": 0.6})

app = FastAPI(title="Preflight ML service")

class ScanFeatures(BaseModel):
    pattern_counts: dict[str, int] = {}   # e.g. {"build-time-env-crash": 1}
    high: int = 0
    medium: int = 0
    low: int = 0

@app.get("/health")
def health():
    return {"status": "ok", "model": bundle["model_name"], "features": FEATURES, "levels": LEVELS}

@app.post("/predict")
def predict(f: ScanFeatures):
    row = []
    for name in FEATURES:
        if name == "high": row.append(f.high)
        elif name == "medium": row.append(f.medium)
        elif name == "low": row.append(f.low)
        else: row.append(f.pattern_counts.get(name, 0))
    score = float(model.predict_proba(np.array([row], dtype=float))[0][1])
    level = "HIGH" if score >= LEVELS["high"] else "MEDIUM" if score >= LEVELS["medium"] else "LOW"
    # score: the model's raw output, only for ranking and storage; show `level` and `observed`
    return {"level": level, "score": round(score, 3), "observed": LEVELS.get("observed", {}).get(level)}

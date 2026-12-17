"""Preflight ML service: turns scan findings into a failure probability.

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

app = FastAPI(title="Preflight ML service")

class ScanFeatures(BaseModel):
    pattern_counts: dict[str, int] = {}   # e.g. {"missing-env-var-declaration": 3}
    high: int = 0
    medium: int = 0
    low: int = 0

@app.get("/health")
def health():
    return {"status": "ok", "model": bundle["model_name"], "features": FEATURES}

@app.post("/predict")
def predict(f: ScanFeatures):
    row = []
    for name in FEATURES:
        if name == "high": row.append(f.high)
        elif name == "medium": row.append(f.medium)
        elif name == "low": row.append(f.low)
        else: row.append(f.pattern_counts.get(name, 0))
    p = float(model.predict_proba(np.array([row], dtype=float))[0][1])
    level = "HIGH" if p >= 0.6 else "MEDIUM" if p >= 0.35 else "LOW"
    return {"failure_probability": round(p, 3), "level": level}

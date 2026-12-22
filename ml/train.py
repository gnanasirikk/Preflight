"""Trains and evaluates the deployment-failure classifier on dataset/dataset.csv.

Positive class = "failed" (what we want to catch). Because the dataset is small, results use
repeated stratified 5-fold cross-validation: every score is measured on repos the model
did not see during training.

Run:  python3 ml/train.py        (from the project folder)
Output: ml/results/metrics.csv, ml/results/*.png, ml/model.joblib
"""
import json, os, warnings
import numpy as np, pandas as pd, joblib
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from sklearn.base import BaseEstimator, ClassifierMixin
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (accuracy_score, precision_score, recall_score, f1_score,
                             roc_auc_score, roc_curve, confusion_matrix)
from sklearn.model_selection import RepeatedStratifiedKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

warnings.filterwarnings("ignore")
HERE = os.path.dirname(os.path.abspath(__file__))
df = pd.read_csv(os.path.join(HERE, "..", "dataset", "dataset.csv"))
df["source"] = "dataset"

# Deploy outcomes recorded in the app (exported by scripts/export-outcomes.ts). A repo already in
# the dataset keeps its dataset row, so no repo is counted twice.
OUTCOMES = os.path.join(HERE, "..", "dataset", "outcomes.csv")
if os.path.exists(OUTCOMES):
    rec = pd.read_csv(OUTCOMES)
    if list(rec.columns) != list(df.columns[:-1]):
        raise SystemExit("dataset/outcomes.csv has different columns from dataset.csv: export it again with the current detectors")
    dup = rec["repo"].isin(df["repo"])
    rec = rec[~dup].assign(source="recorded")
    df = pd.concat([df, rec], ignore_index=True)
    print(f"Added {len(rec)} recorded outcomes ({int((rec['outcome'] == 'failed').sum())} failed)"
          + (f"; {int(dup.sum())} already in the dataset were left out" if dup.any() else ""))

# Failures whose root cause no detector can see (dependency install errors, build tooling,
# crashes inside Next.js) teach the model nothing about the findings, so they are left out.
# Root causes come from the build logs; see dataset/failure_causes.csv.
causes = pd.read_csv(os.path.join(HERE, "..", "dataset", "failure_causes.csv"))
out_of_scope = set(causes.loc[causes["in_scope"] == "no", "repo"])
dropped = df[(df["outcome"] == "failed") & df["repo"].isin(out_of_scope)]
df = df.drop(dropped.index).reset_index(drop=True)
print(f"Left out {len(dropped)} failures with causes no detector covers: {', '.join(dropped['repo'])}")

PATTERNS = [c for c in df.columns if c not in
            ("repo", "high", "medium", "low", "total_issues", "files_scanned", "risk_score", "outcome", "source")]
FEATURES = PATTERNS + ["high", "medium", "low"]
X = df[FEATURES].values.astype(float)
y = (df["outcome"] == "failed").astype(int).values
score = df["risk_score"].values.astype(float)
print(f"{len(df)} repos: {int(y.sum())} failed, {int((1 - y).sum())} succeeded")

class Majority(BaseEstimator, ClassifierMixin):
    """Baseline: always predicts the most common class."""
    def fit(self, X, y): self.c_ = int(round(np.mean(y))); self.p_ = float(np.mean(y)); return self
    def predict(self, X): return np.full(len(X), self.c_)
    def predict_proba(self, X): return np.tile([1 - self.p_, self.p_], (len(X), 1))

class RuleScore(BaseEstimator, ClassifierMixin):
    """Current Preflight risk score with a fixed cut-off (no learning): fails if score >= 50."""
    def fit(self, X, y): return self
    def predict(self, X): return (X[:, -1] >= 50).astype(int)
    def predict_proba(self, X): p = np.clip(X[:, -1] / 100, 0, 1); return np.c_[1 - p, p]

MODELS = {
    "Majority baseline": (Majority(), False),
    "Rule: risk score >= 50": (RuleScore(), True),
    "Logistic regression": (make_pipeline(StandardScaler(), LogisticRegression(C=0.5, class_weight="balanced", max_iter=1000)), False),
    "Random forest": (RandomForestClassifier(n_estimators=300, max_depth=3, min_samples_leaf=2,
                                              class_weight="balanced", random_state=0), False),
}
Xs = np.c_[X, score]  # extra last column used only by the rule baseline
# Every test fold needs at least one failure, so use fewer folds when failures are rare.
cv = RepeatedStratifiedKFold(n_splits=min(5, int(y.sum())), n_repeats=10, random_state=42)

rows, oof = [], {}
for name, (model, uses_score) in MODELS.items():
    acc, pre, rec, f1s, auc = [], [], [], [], []
    pooled_p, pooled_y = [], []
    for tr, te in cv.split(Xs, y):
        Xtr, Xte = (Xs if uses_score else X)[tr], (Xs if uses_score else X)[te]
        if uses_score: Xtr, Xte = Xs[tr], Xs[te]
        m = model.__class__(**model.get_params()) if not hasattr(model, "steps") else __import__("sklearn").base.clone(model)
        m.fit(Xtr, y[tr]); p = m.predict_proba(Xte)[:, 1]; pred = (p >= 0.5).astype(int)
        acc.append(accuracy_score(y[te], pred)); pre.append(precision_score(y[te], pred, zero_division=0))
        rec.append(recall_score(y[te], pred, zero_division=0)); f1s.append(f1_score(y[te], pred, zero_division=0))
        auc.append(roc_auc_score(y[te], p) if len(set(y[te])) > 1 else np.nan)
        pooled_p += list(p); pooled_y += list(y[te])
    rows.append({"Model": name, "Accuracy": np.mean(acc), "Precision": np.mean(pre), "Recall": np.mean(rec),
                 "F1": np.mean(f1s), "ROC-AUC": np.nanmean(auc), "Accuracy (std)": np.std(acc)})
    oof[name] = (np.array(pooled_y), np.array(pooled_p))

res = pd.DataFrame(rows).round(3)
res.to_csv(os.path.join(HERE, "results", "metrics.csv"), index=False)
print(res.to_string(index=False))

G, D, R = "#0a7a3d", "#12261a", "#c0392b"
plt.rcParams.update({"font.size": 10, "axes.spines.top": False, "axes.spines.right": False})

# 1. Metric comparison
fig, ax = plt.subplots(figsize=(8, 4.2), dpi=200)
metrics = ["Accuracy", "Precision", "Recall", "F1", "ROC-AUC"]
w = 0.2; cols = ["#b7c4bc", "#7fb99a", G, D]
for i, (_, r) in enumerate(res.iterrows()):
    ax.bar(np.arange(len(metrics)) + (i - 1.5) * w, [r[m] for m in metrics], w, label=r["Model"], color=cols[i])
ax.set_xticks(range(len(metrics))); ax.set_xticklabels(metrics); ax.set_ylim(0, 1.05)
ax.set_title("Model comparison (repeated 5-fold cross-validation)", fontweight="bold")
ax.legend(frameon=False, fontsize=8, ncol=2, loc="lower center"); fig.tight_layout()
fig.savefig(os.path.join(HERE, "results", "model_comparison.png")); plt.close(fig)

# 2. ROC curves
fig, ax = plt.subplots(figsize=(4.6, 4.2), dpi=200)
for (name, (yt, p)), c in zip(oof.items(), cols):
    if name == "Majority baseline": continue
    fpr, tpr, _ = roc_curve(yt, p); ax.plot(fpr, tpr, color=c, lw=2, label=f"{name} (AUC {roc_auc_score(yt, p):.2f})")
ax.plot([0, 1], [0, 1], "--", color="#999", lw=1); ax.set_xlabel("False positive rate"); ax.set_ylabel("True positive rate")
ax.set_title("ROC curves", fontweight="bold"); ax.legend(frameon=False, fontsize=7, loc="lower right"); fig.tight_layout()
fig.savefig(os.path.join(HERE, "results", "roc_curves.png")); plt.close(fig)

# 3. Confusion matrix of the best model (by F1), pooled across folds
best = res.sort_values("F1", ascending=False).iloc[0]["Model"]
yt, p = oof[best]; cm = confusion_matrix(yt, (p >= 0.5).astype(int)) / 10  # averaged over the 10 repeats
fig, ax = plt.subplots(figsize=(3.6, 3.4), dpi=200)
ax.imshow(cm, cmap="Greens")
for i in range(2):
    for j in range(2): ax.text(j, i, f"{cm[i, j]:.1f}", ha="center", va="center", color=D, fontsize=14, fontweight="bold")
ax.set_xticks([0, 1]); ax.set_xticklabels(["Pred. success", "Pred. failed"]); ax.set_yticks([0, 1]); ax.set_yticklabels(["Actual success", "Actual failed"])
ax.set_title(f"Confusion matrix\n{best}", fontweight="bold", fontsize=10); fig.tight_layout()
fig.savefig(os.path.join(HERE, "results", "confusion_matrix.png")); plt.close(fig)

# 4. Final model on all data + feature importance
rf = RandomForestClassifier(n_estimators=300, max_depth=3, min_samples_leaf=2, class_weight="balanced", random_state=0).fit(X, y)
lr = make_pipeline(StandardScaler(), LogisticRegression(C=0.5, class_weight="balanced", max_iter=1000)).fit(X, y)
imp = pd.Series(rf.feature_importances_, index=FEATURES).sort_values()
imp = imp[imp > 0]
fig, ax = plt.subplots(figsize=(6, 4), dpi=200)
ax.barh(imp.index, imp.values, color=G); ax.set_title("Which findings drive the prediction (random forest)", fontweight="bold", fontsize=10)
ax.set_xlabel("Importance"); fig.tight_layout(); fig.savefig(os.path.join(HERE, "results", "feature_importance.png")); plt.close(fig)

# Risk levels. With this few failures the model's scores are not calibrated probabilities (class
# weighting pushes them all up), so the app shows a level instead. Cut-offs come from each repo's
# cross-validated score (averaged over the repeats, never from a model that saw that repo):
#   MEDIUM: above 95% of the repos that deployed fine
#   HIGH:   the cut-off that separates failures best (highest F1)
# Each level also records how many repos in it failed, which is what the app shows.
def cv_scores(make_model):
    P = np.zeros((10, len(y)))
    for k, (tr, te) in enumerate(RepeatedStratifiedKFold(n_splits=min(5, int(y.sum())), n_repeats=10, random_state=42).split(X, y)):
        P[k // min(5, int(y.sum())), te] = make_model().fit(X[tr], y[tr]).predict_proba(X[te])[:, 1]
    return P.mean(0)

def risk_levels(p):
    cuts = np.unique(np.round(p, 4))
    mids = (cuts[:-1] + cuts[1:]) / 2 if len(cuts) > 1 else cuts
    high = max(mids, key=lambda t: (f1_score(y, (p >= t).astype(int), zero_division=0), t))
    medium = min(float(np.percentile(p[y == 0], 95)), high)
    def band(lo, hi):
        m = (p >= lo) & (p < hi)
        return {"repos": int(m.sum()), "failed": int(y[m].sum())}
    return {"medium": round(float(medium), 4), "high": round(float(high), 4),
            "observed": {"LOW": band(-1, medium), "MEDIUM": band(medium, high), "HIGH": band(high, 2)}}

# The service needs a learned model, so ship whichever learned model ranks repos best (ROC-AUC),
# and record whether it actually beats the rule score. If it does not, the app should treat the
# probability as experimental rather than as a prediction.
auc = res.set_index("Model")["ROC-AUC"]
learned = "Random forest" if auc["Random forest"] >= auc["Logistic regression"] else "Logistic regression"
chosen = rf if learned == "Random forest" else lr
beats_rule = bool(auc[learned] > max(auc["Rule: risk score >= 50"], 0.5))
make = (lambda: RandomForestClassifier(n_estimators=300, max_depth=3, min_samples_leaf=2, class_weight="balanced", random_state=0)) \
    if learned == "Random forest" else (lambda: make_pipeline(StandardScaler(), LogisticRegression(C=0.5, class_weight="balanced", max_iter=1000)))
levels = risk_levels(cv_scores(make))
print("Risk levels:", levels)
joblib.dump({"model": chosen, "features": FEATURES, "model_name": type(chosen).__name__,
             "cv_roc_auc": float(auc[learned]), "beats_rule_baseline": beats_rule, "levels": levels},
            os.path.join(HERE, "model.joblib"))
json.dump({"n": int(len(df)), "failed": int(y.sum()), "recorded_outcomes": int((df["source"] == "recorded").sum()), "left_out_failures": list(dropped["repo"]),
           "best_model": best, "shipped_model": learned, "shipped_cv_roc_auc": float(auc[learned]),
           "beats_rule_baseline": beats_rule, "levels": levels, "importance": imp.round(4).to_dict()},
          open(os.path.join(HERE, "results", "summary.json"), "w"), indent=2)
print("\nBest by F1:", best, "| Shipped:", learned, f"(ROC-AUC {auc[learned]:.3f}, beats rule score: {beats_rule})")
print("Top features:", dict(imp.sort_values(ascending=False).head(5).round(3)))

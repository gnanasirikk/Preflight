// A scan is treated as "predicted to fail" when its risk score reaches this value.
export const FAIL_THRESHOLD = 50;

// The ML service reports a risk level (LOW, MEDIUM, HIGH), not a probability: with few failures to
// learn from, its raw score is not calibrated. A HIGH level counts as "predicted to fail".
export const ML_FAIL_LEVEL = "HIGH";

export type MlLevel = "LOW" | "MEDIUM" | "HIGH";
export interface MlPrediction {
  level: MlLevel;
  // The model's raw score (0-1), stored for ranking; do not show it as a probability.
  score: number;
  // How many repos at this level failed when the model was tested.
  observed?: { repos: number; failed: number } | null;
}

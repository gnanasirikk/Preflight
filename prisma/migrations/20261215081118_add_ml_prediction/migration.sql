-- AlterTable
ALTER TABLE "DeploymentOutcome" ADD COLUMN     "mlPredictedFailure" BOOLEAN,
ADD COLUMN     "mlPredictionCorrect" BOOLEAN;

-- AlterTable
ALTER TABLE "Scan" ADD COLUMN     "mlLevel" TEXT,
ADD COLUMN     "mlProbability" DOUBLE PRECISION;

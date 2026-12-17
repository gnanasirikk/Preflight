-- CreateEnum
CREATE TYPE "DeployResult" AS ENUM ('SUCCESS', 'FAILED');

-- CreateTable
CREATE TABLE "DeploymentOutcome" (
    "id" TEXT NOT NULL,
    "scanId" TEXT NOT NULL,
    "result" "DeployResult" NOT NULL,
    "predictedFailure" BOOLEAN NOT NULL,
    "predictionCorrect" BOOLEAN NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "vercelDeployment" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeploymentOutcome_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DeploymentOutcome_scanId_key" ON "DeploymentOutcome"("scanId");

-- AddForeignKey
ALTER TABLE "DeploymentOutcome" ADD CONSTRAINT "DeploymentOutcome_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

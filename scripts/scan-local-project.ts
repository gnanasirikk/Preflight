import "dotenv/config";
import path from "path";
import { PrismaClient } from "../app/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { analyzeProject } from "../lib/analyzer";


const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

// simple stable hash so the same folder name always maps to the same fake githubId
function hashToInt(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

async function main() {
  const targetDir = process.argv[2];
  if (!targetDir) {
    console.error("Usage: npx tsx scripts/scan-local-project.ts <path-to-project-folder>");
    process.exit(1);
  }
  const projectRoot = path.resolve(targetDir);
  const repoName = path.basename(projectRoot);

  console.log(`Scanning: ${projectRoot}`);

  // 1. Upsert a Repo record for this folder
  const repo = await prisma.repo.upsert({
    where: { githubId: hashToInt(repoName) },
    update: {},
    create: {
      githubId: hashToInt(repoName),
      name: repoName,
      fullName: `local/${repoName}`,
      ownerLogin: "local",
    },
  });

  // 2. Create a Scan record
  const scan = await prisma.scan.create({
    data: { repoId: repo.id, status: "RUNNING" },
  });
  console.log(`Created scan ${scan.id} for repo ${repo.name}`);

  // 3. Run the 16 detectors (the same analyzer the app's scan route uses)
  const { findings: allFindings, errors } = await analyzeProject(projectRoot);
  for (const e of errors) console.warn(`Detector ${e.patternId} failed: ${e.message}`);

  console.log(`Found ${allFindings.length} issue(s).`);

  // 5. Save each finding as an Issue linked to this Scan
  for (const f of allFindings) {
    await prisma.issue.create({
      data: {
        scanId: scan.id,
        patternId: f.patternId,
        filePath: f.filePath,
        lineNumber: f.lineNumber,
        severity: f.severity,
        title: f.title,
        description: f.description,
      },
    });
  }

  // 6. Mark scan complete
  await prisma.scan.update({
    where: { id: scan.id },
    data: { status: "COMPLETED", completedAt: new Date() },
  });

  console.log(`Scan ${scan.id} completed. ${allFindings.length} issue(s) saved to the database.`);
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
import "dotenv/config";
import path from "path";
import { Project, SourceFile } from "ts-morph";
import { PrismaClient } from "../app/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

import { detectMissingDynamicExport } from "../lib/analyzer/detectMissingDynamicExport";
import { detectTopLevelClientInit } from "../lib/analyzer/detectTopLevelClientInit";
import { detectMissingEnvVarDeclaration } from "../lib/analyzer/detectMissingEnvVarDeclaration";
import { detectPrismaGenerateMissingInBuild } from "../lib/analyzer/detectPrismaGenerateMissingInBuild";
import { detectImageDomainNotWhitelisted } from "../lib/analyzer/detectImageDomainNotWhitelisted";
import { detectEdgeRuntimeNodeApiViolation } from "../lib/analyzer/detectEdgeRuntimeNodeApiViolation";
import { detectNodeEngineMismatch } from "../lib/analyzer/detectNodeEngineMismatch";
import { detectEsmCjsConflict } from "../lib/analyzer/detectEsmCjsConflict";
import { detectOversizedServerlessFunction } from "../lib/analyzer/detectOversizedServerlessFunction";
import { detectClerkInstanceKeyMismatch } from "../lib/analyzer/detectClerkInstanceKeyMismatch";
import { detectHardcodedLocalhostUrl } from "../lib/analyzer/detectHardcodedLocalhostUrl";
import { detectLlmJsonMarkdownWrapping } from "../lib/analyzer/detectLlmJsonMarkdownWrapping";
import { detectNextConfigEnvNoFallback } from "../lib/analyzer/detectNextConfigEnvNoFallback";
import { detectOpenEndedNodeEngine } from "../lib/analyzer/detectOpenEndedNodeEngine";
import { detectBrowserApiInServerComponent } from "../lib/analyzer/detectBrowserApiInServerComponent";
import { detectImportPathCaseMismatch, listRepoFiles } from "../lib/analyzer/detectImportPathCaseMismatch";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

interface Finding {
  patternId: string;
  filePath: string;
  lineNumber: number;
  severity: "LOW" | "MEDIUM" | "HIGH";
  title: string;
  description: string;
}

// simple stable hash so the same folder name always maps to the same fake githubId
function hashToInt(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

function runFileLevelDetectors(sourceFile: SourceFile, projectRoot: string, repoFiles: string[]): Finding[] {
  const relPath = path.relative(projectRoot, sourceFile.getFilePath()).split(path.sep).join("/");
  return [
    ...detectBrowserApiInServerComponent(sourceFile, relPath),
    ...detectImportPathCaseMismatch(sourceFile, relPath, repoFiles),
    ...detectMissingDynamicExport(sourceFile),
    ...detectTopLevelClientInit(sourceFile),
    ...detectMissingEnvVarDeclaration(sourceFile, projectRoot),
    ...detectImageDomainNotWhitelisted(sourceFile, projectRoot),
    ...detectEdgeRuntimeNodeApiViolation(sourceFile),
    ...detectEsmCjsConflict(sourceFile, projectRoot),
    ...detectOversizedServerlessFunction(sourceFile),
    ...detectHardcodedLocalhostUrl(sourceFile),
    ...detectLlmJsonMarkdownWrapping(sourceFile),
  ];
}

function runProjectLevelDetectors(projectRoot: string): Finding[] {
  return [
    ...detectPrismaGenerateMissingInBuild(projectRoot),
    ...detectNodeEngineMismatch(projectRoot),
    ...detectClerkInstanceKeyMismatch(projectRoot),
    ...detectNextConfigEnvNoFallback(projectRoot),
    ...detectOpenEndedNodeEngine(projectRoot),
  ];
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

  // 3. Run project-level detectors (once)
  const allFindings: Finding[] = [...runProjectLevelDetectors(projectRoot)];

  // 4. Run file-level detectors across every .ts/.tsx file
  const project = new Project();
  project.addSourceFilesAtPaths([
    `${projectRoot}/**/*.ts`,
    `${projectRoot}/**/*.tsx`,
    `!${projectRoot}/**/node_modules/**`,
  ]);

  const repoFiles = listRepoFiles(projectRoot);
  for (const sourceFile of project.getSourceFiles()) {
    allFindings.push(...runFileLevelDetectors(sourceFile, projectRoot, repoFiles));
  }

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
import "dotenv/config";
import { PrismaClient } from "../app/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function main() {
  const staleFullNames = ["local/test-fixtures", "gnanasirikk/test-repo"];

  const staleRepos = await prisma.repo.findMany({
    where: { fullName: { in: staleFullNames } },
    include: { scans: true },
  });

  for (const repo of staleRepos) {
    const scanIds = repo.scans.map((s) => s.id);
    await prisma.deploymentOutcome.deleteMany({ where: { scanId: { in: scanIds } } });
    await prisma.issue.deleteMany({ where: { scanId: { in: scanIds } } });
    await prisma.scan.deleteMany({ where: { id: { in: scanIds } } });
    await prisma.repo.delete({ where: { id: repo.id } });
    console.log(`Deleted ${repo.fullName} (${scanIds.length} scan(s))`);
  }

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
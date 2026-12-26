import { Prisma, PrismaClient } from "@prisma/client";
import { normalizeBiomarkerName } from "../src/lib/lab/normalize";

const prisma = new PrismaClient();

async function mergeAliases() {
  const names = await prisma.$queryRaw<{ canonicalName: string }[]>`
    SELECT DISTINCT "canonicalName" FROM "biomarker_readings"
  `;
  const changes = names.flatMap(({ canonicalName }) => {
    const normalized = normalizeBiomarkerName(canonicalName);
    if (!normalized || normalized === canonicalName) return [];
    return [Prisma.sql`(${canonicalName}::text, ${normalized}::text)`];
  });
  if (!changes.length) return 0;

  // Rename in place. The member, name and date index permits multiple readings
  // on the same day, so each report keeps its own result and original label.
  return prisma.$executeRaw`
    UPDATE "biomarker_readings" AS reading
    SET "canonicalName" = aliases.target
    FROM (VALUES ${Prisma.join(changes)}) AS aliases(source, target)
    WHERE reading."canonicalName" = aliases.source
  `;
}

mergeAliases()
  .then((count) => console.log(`Updated ${count} biomarker readings.`))
  .catch((error: unknown) => {
    console.error("Biomarker alias update failed.", error instanceof Error ? error.name : "");
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

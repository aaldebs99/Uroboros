import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigError, loadMigrateConfig } from "../config.ts";
import { createDb } from "../db/kysely.ts";
import {
  type StorageConfig,
  storageEnvProblems,
  storageEnvSchema,
  toStorageConfig,
} from "../storage/config.ts";
import { createStore } from "../storage/index.ts";
import { generateAssets } from "./generate.ts";
import { seedDemo } from "./seed.ts";

/** DejaVu Sans Bold, which the dev image carries (jellyfin-ffmpeg's fonts). */
const DEFAULT_FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";

interface DemoConfig {
  databaseUrl: string;
  storage: StorageConfig;
}

/** The database and storage the seed fills; a bad setting is a `ConfigError` naming it. */
function demoConfig(env: NodeJS.ProcessEnv): DemoConfig {
  const { databaseUrl } = loadMigrateConfig(env);
  const parsed = storageEnvSchema.safeParse(env);
  const problems = parsed.success
    ? storageEnvProblems(parsed.data)
    : parsed.error.issues.map((i) => [i.path.join("."), i.message] as const);
  if (!parsed.success || problems.length > 0) {
    const lines = problems.map(([name, problem]) => `${name}: ${problem}`);
    throw new ConfigError(`invalid configuration:\n${lines.join("\n")}`);
  }
  return { databaseUrl, storage: toStorageConfig(parsed.data) };
}

/**
 * `demoSeed.ts <ids.json> <admin username> [font]`: the README and docs screenshots' sample
 * content (`mise run screenshots`, scripts/screenshots/run.sh). Makes the files with ffmpeg, then
 * seeds the database and store that DATABASE_URL and the UROBOROS_STORAGE settings name, and writes
 * the ids the screenshots' pages need. Never run it against a real library: it renames the admin
 * and adds people. Exit codes: 0 done, 1 failure, 2 usage or configuration error.
 */
export async function main(argv: string[]): Promise<number> {
  const [idsPath, adminUsername, font = DEFAULT_FONT] = argv;
  if (idsPath === undefined || adminUsername === undefined || !existsSync(font)) {
    console.error("usage: demoSeed.ts <ids.json> <admin username> [font, which must exist]");
    return 2;
  }
  let config: DemoConfig;
  try {
    config = demoConfig(process.env);
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    console.error(err.message);
    return 2;
  }
  const { databaseUrl, storage } = config;
  const db = createDb(databaseUrl);
  const dir = await mkdtemp(join(tmpdir(), "uroboros-demo-"));
  try {
    const assets = await generateAssets({ dir, font, ffmpeg: "ffmpeg", ffprobe: "ffprobe" });
    const ids = await seedDemo({ db, store: createStore(storage), storage }, assets, adminUsername);
    await writeFile(idsPath, `${JSON.stringify(ids, null, 2)}\n`);
    console.log(`seeded; ids in ${idsPath}`);
    return 0;
  } catch (err) {
    console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    return 1;
  } finally {
    await db.destroy();
    await rm(dir, { recursive: true, force: true });
  }
}

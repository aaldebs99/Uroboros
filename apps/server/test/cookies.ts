import type { Kysely } from "kysely";
import type { Database } from "../src/db/schema.ts";
import type { ProfileArgs } from "../src/downloads/profiles.ts";
import type { FetchJob } from "../src/downloads/queues.ts";
import { saveCookies } from "../src/siteCookies/store.ts";

/** The key tests seal cookies with; give it to the job's deps as `ytdlp.secretsKey`. */
export const COOKIES_KEY = Buffer.alloc(32, 6);
/** The value every saved cookie carries: nothing but the run's own private file may ever hold it. */
export const MARKER = "MARKER-c00kie-value";

export const cookiesText = (site: string, value = MARKER) =>
  `# Netscape HTTP Cookie File\n.${site}\tTRUE\t/\tTRUE\t0\tSID\t${value}\n`;

/** Saves cookies for `site` as the person would in Settings. */
export const haveCookies = (db: Kysely<Database>, userId: string, site: string, value = MARKER) =>
  saveCookies(db, COOKIES_KEY, userId, site, cookiesText(site, value));

export const downloadOf = (db: Kysely<Database>, userId: string, videoId: string) =>
  db
    .selectFrom("downloads")
    .selectAll()
    .where("user_id", "=", userId)
    .where("video_id", "=", videoId)
    .orderBy("created_at", "desc")
    .executeTakeFirstOrThrow();

/** The fetch job a dispatch adds for this download as it is now. */
export async function jobOf(
  db: Kysely<Database>,
  userId: string,
  videoId: string,
): Promise<FetchJob> {
  const row = await downloadOf(db, userId, videoId);
  return {
    fetchKey: row.fetch_key,
    extractor: row.extractor,
    videoId: row.video_id,
    url: row.url,
    profileId: row.profile_id,
    profileName: "p",
    revision: row.profile_revision,
    args: row.args as ProfileArgs,
  };
}

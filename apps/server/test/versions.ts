import type { Scenario } from "@uroboros/ytdlp/testing";
import type { FetchJob, RefetchJob } from "../src/downloads/queues.ts";
import { getItem } from "../src/library/item.ts";
import { requestRefetch } from "../src/library/refetch.ts";
import { createCancelRegistry, fetchProcessor } from "../src/worker/fetch.ts";
import { refetchEntryProcessor } from "../src/worker/refetchEntry.ts";
import { signedIn, type SignedIn } from "./auth.ts";
import { downloadScenario, fetchJob, queuedFetch } from "./fetchJobs.ts";
import { liveJobs } from "./jobs.ts";
import type { TestDb } from "./testDb.ts";
import type { workerHarness } from "./workerDeps.ts";

/**
 * What the versions tests share (docs/library.md "Versions"): people, a video each downloaded with a
 * page to fetch it again from, and Refetch run through as its jobs would.
 */
export function versionsKit(
  env: () => { t: TestDb; h: Awaited<ReturnType<typeof workerHarness>> },
) {
  let n = 0;
  // Read as each helper runs: a test file's database and harness are made in its beforeAll.
  const db = () => env().t.db;
  const h = {
    deps: (scenario: Scenario) => env().h.deps(scenario),
    get ctx() {
      return env().h.ctx;
    },
  };
  const user = (): Promise<SignedIn> => signedIn(db(), { username: `ver${String(++n)}` });

  /**
   * The site's file: format 18 of `size` bytes, as yt-dlp says, so a copy fetched of it has a
   * fingerprint to compare (docs/library.md "Versions").
   */
  const source = (size = 533_932) => ({
    format_id: "18",
    formats: [
      { format_id: "18", url: "https://video.example/18.mp4", protocol: "https", filesize: size },
    ],
  });

  /** Runs every fetch queued now, as the worker would, `title` the title the site gives. */
  async function fetchQueued(title = "Big Buck Bunny", size?: number) {
    const deps = await h.deps(await downloadScenario([], { title, ...source(size) }));
    const jobs = await liveJobs(db(), "download");
    for (const j of jobs) {
      await fetchProcessor(deps, createCancelRegistry())(fetchJob(j.data as FetchJob));
      await db()
        .deleteFrom("jobs")
        .where("queue", "=", "download")
        .where("key", "=", j.key)
        .execute();
    }
  }

  /** A video `u` downloaded, with a page to fetch it again from. */
  async function downloaded(u: SignedIn) {
    const videoId = `vervid${String(++n)}`;
    const data = await queuedFetch(db(), videoId, [u]);
    await fetchProcessor(
      await h.deps(await downloadScenario([], source())),
      createCancelRegistry(),
    )(fetchJob(data));
    const entry = await db()
      .selectFrom("library_entries")
      .select(["id", "media_id", "rendition_id"])
      .where("user_id", "=", u.userId)
      .where("media_id", "in", (eb) =>
        eb.selectFrom("media").select("id").where("video_id", "=", videoId),
      )
      .executeTakeFirstOrThrow();
    await db()
      .updateTable("media")
      .set({ webpage_url: `https://video.example/${videoId}` })
      .where("id", "=", entry.media_id)
      .execute();
    return { ...entry, videoId, data };
  }

  const item = (u: SignedIn, entryId: string) => getItem(db(), u.userId, entryId, 60);

  /** yt-dlp answering a refetch's question about the site's file now, `size` bytes. */
  function siteHas(size: number): Scenario {
    const info = JSON.stringify({ id: "x", title: "Big Buck Bunny", ...source(size) });
    return {
      steps: [],
      variants: [{ whenArg: "--dump-single-json", steps: [{ stdout: info }] }],
    };
  }

  /**
   * Refetch as a person asks it, then its job (asking the site, which has a file of `size` bytes),
   * then the fetch it queued, if it queued one.
   */
  async function refetch(
    u: SignedIn,
    entryId: string,
    opts: { size?: number; force?: boolean } = {},
  ) {
    await requestRefetch(h.ctx, db(), u.userId, entryId, opts.force ?? false);
    for (const j of (await liveJobs(db(), "probe")).filter((j) => j.name === "refetch")) {
      const deps = await h.deps(siteHas(opts.size ?? 999));
      await refetchEntryProcessor(deps)({ data: j.data as RefetchJob });
      await db().deleteFrom("jobs").where("queue", "=", "probe").where("key", "=", j.key).execute();
    }
    await fetchQueued("Big Buck Bunny (remastered)", opts.size);
  }

  /** Another entry of `u`'s for the video, playing `renditionId` (it was downloaded again). */
  const entryOn = async (u: SignedIn, mediaId: string, renditionId: string) =>
    (
      await db()
        .insertInto("library_entries")
        .values({ user_id: u.userId, media_id: mediaId, rendition_id: renditionId })
        .returning("id")
        .executeTakeFirstOrThrow()
    ).id;

  const versionsRow = (entryId: string) =>
    db()
      .selectFrom("entry_versions")
      .select("rendition_id")
      .where("entry_id", "=", entryId)
      .execute();

  return { user, fetchQueued, downloaded, item, siteHas, refetch, entryOn, versionsRow };
}

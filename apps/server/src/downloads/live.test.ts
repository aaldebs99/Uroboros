import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signedIn, type SignedIn } from "../../test/auth.ts";
import { seededDefault } from "../../test/downloads.ts";
import { TestDb } from "../../test/testDb.ts";
import { queueDownload } from "./dispatch.ts";
import { vodsUnderWay, vodUnderWay } from "./live.ts";

/**
 * Whether a person's download of a live broadcast is under way (docs/downloads.md "Live links"),
 * which the stream's page says by graying out Download VOD: their request for the stream's link,
 * still being looked at, waiting for the broadcast to end, or with a download queued or running.
 */

let t: TestDb;
let ann: SignedIn;
let ben: SignedIn;
let n = 0;

beforeAll(async () => {
  t = await TestDb.create();
  ann = await signedIn(t.db, { username: "vodann" });
  ben = await signedIn(t.db, { username: "vodben" });
});
afterAll(async () => {
  await t.close();
});

/** A fresh channel link, so each test's requests are its own. */
const channel = () => `https://www.twitch.tv/somebody${String(++n)}`;

async function request(
  u: SignedIn,
  url: string,
  state: "probing" | "queued" | "waiting" | "failed",
): Promise<string> {
  const p = await seededDefault(t.db);
  const row = await t.db
    .insertInto("download_requests")
    .values({ user_id: u.userId, url, profile_id: p.id, intent: "download", state })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

/** The request's download of the broadcast's VOD, left as `state` says. */
async function downloadOf(requestId: string, over: Record<string, unknown> = {}) {
  const profile = await seededDefault(t.db);
  const out = await t.db.transaction().execute((tx) =>
    queueDownload(tx, {
      userId: ann.userId,
      requestId,
      extractor: "TwitchVod",
      videoId: `v${String(++n)}`,
      url: "https://www.twitch.tv/videos/1",
      title: "A broadcast",
      profile,
    }),
  );
  await t.db
    .updateTable("downloads")
    .set(over)
    .where("id", "=", out.downloadId ?? "")
    .execute();
}

describe("vodUnderWay", () => {
  it("is nothing before the person asks", async () => {
    expect(await vodUnderWay(t.db, ann.userId, channel())).toBeNull();
  });

  it("is downloading while the link is looked at, and while its download is queued or recording", async () => {
    const probing = channel();
    await request(ann, probing, "probing");
    expect(await vodUnderWay(t.db, ann.userId, probing)).toBe("downloading");

    const recording = channel();
    await downloadOf(await request(ann, recording, "queued"), { state: "running" });
    expect(await vodUnderWay(t.db, ann.userId, recording)).toBe("downloading");
  });

  it("is waiting while the link waits for the broadcast's end, or its recording does", async () => {
    const waiting = channel();
    await request(ann, waiting, "waiting");
    expect(await vodUnderWay(t.db, ann.userId, waiting)).toBe("waiting");

    const held = channel();
    await downloadOf(await request(ann, held, "queued"), { end_wait_since: new Date() });
    expect(await vodUnderWay(t.db, ann.userId, held)).toBe("waiting");
  });

  it("is nothing once the download is over, stopped or cancelled, so it can be asked for again", async () => {
    const done = channel();
    await downloadOf(await request(ann, done, "queued"), { state: "done" });
    await downloadOf(await request(ann, done, "queued"), { state: "cancelled" });
    await request(ann, done, "failed");
    expect(await vodUnderWay(t.db, ann.userId, done)).toBeNull();
  });

  it("is the person's own: someone else recording the broadcast leaves theirs to ask", async () => {
    const shared = channel();
    await request(ann, shared, "probing");
    expect(await vodUnderWay(t.db, ben.userId, shared)).toBeNull();
  });
});

describe("vodsUnderWay", () => {
  it("answers for several links at once, leaving out those with none under way", async () => {
    const [probing, waiting, quiet] = [channel(), channel(), channel()];
    await request(ann, probing, "probing");
    await request(ann, waiting, "waiting");
    await request(ben, quiet, "probing");
    const vods = await vodsUnderWay(t.db, ann.userId, [probing, waiting, quiet]);
    expect(Object.fromEntries(vods)).toEqual({ [probing]: "downloading", [waiting]: "waiting" });
    expect(await vodsUnderWay(t.db, ann.userId, [])).toEqual(new Map());
  });
});

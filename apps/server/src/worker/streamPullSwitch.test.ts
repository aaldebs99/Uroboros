import { describe, expect, it } from "vitest";
import { eventually } from "../../test/eventually.ts";
import { FAST, fragments, job, pullHarness } from "../../test/streamPulls.ts";
import { TEST_PLAN } from "../../test/streams.ts";
import { streamPullProcessor } from "./streamPull.ts";

/** A video on demand's pull switched to another quality (docs/streams.md "Switching quality"). */

const p = pullHarness();
const { deps, parts, periods, unwatch, watched } = p;

describe("a video on demand's switch", () => {
  it("switches a video on demand's quality where it plays, though that is where it began", async () => {
    const { streamId, viewId } = await watched("on_demand");
    const d = await deps({ steps: [] }, { steps: [fragments(12), { sleepMs: 10_000 }] });
    const run = streamPullProcessor(d, FAST).process(job(streamId));
    await eventually(async () => {
      expect((await parts(streamId)).length).toBeGreaterThan(0);
    });
    // A switch at 0 s, where the stream began: only its quality says the pull must move.
    const av1 = { ...TEST_PLAN, codecs: ["av01.0.12M.08", "mp4a.40.2"], width: 2560, height: 1440 };
    await p.db
      .updateTable("streams")
      .set({ quality: "1440", plan: JSON.stringify(av1) })
      .where("id", "=", streamId)
      .execute();
    await eventually(async () => {
      expect((await periods(streamId)).map((p) => p.kind)).toEqual(["start", "jump"]);
    });
    const argv = await p.lastArgv();
    expect(argv).toContain("--format-sort=res:1440,fps,vcodec,acodec:aac");
    expect(argv[argv.indexOf("--format") + 1]).toContain("[vcodec~=?'^(av01)']");
    await unwatch(viewId);
    await run;
  });
});

import { describe, expect, it } from "vitest";
import { MEDIA_FORMATS } from "./mediaFormats.ts";
import { gridPixelsArgs, scrubSheetsArgs, scrubStillsArgs, type ScrubPlan } from "./scrubArgs.ts";

const plan = (over: Partial<ScrubPlan> = {}): ScrubPlan => ({
  input: "/work/preview.mp4",
  dir: "/work/scrub",
  every: 10,
  width: 320,
  height: 180,
  grid: 5,
  ...over,
});

const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe("scrubStillsArgs", () => {
  it("reads the preview once, pinned to the media containers", () => {
    const args = scrubStillsArgs(plan());
    expect(args.filter((a) => a === "-i")).toHaveLength(1);
    const open = args.indexOf("-i");
    expect(args.slice(open - 4, open + 2)).toEqual([
      "-protocol_whitelist",
      "file",
      "-format_whitelist",
      MEDIA_FORMATS,
      "-i",
      "/work/preview.mp4",
    ]);
  });

  it("reconnects to a URL", () => {
    expect(scrubStillsArgs(plan({ input: "https://s3/x?sig" })).join(" ")).toContain(
      "-reconnect 1",
    );
  });

  it("takes one still every interval, at the still's size, from the first picture alone", () => {
    const args = scrubStillsArgs(plan({ every: 6, width: 180, height: 320 }));
    expect(after(args, "-map")).toBe("0:v:0");
    expect(args).toEqual(expect.arrayContaining(["-an", "-sn", "-dn"]));
    expect(after(args, "-vf")).toBe("fps=1/6,scale=180:320");
    expect(after(args, "-q:v")).toBe("4");
  });

  it("writes numbered JPEGs from 0 into the folder", () => {
    const args = scrubStillsArgs(plan());
    expect(after(args, "-f")).toBe("image2");
    expect(after(args, "-start_number")).toBe("0");
    expect(args.at(-1)).toBe("/work/scrub/still-%05d.jpg");
  });
});

describe("scrubSheetsArgs", () => {
  it("reads the stills back as a sequence from 0, from files alone", () => {
    const args = scrubSheetsArgs(plan());
    const open = args.indexOf("-i");
    expect(args.slice(open - 8, open + 2)).toEqual([
      "-protocol_whitelist",
      "file",
      "-f",
      "image2",
      "-framerate",
      "1",
      "-start_number",
      "0",
      "-i",
      "/work/scrub/still-%05d.jpg",
    ]);
  });

  it("tiles them into grids, numbered from 0", () => {
    const args = scrubSheetsArgs(plan({ grid: 4 }));
    expect(after(args, "-vf")).toBe("tile=4x4");
    expect(after(args, "-q:v")).toBe("4");
    expect(args.at(-1)).toBe("/work/scrub/sheet-%d.jpg");
    expect(args.slice(-4, -1)).toEqual(["-start_number", "0", "-y"]);
  });
});

describe("gridPixelsArgs", () => {
  it("decodes one stored grid to raw RGB, from a file alone and its name as it is", () => {
    const args = gridPixelsArgs({ input: "/work/sheet-%d.jpg", output: "/work/grid.rgb" });
    expect(after(args, "-protocol_whitelist")).toBe("file");
    // A name is never a pattern to fill in.
    expect(after(args, "-pattern_type")).toBe("none");
    expect(after(args, "-frames:v")).toBe("1");
    expect(after(args, "-pix_fmt")).toBe("rgb24");
    expect(args.at(-1)).toBe("/work/grid.rgb");
  });
});

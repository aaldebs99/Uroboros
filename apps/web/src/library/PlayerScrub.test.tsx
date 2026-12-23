import { render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { fakeApi } from "@/test/fakeApi";

import { Player, type PlayerProps } from "./Player";

/**
 * Scrub previews (docs/library.md "Scrub previews"): the player hands the skin their index as a
 * `metadata` track labelled `thumbnails`, which the time slider's preview reads its stills by.
 */

const noop = () => undefined;
const INDEX = "/api/library/0190a3f2-7c1e-7000-8000-0000000000c1/scrub.vtt";
const VTT = "WEBVTT\n\n00:00:00.000 --> 00:00:10.000\nscrub/0#xywh=0,0,320,180\n";

const base: PlayerProps = {
  src: "/v",
  title: "t",
  start: 0,
  autoPlay: false,
  seek: null,
  chapters: [],
  subtitles: [],
  onTime: noop,
  onPause: noop,
  onEnded: noop,
};

const served = () =>
  fakeApi({
    [`GET ${INDEX}`]: () => new Response(VTT, { headers: { "content-type": "text/vtt" } }),
  });

describe("the player's scrub previews", () => {
  it("loads the index it is given for the time slider", async () => {
    const calls = served();
    render(<Player {...base} scrubUrl={INDEX} />);
    await waitFor(() => {
      expect(calls.some((c) => c.path === INDEX)).toBe(true);
    });
  });

  it("loads none for a video without them", async () => {
    const calls = served();
    render(<Player {...base} scrubUrl={null} />);
    // Whatever the player fetches as it starts, it has had the chance to by now.
    await new Promise((done) => setTimeout(done, 50));
    expect(calls.some((c) => c.path === INDEX)).toBe(false);
  });

  it("loads none for a saved clip on its own, whose timeline is the clip's", async () => {
    const calls = served();
    render(<Player {...base} scrubUrl={INDEX} clipWindow={{ start: 30, end: 40 }} />);
    await new Promise((done) => setTimeout(done, 50));
    expect(calls.some((c) => c.path === INDEX)).toBe(false);
  });
});

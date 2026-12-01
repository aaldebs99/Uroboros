import { describe, expect, it } from "vitest";
import { artArgs, audioArgs, frameArgs, videoArgs, watchSubtitles, wrapTitle } from "./generate.ts";

const after = (args: readonly string[], flag: string) => args[args.indexOf(flag) + 1];

describe("the demo media's ffmpeg arguments", () => {
  it("wraps a title into lines of about 20 characters, at most three", () => {
    expect(wrapTitle("How Jupiter's Moons Keep Each Other in Line")).toBe(
      "How Jupiter's Moons\nKeep Each Other in\nLine",
    );
    expect(
      wrapTitle("A B C D E F G H I J K L M N O P Q R S T U V W X Y Z ".repeat(4)).split("\n"),
    ).toHaveLength(3);
  });

  it("draws the art on the channel's gradient, from text files, in one frame", () => {
    const args = artArgs({
      colors: ["#4f46e5", "#0b1026"],
      size: "1280x720",
      font: "/fonts/bold.ttf",
      titleFile: "/tmp/t.txt",
      channelFile: "/tmp/c.txt",
      out: "/tmp/a.jpg",
    });
    // Computed per pixel, so a run repeats exactly (ffmpeg's gradients source is random).
    expect(after(args, "-i")).toBe("color=c=black:s=1280x720:d=1");
    expect(after(args, "-vf")).toMatch(/^format=rgb24,geq=r='79\+\(11-79\)\*\(X\/W\+Y\/H\)\/2'/);
    expect(after(args, "-vf")).toContain("textfile=/tmp/t.txt");
    expect(after(args, "-vf")).toContain("fontfile=/fonts/bold.ttf");
    expect(after(args, "-frames:v")).toBe("1");
    expect(args.at(-1)).toBe("/tmp/a.jpg");
  });

  it("gives a video's frame the gradient and its channel's name, centered, without the title", () => {
    const args = frameArgs({
      colors: ["#4f46e5", "#0b1026"],
      font: "/fonts/bold.ttf",
      channelFile: "/tmp/c.txt",
      out: "/tmp/f.jpg",
    });
    const vf = after(args, "-vf") ?? "";
    expect(vf).toMatch(/^format=rgb24,geq=/);
    expect(vf).toContain("textfile=/tmp/c.txt");
    expect(vf).toContain("x=(w-tw)/2");
    expect(vf.match(/drawtext=/g)).toHaveLength(1);
    expect(args.at(-1)).toBe("/tmp/f.jpg");
  });

  it("makes a video of the art at one frame a second, VP9 and Opus in WebM, for its whole length", () => {
    const args = videoArgs("/tmp/a.jpg", 892, "/tmp/v.webm");
    expect(after(args, "-framerate")).toBe("1");
    expect(after(args, "-t")).toBe("892");
    expect(after(args, "-c:v")).toBe("libvpx-vp9");
    expect(after(args, "-c:a")).toBe("libopus");
    expect(args.at(-1)).toBe("/tmp/v.webm");
  });

  it("makes quiet audio files in MP3 or Opus", () => {
    expect(after(audioArgs(3680, "mp3", "/tmp/a.mp3"), "-c:a")).toBe("libmp3lame");
    expect(after(audioArgs(3680, "opus", "/tmp/a.opus"), "-c:a")).toBe("libopus");
    expect(after(audioArgs(3680, "opus", "/tmp/a.opus"), "-t")).toBe("3680");
  });

  it("writes the watch video's subtitles as WebVTT", () => {
    const vtt = watchSubtitles();
    expect(vtt.startsWith("WEBVTT\n\n")).toBe(true);
    expect(vtt).toMatch(/00:00:00\.000 --> 00:00:0\d\.\d{3}\n\S/);
  });
});

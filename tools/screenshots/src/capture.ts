/**
 * Takes the README and docs screenshots (`mise run screenshots`, scripts/screenshots/run.sh): signs
 * in to the seeded throwaway stack, then opens every shot in the manifest in each of its variants
 * (desktop or phone, light and dark) and saves it as a PNG. Runs inside the pinned Playwright image,
 * whose Chromium matches this package's playwright-core.
 *
 * Usage: node capture.ts <base url> <ids.json> <out dir> <username> <password>
 */
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
  chromium,
} from "playwright-core";
import { z } from "zod";
import { type DemoIds, type Device, SHOTS, type Shot, type Theme, fileStem } from "./manifest.ts";

const DemoIdsFile = z.object({
  now: z.iso.datetime(),
  watchEntryId: z.string(),
  channelKey: z.string(),
  playlistId: z.string(),
  requestId: z.string(),
  publicCode: z.string(),
}) satisfies z.ZodType<DemoIds>;

const VIEWPORTS: Record<Device, BrowserContextOptions> = {
  // Wide enough for the library's three columns of tiles (each at least 30rem).
  desktop: { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1.5 },
  phone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  },
};

const THEMES: readonly Theme[] = ["light", "dark"];

/** Settings every context shares, so a run repeats exactly. */
const STEADY: BrowserContextOptions = {
  locale: "en-US",
  timezoneId: "UTC",
  reducedMotion: "reduce",
  serviceWorkers: "block",
};

interface Run {
  browser: Browser;
  baseUrl: string;
  ids: DemoIds;
  outDir: string;
  /** The signed-in admin's cookies, for every shot that needs them. */
  session: Awaited<ReturnType<Awaited<ReturnType<Browser["newContext"]>>["storageState"]>>;
}

/** Signs in through the sign-in form, as a person would, and keeps the session's cookies. */
async function signIn(
  browser: Browser,
  baseUrl: string,
  username: string,
  password: string,
): Promise<Run["session"]> {
  const context = await browser.newContext({ ...STEADY, baseURL: baseUrl });
  const page = await context.newPage();
  await page.goto("/");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page
    .getByRole("button", { name: /^Account menu for / })
    .first()
    .waitFor();
  const session = await context.storageState();
  await context.close();
  return session;
}

/** Waits until the page has stopped loading: no spinners, fonts and images in, then a beat. */
async function settle(page: Page, shot: Shot): Promise<void> {
  if (shot.ready !== undefined) await page.locator(shot.ready).first().waitFor();
  await page.waitForFunction(
    () => document.querySelector('[aria-label="Loading"], [aria-busy="true"]') === null,
  );
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  // Twice, a beat apart: an image can start loading after the first look (a list that renders
  // its rows in turn), and a half-painted thumbnail would differ on every run.
  for (const _ of [1, 2]) {
    await page.waitForTimeout(500);
    await page
      .waitForFunction(isSettled, undefined, { polling: 250, timeout: 10_000 })
      .catch(() => {
        console.warn(`${shot.id}: still loading after 10 s; taking it as it is`);
      });
  }
  // Chrome paints a scaled image roughly first and sharply a moment later.
  await page.waitForTimeout(1500);
}

/**
 * Whether everything on screen has loaded: each image on screen complete (a lazy one below the
 * fold never loads, so it doesn't count) and each video showing its first frame
 * (HAVE_CURRENT_DATA), buffered to its end. Runs in the page.
 */
function isSettled(): boolean {
  const onScreen = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.bottom > 0 && r.top < window.innerHeight;
  };
  const images = [...document.images].filter(onScreen);
  const videos = [...document.querySelectorAll("video")].filter((v) => v.currentSrc !== "");
  // A video's file is a few hundred kilobytes, so it buffers to the end; the timeline shows how
  // far, which a capture mid-buffering would catch at a different point on every run.
  const buffered = (v: HTMLVideoElement) => {
    const last = v.buffered.length - 1;
    return last >= 0 && v.buffered.end(last) >= v.duration - 1;
  };
  return (
    images.every((img) => img.complete) && videos.every((v) => v.readyState >= 2 && buffered(v))
  );
}

/** `GET /api/me/playing`, as far as a shot needs it. */
const PlayingAnswer = z.object({ playing: z.object({ id: z.string() }).nullable() });

/** A browser the capture never is: what it plays, every shot's own browser offers. */
const OTHER_DEVICE = "screenshots-other-device";

/**
 * Closes what the person plays until nothing does. A 404 means another playback started between
 * the look and the close (a late claim from the shot before), which is then on offer instead: it
 * looks again and closes that one, and gives up after a few rather than take a wrong shot.
 */
async function closePlaying(
  context: BrowserContext,
  shot: Shot,
  headers: Record<string, string>,
): Promise<void> {
  for (let tries = 0; tries < 3; tries++) {
    const now = await context.request.get("/api/me/playing");
    if (!now.ok()) {
      throw new Error(`${shot.id}: GET /api/me/playing answered ${String(now.status())}`);
    }
    const { playing } = PlayingAnswer.parse(await now.json());
    if (playing === null) return;
    const closed = await context.request.delete(`/api/me/playing/${playing.id}`, { headers });
    if (!closed.ok() && closed.status() !== 404) {
      throw new Error(`${shot.id}: closing what plays answered ${String(closed.status())}`);
    }
  }
  throw new Error(`${shot.id}: something still plays after closing it three times`);
}

/**
 * Sets what the person is playing before a signed-in shot (docs/library.md "Mini player"). First
 * nothing, as Close in the mini player does, so a video a shot before played (the watch page's)
 * isn't offered on this one. Then, for a shot that shows the mini player, the watch page's video
 * five minutes in on another device, which this shot's browser offers to go on with.
 */
async function setPlaying(context: BrowserContext, run: Run, shot: Shot): Promise<void> {
  const csrf = (await context.cookies()).find((c) => c.name === "uroboros_csrf")?.value ?? "";
  const headers = { "x-uroboros-csrf": csrf };
  await closePlaying(context, shot, headers);
  if (shot.playingElsewhere !== true) return;
  const claimed = await context.request.post("/api/me/playing", {
    headers,
    data: {
      deviceId: OTHER_DEVICE,
      source: { kind: "item", entryId: run.ids.watchEntryId },
      position: 300,
      duration: null,
    },
  });
  if (!claimed.ok()) {
    throw new Error(`${shot.id}: POST /api/me/playing answered ${String(claimed.status())}`);
  }
}

async function take(run: Run, shot: Shot, device: Device, theme: Theme): Promise<void> {
  const context = await run.browser.newContext({
    ...STEADY,
    ...VIEWPORTS[device],
    colorScheme: theme,
    baseURL: run.baseUrl,
    ...(shot.signedIn ? { storageState: run.session } : {}),
  });
  try {
    if (shot.signedIn) await setPlaying(context, run, shot);
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    if (shot.liveClock !== true) await page.clock.setFixedTime(new Date(run.ids.now));
    await page.goto(shot.url(run.ids));
    await settle(page, shot);
    const scheme = await page.evaluate(() => document.documentElement.style.colorScheme);
    if (scheme !== theme) throw new Error(`${shot.id}: the page is ${scheme}, not ${theme}`);
    const path = join(run.outDir, `${fileStem(shot.id, device, theme)}.png`);
    await page.screenshot({ path, animations: "disabled", caret: "hide" });
    console.log(`saved ${path}`);
  } finally {
    await context.close();
  }
}

export async function main(argv: readonly string[]): Promise<number> {
  const [baseUrl, idsPath, outDir, username, password] = argv;
  if (
    baseUrl === undefined ||
    idsPath === undefined ||
    outDir === undefined ||
    username === undefined ||
    password === undefined
  ) {
    console.error("usage: capture.ts <base url> <ids.json> <out dir> <username> <password>");
    return 2;
  }
  const ids = DemoIdsFile.parse(JSON.parse(await readFile(idsPath, "utf8")));
  await mkdir(outDir, { recursive: true });
  // No autoplay: a playing video would be caught at a different moment on every run.
  const browser = await chromium.launch({
    args: ["--mute-audio", "--autoplay-policy=user-gesture-required"],
  });
  try {
    const session = await signIn(browser, baseUrl, username, password);
    const run: Run = { browser, baseUrl, ids, outDir, session };
    for (const shot of SHOTS) {
      for (const device of shot.devices) {
        for (const theme of THEMES) await take(run, shot, device, theme);
      }
    }
    return 0;
  } finally {
    await browser.close();
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));

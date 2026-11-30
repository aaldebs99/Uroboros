/**
 * The invented sample content of the README and docs screenshots (`mise run screenshots`). Every
 * channel, video, person and id here is made up; the videos are labeled YouTube's because both
 * kinds of playlist and SponsorBlock exist only for YouTube media.
 */

/** 16:00 UTC on `at`'s day. */
export function demoDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(), 16));
}

/**
 * The moment everything is dated from, and where the screenshots' browser clock is frozen: 16:00
 * UTC on the day the seed runs. A fixed date would drift from the server's own clock, which some
 * rows are checked against (a pasted link's expiry), so a rerun on the same day repeats exactly and
 * one on another day moves only the dates shown as dates.
 */
export const DEMO_NOW = demoDay(new Date());

export type DemoKind = "video" | "music" | "talk";

export interface DemoChannel {
  /** YouTube's channel id shape: UC and 22 characters. */
  id: string;
  name: string;
  kind: DemoKind;
  /** The thumbnail art's gradient, from the top left to the bottom right. */
  colors: readonly [string, string];
}

export interface DemoVideo {
  /** YouTube's video id shape: 11 characters. */
  id: string;
  channelId: string;
  title: string;
  /** Seconds. */
  duration: number;
  uploadedDaysAgo: number;
  /** When the admin saved it. */
  addedDaysAgo: number;
  description?: string;
}

export const CHANNELS: readonly DemoChannel[] = [
  {
    id: "UCq8xOrbitalNotes4fK2aZ",
    name: "Orbital Notes",
    kind: "video",
    colors: ["#4f46e5", "#0b1026"],
  },
  {
    id: "UCn3dNorthwindKitch9Lw1",
    name: "Northwind Kitchen",
    kind: "video",
    colors: ["#f97316", "#5c1a0b"],
  },
  {
    id: "UCt7hTrailheadDiaries0Qe",
    name: "Trailhead Diaries",
    kind: "video",
    colors: ["#16a34a", "#0b2e1c"],
  },
  {
    id: "UCp1xPixelWorkshop77Hn3d",
    name: "Pixel Workshop",
    kind: "video",
    colors: ["#06b6d4", "#0c2d3f"],
  },
  {
    id: "UCq4uQuietHoursRadio2Mzk",
    name: "Quiet Hours Radio",
    kind: "music",
    colors: ["#a855f7", "#2a0a4a"],
  },
  {
    id: "UCl0nTheLongReadShow5Vb8",
    name: "The Long Read",
    kind: "talk",
    colors: ["#eab308", "#3a2604"],
  },
];

const m = (minutes: number, seconds: number) => minutes * 60 + seconds;

/** The video the watch page shows: chapters, subtitles and SponsorBlock segments. */
export const WATCH_VIDEO_ID = "jUp1t3rM00n";

export const VIDEOS: readonly DemoVideo[] = [
  {
    id: WATCH_VIDEO_ID,
    channelId: "UCq8xOrbitalNotes4fK2aZ",
    title: "How Jupiter's Moons Keep Each Other in Line",
    duration: m(14, 52),
    uploadedDaysAgo: 2,
    addedDaysAgo: 1,
    description:
      "Io, Europa and Ganymede orbit Jupiter in a 1:2:4 rhythm, and that rhythm heats Io's " +
      "volcanoes and keeps Europa's ocean liquid. We build the resonance up from scratch, then " +
      "look at what the latest flybys measured.\n\nChapters are in the timeline. Thanks to " +
      "Stellar Maps for supporting this episode.",
  },
  {
    id: "s4tUrnR1ngs",
    channelId: "UCq8xOrbitalNotes4fK2aZ",
    title: "Saturn's Rings Are Younger Than the Dinosaurs",
    duration: m(11, 8),
    uploadedDaysAgo: 9,
    addedDaysAgo: 8,
  },
  {
    id: "v0yAg3rG0ld",
    channelId: "UCq8xOrbitalNotes4fK2aZ",
    title: "The Golden Record, 50 Years On",
    duration: m(18, 41),
    uploadedDaysAgo: 16,
    addedDaysAgo: 15,
  },
  {
    id: "n3ptUn3W1nd",
    channelId: "UCq8xOrbitalNotes4fK2aZ",
    title: "Why Neptune Has the Fastest Winds",
    duration: m(9, 27),
    uploadedDaysAgo: 23,
    addedDaysAgo: 22,
  },
  {
    id: "s0urD0ugh24",
    channelId: "UCn3dNorthwindKitch9Lw1",
    title: "Sourdough in 24 Hours, Start to Finish",
    duration: m(21, 15),
    uploadedDaysAgo: 3,
    addedDaysAgo: 3,
  },
  {
    id: "r4m3nBr0th1",
    channelId: "UCn3dNorthwindKitch9Lw1",
    title: "The Weeknight Ramen Broth",
    duration: m(12, 34),
    uploadedDaysAgo: 10,
    addedDaysAgo: 9,
  },
  {
    id: "c4stIr0nCar",
    channelId: "UCn3dNorthwindKitch9Lw1",
    title: "Caring for Cast Iron (Without the Myths)",
    duration: m(8, 2),
    uploadedDaysAgo: 18,
    addedDaysAgo: 17,
  },
  {
    id: "p1eCrUstLab",
    channelId: "UCn3dNorthwindKitch9Lw1",
    title: "Pie Crust Lab: Butter vs. Lard vs. Oil",
    duration: m(16, 49),
    uploadedDaysAgo: 30,
    addedDaysAgo: 28,
  },
  {
    id: "aLp1neRidge",
    channelId: "UCt7hTrailheadDiaries0Qe",
    title: "Three Days on the Alpine Ridge Trail",
    duration: m(24, 6),
    uploadedDaysAgo: 4,
    addedDaysAgo: 4,
  },
  {
    id: "pAck1ngL1st",
    channelId: "UCt7hTrailheadDiaries0Qe",
    title: "My Ultralight Packing List for 2027",
    duration: m(13, 55),
    uploadedDaysAgo: 12,
    addedDaysAgo: 11,
  },
  {
    id: "f0gL4keDawn",
    channelId: "UCt7hTrailheadDiaries0Qe",
    title: "Sunrise Over Fog Lake (No Talking)",
    duration: m(31, 12),
    uploadedDaysAgo: 20,
    addedDaysAgo: 19,
  },
  {
    id: "cAmpC00k1ng",
    channelId: "UCt7hTrailheadDiaries0Qe",
    title: "One-Pot Camp Cooking That Isn't Sad",
    duration: m(11, 47),
    uploadedDaysAgo: 35,
    addedDaysAgo: 33,
  },
  {
    id: "w3athStat10",
    channelId: "UCp1xPixelWorkshop77Hn3d",
    title: "Building a Tiny Solar Weather Station",
    duration: m(19, 3),
    uploadedDaysAgo: 5,
    addedDaysAgo: 5,
  },
  {
    id: "p1xelArtPal",
    channelId: "UCp1xPixelWorkshop77Hn3d",
    title: "Pixel Art Palettes That Just Work",
    duration: m(7, 44),
    uploadedDaysAgo: 13,
    addedDaysAgo: 12,
  },
  {
    id: "k3yb0ardBld",
    channelId: "UCp1xPixelWorkshop77Hn3d",
    title: "I Built a Keyboard From a Kit (and a Mistake)",
    duration: m(22, 18),
    uploadedDaysAgo: 25,
    addedDaysAgo: 24,
  },
  {
    id: "r3troG4meFx",
    channelId: "UCp1xPixelWorkshop77Hn3d",
    title: "Fixing a 30-Year-Old Handheld",
    duration: m(15, 36),
    uploadedDaysAgo: 38,
    addedDaysAgo: 36,
  },
  {
    id: "r41nyW1ndow",
    channelId: "UCq4uQuietHoursRadio2Mzk",
    title: "Rainy Window, Warm Desk (1 Hour Mix)",
    duration: m(61, 20),
    uploadedDaysAgo: 6,
    addedDaysAgo: 6,
  },
  {
    id: "n1ghtTr41n0",
    channelId: "UCq4uQuietHoursRadio2Mzk",
    title: "Night Train Beats",
    duration: m(45, 2),
    uploadedDaysAgo: 14,
    addedDaysAgo: 14,
  },
  {
    id: "l1braryL0fi",
    channelId: "UCq4uQuietHoursRadio2Mzk",
    title: "Library Hours: Lo-fi to Read To",
    duration: m(52, 40),
    uploadedDaysAgo: 27,
    addedDaysAgo: 26,
  },
  {
    id: "lR3adMapsEp",
    channelId: "UCl0nTheLongReadShow5Vb8",
    title: "Ep. 112: The People Who Draw Maps by Hand",
    duration: m(58, 12),
    uploadedDaysAgo: 7,
    addedDaysAgo: 7,
  },
  {
    id: "lR3adBe3sEp",
    channelId: "UCl0nTheLongReadShow5Vb8",
    title: "Ep. 111: A Year With a Beekeeper",
    duration: m(49, 30),
    uploadedDaysAgo: 21,
    addedDaysAgo: 20,
  },
];

/** The admin's own video, uploaded rather than downloaded (docs/uploads.md). */
export const UPLOAD = {
  id: "upload-ridge-hike",
  title: "Ridge hike with Sam and Priya",
  duration: m(4, 18),
  addedDaysAgo: 2,
  colors: ["#0ea5e9", "#0f2a1d"] as const,
};

export interface DemoPerson {
  username: string;
  displayName: string;
}

/** The household besides the admin, whose username comes from the stack's bootstrap settings. */
export const ADMIN_DISPLAY_NAME = "Maya Chen";
export const PEOPLE: readonly DemoPerson[] = [
  { username: "sam", displayName: "Sam Okafor" },
  { username: "priya", displayName: "Priya Raman" },
  { username: "leo", displayName: "Leo Martins" },
];

/** The watch video's chapters (seconds) and SponsorBlock segments. */
export const WATCH_CHAPTERS = [
  { start: 0, end: 48, title: "Three moons in step" },
  { start: 48, end: 215, title: "What a resonance is" },
  { start: 215, end: 512, title: "Why Io is on fire" },
  { start: 512, end: 735, title: "Europa's hidden ocean" },
  { start: 735, end: 892, title: "What the flybys found" },
];
export const WATCH_SEGMENTS = [
  { start: 0, end: 9, category: "intro" },
  { start: 96, end: 152, category: "sponsor" },
  { start: 470, end: 483, category: "interaction" },
  { start: 866, end: 892, category: "outro" },
] as const;

/** Videos the admin's paste preview lists: a playlist not yet downloaded. */
export const PREVIEW_PLAYLIST = {
  id: "PLtrailAlps2026xQ9Lm3Kd4",
  title: "Alps 2026: The Whole Trip",
  channelId: "UCt7hTrailheadDiaries0Qe",
  entries: [
    { id: "aLpsD4y1xx", title: "Day 1: Arriving in Chamonix", duration: m(14, 2) },
    { id: "aLpsD4y2xx", title: "Day 2: The Long Climb", duration: m(19, 40) },
    { id: "aLpsD4y3xx", title: "Day 3: Hut to Hut", duration: m(16, 5) },
    { id: "aLpsD4y4xx", title: "Day 4: Storm Day", duration: m(9, 58) },
    { id: "aLpsD4y5xx", title: "Day 5: Glacier Views", duration: m(21, 33) },
    { id: "aLpsD4y6xx", title: "Day 6: The Descent", duration: m(12, 17) },
    { id: "aLpsD4y7xx", title: "Gear That Survived", duration: m(8, 49) },
  ],
};

/** Downloads not (yet) in the library, for the queue's other states. */
export const QUEUE_ONLY = {
  running: {
    id: "dUmpl1ngsFd",
    title: "Folding Dumplings Four Ways",
    channelId: "UCn3dNorthwindKitch9Lw1",
  },
  queued: [
    {
      id: "m4rsD3lt4xx",
      title: "Mars Had Rivers. Here's the Proof",
      channelId: "UCq8xOrbitalNotes4fK2aZ",
    },
    {
      id: "f0rag1ngFal",
      title: "Autumn Foraging, Carefully",
      channelId: "UCt7hTrailheadDiaries0Qe",
    },
  ],
  rateLimited: {
    id: "l1v3Synth0x",
    title: "Live Synth Session #40",
    channelId: "UCp1xPixelWorkshop77Hn3d",
  },
  held: {
    id: "m4rath0n8Kx",
    title: "8K Aurora Timelapse, Full Night",
    channelId: "UCq8xOrbitalNotes4fK2aZ",
  },
  failed: { id: "pr1v4teVidx", title: "Members-Only Q&A", channelId: "UCn3dNorthwindKitch9Lw1" },
};

export const channelOf = (id: string): DemoChannel => {
  const channel = CHANNELS.find((c) => c.id === id);
  if (channel === undefined) throw new Error(`no demo channel ${id}`);
  return channel;
};

export const daysBefore = (days: number, hours = 0): Date =>
  new Date(DEMO_NOW.getTime() - (days * 24 + hours) * 3_600_000);

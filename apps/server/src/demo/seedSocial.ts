import { randomBytes } from "node:crypto";
import { type Kysely, sql } from "kysely";
import { hashPassword } from "../auth/passwords.ts";
import type { Database } from "../db/schema.ts";
import { addMembers, createGroup } from "../groups/store.ts";
import { saveProgress } from "../library/progress.ts";
import { updatePreferences } from "../library/preferences.ts";
import { saveClip } from "../library/savedClips.ts";
import { replaceTags } from "../library/tags.ts";
import { recordPlaylistItems } from "../downloads/sources.ts";
import { createPlaylist } from "../playlists/store.ts";
import { setLink, setPeople } from "../sharing/manage.ts";
import { ADMIN_DISPLAY_NAME, PEOPLE, WATCH_VIDEO_ID, daysBefore } from "./catalog.ts";
import { type SeededLibrary, entryOf } from "./seedLibrary.ts";
import type { DemoPeople, DemoPerson } from "./seedTypes.ts";

/** The bootstrap admin, renamed for the pictures, and the rest of the household. */
export async function seedPeople(db: Kysely<Database>, adminUsername: string): Promise<DemoPeople> {
  const admin = await db
    .updateTable("users")
    .set({ display_name: ADMIN_DISPLAY_NAME })
    .where("username", "=", adminUsername)
    .returning(["id", "display_name"])
    .executeTakeFirst();
  if (admin === undefined) throw new Error(`no user ${adminUsername} to seed for`);
  const me: DemoPerson = { id: admin.id, username: adminUsername, displayName: admin.display_name };
  const byUsername = new Map([[adminUsername, me]]);
  for (const p of PEOPLE) {
    const row = await db
      .insertInto("users")
      .values({
        username: p.username,
        display_name: p.displayName,
        role: "member",
        // Nobody signs in as them; a password no one knows.
        password_hash: await hashPassword(randomBytes(24).toString("base64url")),
        created_at: daysBefore(90),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    byUsername.set(p.username, { id: row.id, ...p });
  }
  return { admin: me, byUsername };
}

const person = (people: DemoPeople, username: string): DemoPerson => {
  const p = people.byUsername.get(username);
  if (p === undefined) throw new Error(`no demo person ${username}`);
  return p;
};

/** Progress, tags, a saved clip, and SponsorBlock choices beyond the defaults. */
export async function seedViewing(
  db: Kysely<Database>,
  adminId: string,
  library: SeededLibrary,
): Promise<void> {
  const watched: [string, number, number][] = [
    ["s4tUrnR1ngs", 1, 1],
    ["c4stIr0nCar", 1, 2],
    ["r4m3nBr0th1", 0.42, 1],
    ["aLp1neRidge", 0.7, 3],
    ["p1xelArtPal", 0.25, 6],
    ["lR3adMapsEp", 0.55, 2],
    ["n1ghtTr41n0", 0.3, 4],
  ];
  for (const [videoId, fraction, daysAgo] of watched) {
    const media = await db
      .selectFrom("media")
      .select(["id", "duration"])
      .where("video_id", "=", videoId)
      .executeTakeFirstOrThrow();
    const duration = media.duration ?? 600;
    await saveProgress(db, adminId, media.id, fraction * duration, duration);
    await db
      .updateTable("watch_progress")
      .set({
        updated_at: daysBefore(daysAgo),
        ...(fraction === 1 ? { watched_at: daysBefore(daysAgo) } : {}),
      })
      .where("user_id", "=", adminId)
      .where("media_id", "=", media.id)
      .execute();
  }
  const tags: [string, string[]][] = [
    [WATCH_VIDEO_ID, ["space"]],
    ["s4tUrnR1ngs", ["space"]],
    ["s0urD0ugh24", ["baking", "recipes"]],
    ["r4m3nBr0th1", ["recipes"]],
    ["aLp1neRidge", ["trips"]],
  ];
  for (const [videoId, t] of tags) await replaceTags(db, entryOf(library, videoId, adminId), t);
  await saveClip(db, adminId, entryOf(library, WATCH_VIDEO_ID, adminId), { start: 215, end: 290 });
  await updatePreferences(db, adminId, {
    sponsorBlock: {
      video: {
        show: ["filler", "interaction", "intro", "outro", "selfpromo", "sponsor"],
        skip: ["interaction", "selfpromo", "sponsor"],
      },
      audio: {
        show: ["interaction", "music_offtopic", "selfpromo", "sponsor"],
        skip: ["interaction", "music_offtopic", "selfpromo", "sponsor"],
      },
    },
  });
}

/** The admin's own playlists and a queued YouTube one; answers the one the shot opens. */
export async function seedPlaylists(
  db: Kysely<Database>,
  people: DemoPeople,
  library: SeededLibrary,
): Promise<{ baking: string }> {
  const admin = people.admin.id;
  const ids = (videoIds: readonly string[]) => videoIds.map((v) => entryOf(library, v, admin));
  const baking = await createPlaylist(db, admin, {
    name: "Weekend baking",
    description: "Bread on Saturday, pie on Sunday.",
    entryIds: ids(["s0urD0ugh24", "p1eCrUstLab", "c4stIr0nCar", "r4m3nBr0th1"]),
  });
  const later = await createPlaylist(db, admin, {
    name: "Watch later",
    entryIds: ids(["w3athStat10", "k3yb0ardBld", "v0yAg3rG0ld", "pAck1ngL1st", "lR3adBe3sEp"]),
  });
  const priya = person(people, "priya").id;
  const builds = await createPlaylist(db, priya, {
    name: "Builds worth watching",
    entryIds: ["w3athStat10", "k3yb0ardBld"].map((v) => entryOf(library, v, priya)),
  });
  await db.transaction().execute((tx) =>
    recordPlaylistItems(
      tx,
      admin,
      {
        extractor: "youtube",
        sourceId: "PLorbitalOuterPlanets7Qx2",
        title: "The Outer Planets",
        url: "https://www.youtube.com/playlist?list=PLorbitalOuterPlanets7Qx2",
      },
      [WATCH_VIDEO_ID, "s4tUrnR1ngs", "n3ptUn3W1nd", "v0yAg3rG0ld"].map((videoId) => ({
        extractor: "youtube",
        videoId,
      })),
    ),
  );
  const dated: [string, number][] = [
    [baking.id, 12],
    [later.id, 5],
    [builds.id, 9],
  ];
  // Creation times aren't updatable through the typed builder; the pictures need them dated.
  for (const [id, days] of dated) {
    await sql`UPDATE playlists SET created_at = ${daysBefore(days)}, updated_at = ${daysBefore(days - 1)}
      WHERE id = ${id}`.execute(db);
  }
  await sql`UPDATE user_sources SET queued_at = ${daysBefore(10)} WHERE user_id = ${admin}`.execute(
    db,
  );
  await shareBuilds(db, priya, admin, builds.id);
  return { baking: baking.id };
}

async function shareBuilds(db: Kysely<Database>, priya: string, admin: string, playlistId: string) {
  await setPeople(db, priya, "playlist", playlistId, {
    people: [{ kind: "user", id: admin }],
    expiresAt: null,
  });
}

/**
 * The household's sharing: a group, videos and playlists shared both ways, and a public link.
 * Answers the link's code.
 */
export async function seedSharing(
  db: Kysely<Database>,
  people: DemoPeople,
  library: SeededLibrary,
  bakingPlaylist: string,
): Promise<string> {
  const admin = people.admin.id;
  const [sam, priya, leo] = [person(people, "sam"), person(people, "priya"), person(people, "leo")];
  const family = await createGroup(db, admin, "Family");
  await addMembers(db, admin, family.id, [sam.id, priya.id, leo.id]);
  const shares: [string, "entry" | "playlist", string, { kind: "user" | "group"; id: string }][] = [
    [sam.id, "entry", entryOf(library, "s0urD0ugh24", sam.id), { kind: "user", id: admin }],
    [sam.id, "entry", entryOf(library, "f0gL4keDawn", sam.id), { kind: "user", id: admin }],
    [leo.id, "entry", entryOf(library, "n1ghtTr41n0", leo.id), { kind: "group", id: family.id }],
    [admin, "playlist", bakingPlaylist, { kind: "group", id: family.id }],
    [admin, "entry", entryOf(library, WATCH_VIDEO_ID, admin), { kind: "user", id: priya.id }],
  ];
  // Each its own time, newest first as listed, so every run lists them in one order.
  for (const [i, [owner, kind, id, to]] of shares.entries()) {
    const { shareId } = await setPeople(db, owner, kind, id, { people: [to], expiresAt: null });
    const at = daysBefore(1 + i, 3);
    await sql`UPDATE shares SET created_at = ${at}, updated_at = ${at} WHERE id = ${shareId}`.execute(
      db,
    );
  }
  const link = await setLink(db, admin, "entry", entryOf(library, "aLp1neRidge", admin), {
    allowDownload: true,
    expiresAt: null,
  });
  if (link.link === null) throw new Error("the public link has no code");
  const linked = daysBefore(6);
  await sql`UPDATE shares SET created_at = ${linked}, updated_at = ${linked}
    WHERE code = ${link.link.code}`.execute(db);
  await sql`UPDATE groups SET created_at = ${daysBefore(60)}`.execute(db);
  return link.link.code;
}

/** The bell: what the admin was told lately, the newest unread. */
export async function seedNotices(
  db: Kysely<Database>,
  adminId: string,
  watchEntryId: string,
  subscriptionId: string,
): Promise<void> {
  const notices = [
    {
      kind: "shares" as const,
      title: "Sam Okafor shared a video with you",
      body: "Sourdough in 24 Hours, Start to Finish",
      path: "/shared",
      created_at: daysBefore(0, 3),
      read_at: null,
    },
    {
      kind: "downloads" as const,
      title: "Downloaded",
      body: "How Jupiter's Moons Keep Each Other in Line",
      path: `/library/${watchEntryId}`,
      created_at: daysBefore(1),
      read_at: null,
    },
    {
      kind: "subscriptions" as const,
      title: "2 new videos from Orbital Notes",
      body: null,
      path: `/subscriptions/${subscriptionId}`,
      created_at: daysBefore(2),
      read_at: daysBefore(1),
    },
  ];
  for (const n of notices) {
    await db
      .insertInto("notices")
      .values({ user_id: adminId, tag: null, ...n })
      .execute();
  }
}

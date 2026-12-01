import { channelKey } from "../library/channelKey.ts";
import { CHANNELS, DEMO_NOW, WATCH_VIDEO_ID } from "./catalog.ts";
import { entryOf, seedLibrary } from "./seedLibrary.ts";
import { seedDownloads, seedRateLimits, seedRequest, seedSubscriptions } from "./seedQueue.ts";
import { seedNotices, seedPeople, seedPlaylists, seedSharing, seedViewing } from "./seedSocial.ts";
import type { DemoAssets, DemoContext, DemoIds } from "./seedTypes.ts";

export type { DemoAssets, DemoContext, DemoFile, DemoIds, Facts } from "./seedTypes.ts";

/**
 * Fills a freshly migrated Uroboros with the invented sample content of the README and docs
 * screenshots (`mise run screenshots`, docs in tools/screenshots): the household, their libraries,
 * playlists and shares, the admin's downloads, subscriptions and notifications. `adminUsername` is
 * the stack's bootstrap admin, whom the screenshots sign in as. Creates no jobs and nothing due, so
 * the running server leaves it all as it is; answers the ids the screenshots' pages need.
 */
export async function seedDemo(
  ctx: DemoContext,
  assets: DemoAssets,
  adminUsername: string,
): Promise<DemoIds> {
  const people = await seedPeople(ctx.db, adminUsername);
  const admin = people.admin.id;
  const library = await seedLibrary(ctx, assets, people);
  const watchEntryId = entryOf(library, WATCH_VIDEO_ID, admin);
  await seedViewing(ctx.db, admin, library);
  const playlists = await seedPlaylists(ctx.db, people, library);
  const publicCode = await seedSharing(ctx.db, people, library, playlists.baking);
  await seedDownloads(ctx.db, admin, library);
  const requestId = await seedRequest(ctx.db, admin, assets);
  const orbital = await seedSubscriptions(ctx.db, admin, library);
  await seedRateLimits(ctx.db);
  await seedNotices(ctx.db, admin, watchEntryId, orbital);
  const channel = CHANNELS[0];
  const key = channel === undefined ? null : channelKey("youtube", channel.id, channel.name);
  if (key === null) throw new Error("no demo channel to open");
  return {
    now: DEMO_NOW.toISOString(),
    watchEntryId,
    channelKey: key,
    playlistId: playlists.baking,
    requestId,
    publicCode,
  };
}

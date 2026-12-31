import { linkSite } from "@uroboros/contract/cookies";
import { YOUTUBE_SEARCH_RESULTS, type PreviewEntry, type PreviewGroup } from "@uroboros/contract";
import { sql, type Selectable } from "kysely";
import {
  notFromStart,
  probe,
  type PlaylistEntry,
  type PlaylistInfo,
  type ProbeResult,
  type VideoInfo,
} from "@uroboros/ytdlp";
import { dispatchFor, queueDownload } from "../downloads/dispatch.ts";
import { toDownloadError } from "../downloads/errors.ts";
import { publishDownloadEvent } from "../downloads/events.ts";
import { getProfile } from "../downloads/profiles.ts";
import type { ProbeJob } from "../downloads/queues.ts";
import type { DownloadRequestsTable } from "../db/schema.ts";
import type { WorkerDeps } from "./deps.ts";
import { withCookiesFor, withLoginsOf } from "./logins.ts";
import { mediaVideoId } from "../library/mediaKey.ts";
import { RequeueError } from "../jobs/errors.ts";
import { sendNotice } from "../notices/send.ts";
import { broadcastTitle } from "../streams/liveTitle.ts";
import { recheckLive, waitForEnd, wrongVod } from "./liveRequest.ts";
import { upsertMedia } from "./media.ts";
import {
  probeAnswered,
  waitForProbeSite,
  waitIfProbeLimited,
  waitWithoutCookies,
} from "./probeWait.ts";
import { offerForRequest } from "../downloads/cookieOffers.ts";
import { isRateLimit } from "../downloads/rateLimits.ts";
import { takeCookies } from "../siteCookies/forJobs.ts";

const PROBE_TIMEOUT_MS = 120_000;

/** A preview waits a day for its pick from when it is ready, not from the paste (docs/downloads.md). */
const HELD_A_DAY = sql<Date>`now() + interval '1 day'`;

type Deps = WorkerDeps;
type RequestRow = Selectable<DownloadRequestsTable>;

/**
 * yt-dlp's options for a flat probe with these deps (the subscription check lists with them),
 * signed in with the logins `withLoginsOf` put on them, or the cookies `withCookiesFor` did.
 */
export function ytdlpOptions(deps: Deps) {
  return {
    binary: deps.ytdlp.binary,
    ...(deps.ytdlp.env === undefined ? {} : { env: deps.ytdlp.env }),
    ...(deps.ytdlp.logins === undefined ? {} : { logins: deps.ytdlp.logins }),
    ...(deps.ytdlp.cookies === undefined ? {} : { cookies: deps.ytdlp.cookies }),
    ...(deps.ytdlp.jsRuntime === undefined ? {} : { jsRuntime: deps.ytdlp.jsRuntime }),
    timeoutMs: PROBE_TIMEOUT_MS,
    flat: true,
  };
}

/**
 * A preview lists one more than it keeps, so a longer listing says it was cut: yt-dlp stops there
 * (on each of a channel's nested tabs too), instead of paging through thousands of videos.
 */
function previewArgs(deps: Deps): string[] {
  return [`--playlist-items=1:${String(deps.limits.maxPlaylistEntries + 1)}`];
}

type EntrySummary = Omit<PlaylistEntry, "children">;

function previewEntry(e: EntrySummary, fallbackExtractor: string): PreviewEntry | null {
  if (e.kind !== "video" || e.url === null) return null;
  const extractor = e.extractorKey ?? fallbackExtractor;
  return {
    id: mediaVideoId(extractor, e.id, e.url),
    extractor,
    url: e.url,
    title: e.title,
    duration: e.duration,
    uploader: e.uploader ?? e.channel,
    thumbnailUrl: e.thumbnails.at(-1)?.url ?? null,
  };
}

function group(
  name: string,
  url: string,
  ticked: boolean,
  listed: { entries: readonly EntrySummary[]; extractorKey: string | null },
  limit: number,
): PreviewGroup {
  const entries = listed.entries
    .map((e) => previewEntry(e, listed.extractorKey ?? "generic"))
    .filter((e): e is PreviewEntry => e !== null);
  return { name, url, ticked, truncated: entries.length > limit, entries: entries.slice(0, limit) };
}

/** "Blender - Videos" → "Videos"; a tab URL's last segment otherwise. */
function tabName(e: PlaylistEntry): string {
  const fromTitle = e.title?.split(" - ").at(-1)?.trim();
  if (fromTitle !== undefined && fromTitle !== "") return fromTitle;
  const last = (e.url ?? "").replace(/\/+$/, "").split("/").at(-1) ?? "";
  return last === "streams" ? "Live" : last.charAt(0).toUpperCase() + last.slice(1);
}

const isVideosTab = (e: PlaylistEntry) =>
  /\/videos\/?$/.test(e.url ?? "") || tabName(e) === "Videos";

/**
 * A channel's main URL lists its tabs, each of which becomes a group: from the entries the root
 * listing nested under it (current yt-dlp), or else by listing the tab itself.
 */
async function tabGroups(
  deps: Deps,
  info: PlaylistInfo,
  signal?: AbortSignal,
): Promise<PreviewGroup[]> {
  const groups: PreviewGroup[] = [];
  const limit = deps.limits.maxPlaylistEntries;
  for (const tab of info.entries) {
    if (tab.kind !== "playlist" || tab.url === null) continue;
    if (tab.children !== null) {
      const listed = { entries: tab.children, extractorKey: tab.extractorKey ?? info.extractorKey };
      groups.push(group(tabName(tab), tab.url, isVideosTab(tab), listed, limit));
      continue;
    }
    try {
      const listed = await probe(tab.url, {
        ...ytdlpOptions(deps),
        extraArgs: previewArgs(deps),
        ...(signal === undefined ? {} : { signal }),
      });
      if (listed.kind === "video") continue;
      groups.push(group(tabName(tab), tab.url, isVideosTab(tab), listed, limit));
    } catch (err) {
      deps.logger.warn({ err, url: tab.url }, "probing a channel tab failed; leaving it out");
    }
  }
  return groups;
}

async function queueVideo(
  deps: Deps,
  req: { id: string; user_id: string; profile_id: string; url: string },
  info: VideoInfo,
) {
  const profile = await getProfile(deps.db, req.profile_id);
  if (profile === undefined) throw new Error("the request's profile is gone");
  const extractor = (info.extractorKey ?? "generic").toLowerCase();
  const url = info.url ?? req.url;
  const videoId = mediaVideoId(extractor, info.id, url);
  await upsertMedia(deps.db, { extractor, videoId }, info);
  // A live broadcast's title without the time yt-dlp was asked (docs/downloads.md "Live links").
  const title = info.liveStatus === "is_live" ? broadcastTitle(info) : info.title;
  const out = await deps.db.transaction().execute(async (tx) => {
    const queued = await queueDownload(tx, {
      userId: req.user_id,
      requestId: req.id,
      extractor,
      videoId,
      url,
      title,
      profile,
      // Looked at with the person's cookies, at their word: so it is downloaded, from that site. A
      // video the link leads to elsewhere (an article's YouTube one) asks for that site's by itself.
      withCookies: deps.ytdlp.cookies !== undefined && linkSite(url) === linkSite(req.url),
    });
    await tx
      .updateTable("download_requests")
      .set({ state: "queued", kind: "video", title })
      .where("id", "=", req.id)
      .execute();
    return queued;
  });
  if (out.downloadId !== null) {
    await publishDownloadEvent(deps.db, {
      kind: "state",
      downloadId: out.downloadId,
      userId: req.user_id,
    });
  }
  await dispatchFor(deps, req.user_id);
}

/**
 * The source a subscription or a recorded playlist names. A playlist keeps its listing's
 * extractor (as `sources` does); a channel takes its videos' extractor, so its key matches the
 * library's channel page (`youtube`, not `youtubetab`).
 */
function sourceOf(info: PlaylistInfo, url: string, channel: boolean, groups: PreviewGroup[]) {
  const listing = (info.extractorKey ?? "generic").toLowerCase();
  // A page's playlist is named like a page's video: a generic one carries its link's hash.
  if (!channel)
    return { source_extractor: listing, source_id: mediaVideoId(listing, info.id, url) };
  const videos = groups
    .flatMap((g) => g.entries)
    .at(0)
    ?.extractor.toLowerCase();
  // A channel's main URL lists under its handle (`@name`); the channel id is what its tabs and
  // videos carry, so a root and a /videos subscription are the same source.
  return { source_extractor: videos ?? listing, source_id: info.channelId ?? info.id };
}

async function preview(
  deps: Deps,
  req: { id: string; url: string },
  info: PlaylistInfo,
): Promise<void> {
  const isRoot = info.entries.length > 0 && info.entries.every((e) => e.kind === "playlist");
  const groups = isRoot
    ? await tabGroups(deps, info)
    : [group(info.title ?? "Videos", req.url, true, info, deps.limits.maxPlaylistEntries)];
  const kind = isRoot ? "channel" : info.kind;
  await deps.db
    .updateTable("download_requests")
    .set({
      state: "choosing",
      kind,
      title: info.title,
      entries: JSON.stringify(groups),
      expires_at: HELD_A_DAY,
      ...sourceOf(info, req.url, kind === "channel", groups),
    })
    .where("id", "=", req.id)
    .execute();
}

/**
 * A YouTube search (`POST /api/downloads/search`, its results page as the URL): the top videos as
 * one group to download from, unticked. It records no playlist: a search is not one to keep.
 */
async function searchPreview(deps: Deps, req: { id: string; url: string }): Promise<void> {
  const info = await probe(req.url, {
    ...ytdlpOptions(deps),
    extraArgs: [`--playlist-items=1:${String(YOUTUBE_SEARCH_RESULTS)}`],
  });
  const listed =
    info.kind === "video" ? { entries: [info], extractorKey: info.extractorKey } : info;
  const results = group("YouTube", req.url, false, listed, YOUTUBE_SEARCH_RESULTS);
  await deps.db
    .updateTable("download_requests")
    .set({
      state: "choosing",
      kind: "playlist",
      title: info.title,
      entries: JSON.stringify([results]),
      expires_at: HELD_A_DAY,
    })
    .where("id", "=", req.id)
    .execute();
}

/** A link pasted to subscribe to that is one video: nothing to follow, and nothing downloaded. */
async function refuseVideo(deps: Deps, requestId: string): Promise<void> {
  await deps.db
    .updateTable("download_requests")
    .set({
      state: "failed",
      kind: "video",
      error_kind: "not_a_feed",
      error_message: "a single video, not a channel or playlist",
    })
    .where("id", "=", requestId)
    .execute();
}

type ProbedRequest = Pick<RequestRow, "id" | "user_id" | "profile_id" | "url" | "intent">;

/**
 * Resolves a pasted link: a video is queued (or, pasted to subscribe to, refused); a playlist or
 * channel becomes a preview, as does a search. With `cookies`, the person's own, which they said yes
 * to for this link.
 */
async function resolve(deps: Deps, req: ProbedRequest, cookies: string | null): Promise<void> {
  if (req.intent === "search") {
    await searchPreview(deps, req);
    return;
  }
  // The requester's own logins, for this probe and a channel's tab probes.
  const signedIn =
    cookies === null ? await withLoginsOf(deps, req.user_id) : withCookiesFor(deps, cookies);
  // A live link to download is asked for from its start; one that can't be waits for its end.
  const live = req.intent === "download";
  const queue = (found: VideoInfo) => queueVideo(signedIn, req, found);
  let info: ProbeResult;
  try {
    info = await probe(req.url, {
      ...ytdlpOptions(signedIn),
      extraArgs: previewArgs(deps),
      liveFromStart: live,
    });
  } catch (err) {
    if (live && notFromStart(err)) return waitForEnd(signedIn, req, queue);
    throw err;
  }
  if (live && wrongVod(req.url, info)) return waitForEnd(signedIn, req, queue);
  if (info.kind !== "video") {
    await preview(signedIn, req, info);
    // A pasted playlist or channel now waits for the person to pick from it: the bell lists it.
    if (req.intent === "download") {
      await publishDownloadEvent(deps.db, { kind: "requests", userId: req.user_id });
    }
  } else if (req.intent === "subscribe") await refuseVideo(deps, req.id);
  else await queue(info);
}

/** A live link waiting for its broadcast to end looks again (docs/downloads.md "Live links"). */
async function recheck(deps: Deps, req: ProbedRequest & Parameters<typeof recheckLive>[1]) {
  const signedIn = await withLoginsOf(deps, req.user_id);
  await recheckLive(signedIn, req, (info) => queueVideo(signedIn, req, info));
}

/**
 * The cookies to look at a pasted link with: only while its person's yes to them stands
 * (docs/downloads.md "Cookies"), and never for a live link looked at again and again.
 */
async function cookiesFor(
  deps: Deps,
  req: Pick<RequestRow, "id" | "state" | "user_id" | "url" | "cookies_ok_at">,
): Promise<string | null> {
  if (req.state !== "probing" || req.cookies_ok_at === null) return null;
  const cookies = await takeCookies(deps.db, deps.ytdlp.secretsKey, req.user_id, req.url);
  if (cookies === null) {
    // Removed since, or they no longer open: the yes was to those, and never to any saved later.
    await deps.db
      .updateTable("download_requests")
      .set({ cookies_ok_at: null })
      .where("id", "=", req.id)
      .execute();
    await publishDownloadEvent(deps.db, { kind: "requests", userId: req.user_id });
  }
  return cookies;
}

/** A link the Downloads page listed, and perhaps a toast asked about, that came to something at last. */
async function noLongerStuck(deps: Deps, req: Pick<RequestRow, "id" | "user_id">): Promise<void> {
  await deps.db
    .updateTable("download_requests")
    .set({ cookies_offered_at: null })
    .where("id", "=", req.id)
    .execute();
  await publishDownloadEvent(deps.db, { kind: "requests", userId: req.user_id });
}

/**
 * A link their cookies didn't help either (docs/downloads.md "Cookies"): told as a failed download
 * is, since they answered a toast, perhaps on another page, and no second one asks.
 */
async function tellFailedWithCookies(
  deps: Deps,
  req: Pick<RequestRow, "id" | "user_id" | "url">,
  body: string,
): Promise<void> {
  await sendNotice(
    { db: deps.db, notify: deps.queues.notify },
    {
      userId: req.user_id,
      topic: "failed",
      message: {
        title: `Failed with your cookies too: ${req.url}`,
        body,
        path: "/downloads",
        tag: `cookies-${req.id}`,
      },
      urgency: "high",
    },
  );
}

/**
 * A look that failed: waits out its site's rate limit (throws), or records why. The page lists it,
 * and it is offered the person's cookies, unless it had them.
 */
async function lookFailed(
  deps: Deps,
  req: Parameters<typeof waitIfProbeLimited>[1],
  hadCookies: boolean,
  err: unknown,
): Promise<void> {
  if (!hadCookies) await waitIfProbeLimited(deps, req, err);
  else if (isRateLimit(err)) await waitWithoutCookies(deps, req);
  const failure = toDownloadError(err);
  deps.logger.warn({ err, requestId: req.id }, "probe failed");
  await deps.db
    .updateTable("download_requests")
    .set({
      state: "failed",
      error_kind: failure.kind,
      error_message: failure.message,
      stderr_tail: failure.stderrTail,
      // A toast from while it waited is over: `offerForRequest` asks anew where they may help.
      cookies_offered_at: null,
      // Kept where it had them, for the page to say so: nothing looks at a failed link again but
      // another yes.
      ...(hadCookies ? {} : { cookies_ok_at: null }),
    })
    .where("id", "=", req.id)
    .execute();
  if (hadCookies) await tellFailedWithCookies(deps, req, failure.message);
  else await offerForRequest(deps.db, deps.ytdlp.secretsKey, req.id);
  await publishDownloadEvent(deps.db, { kind: "requests", userId: req.user_id });
}

/**
 * The probe queue's consumer: resolves one request still probing, or records why it failed; or
 * looks again at a live link waiting for its broadcast to end.
 */
export function probeProcessor(deps: Deps) {
  return async (job: { data: ProbeJob }): Promise<void> => {
    const req = await deps.db
      .selectFrom("download_requests")
      .select([
        "id",
        "user_id",
        "profile_id",
        "url",
        "state",
        "intent",
        "retry_at",
        "title",
        "created_at",
        "live_since",
        "cookies_ok_at",
      ])
      .where("id", "=", job.data.requestId)
      .executeTakeFirst();
    if (req?.state !== "probing" && req?.state !== "waiting") return;
    const cookies = await cookiesFor(deps, req);
    // A site rate-limiting this server is not asked: the request waits, probing (throws).
    if (cookies === null) await waitForProbeSite(deps, req);
    try {
      if (req.state === "waiting") await recheck(deps, req);
      else await resolve(deps, req, cookies);
      if (cookies === null) await probeAnswered(deps, req);
      if (cookies !== null || req.retry_at !== null) await noLongerStuck(deps, req);
    } catch (err) {
      // Waiting for a broadcast to end: back to the queue, to look again later.
      if (err instanceof RequeueError) throw err;
      await lookFailed(deps, req, cookies !== null, err);
    }
  };
}

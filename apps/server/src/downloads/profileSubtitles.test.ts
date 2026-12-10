import { randomUUID } from "node:crypto";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { ApiErrorBody, FormatProfile } from "@uroboros/contract";
import { pino } from "pino";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser, signedIn, type SignedIn } from "../../test/auth.ts";
import { TestDb } from "../../test/testDb.ts";
import { createApp } from "../api/app.ts";
import {
  argsOf,
  profileRevision,
  subtitleChoiceOf,
  subtitlePacing,
  ytdlpArgsFor,
  type ProfileArgs,
} from "./profiles.ts";

/**
 * A profile's subtitles (docs/library.md "Subtitles and chapters"): which languages its downloads
 * fetch, automatic captions or not, or none; the video's, so a change leaves the revision alone.
 */

const logger = pino({ level: "silent" });
let testDb: TestDb;
let member: SignedIn;
let n = 0;

beforeAll(async () => {
  testDb = await TestDb.create();
});
afterAll(async () => {
  await testDb.close();
});

/** A person of each test's own, so built-ins they edit stay theirs alone. */
async function someone(): Promise<SignedIn> {
  member = await signedIn(testDb.db, { username: `psubs${String(++n)}` });
  return member;
}

const app = (s: SignedIn): OpenAPIHono =>
  asUser(createApp({ db: testDb.db, version: "t", logger }, { webDist: null }), s);

const send = (s: SignedIn, method: string, path: string, json?: unknown) =>
  app(s).request(path, {
    method,
    headers: { "content-type": "application/json" },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });

async function create(s: SignedIn, over: Record<string, unknown> = {}) {
  return send(s, "POST", "/api/format-profiles", {
    name: `p-${randomUUID().slice(0, 8)}`,
    format: "bv*+ba/b",
    ...over,
  });
}

async function list(s: SignedIn): Promise<FormatProfile[]> {
  return z.array(FormatProfile).parse(await (await send(s, "GET", "/api/format-profiles")).json());
}

const SPANISH_OFF = { enabled: false, languages: ["es", "pt-BR"], automatic: false };

describe("a profile's subtitles", () => {
  it("are English with automatic captions, for the built-ins and a new profile alike", async () => {
    const s = await someone();
    for (const p of await list(s)) {
      expect([p.name, p.subtitles]).toEqual([
        p.name,
        { enabled: true, languages: ["en"], automatic: true },
      ]);
    }
    const res = await create(s);
    expect(res.status).toBe(201);
    expect(FormatProfile.parse(await res.json()).subtitles).toEqual({
      enabled: true,
      languages: ["en"],
      automatic: true,
    });
  });

  it("change without changing the revision, which only the file's own arguments make", async () => {
    const s = await someone();
    const made = FormatProfile.parse(await (await create(s)).json());
    const res = await send(s, "PATCH", `/api/format-profiles/${made.id}`, {
      subtitles: SPANISH_OFF,
    });
    expect(res.status).toBe(200);
    const edited = FormatProfile.parse(await res.json());
    expect(edited.subtitles).toEqual(SPANISH_OFF);
    expect(edited.revision).toBe(made.revision);
    // An edit of something else keeps them.
    const renamed = FormatProfile.parse(
      await (
        await send(s, "PATCH", `/api/format-profiles/${made.id}`, { name: `r-${String(n)}` })
      ).json(),
    );
    expect(renamed.subtitles).toEqual(SPANISH_OFF);
  });

  it("go along when a person edits a built-in's subtitles into a profile of their own", async () => {
    const s = await someone();
    const builtIn = (await list(s)).find((p) => p.isDefault);
    if (builtIn === undefined) throw new Error("no built-in default");
    const res = await send(s, "PATCH", `/api/format-profiles/${builtIn.id}`, {
      subtitles: SPANISH_OFF,
    });
    const copy = FormatProfile.parse(await res.json());
    expect(copy.id).not.toBe(builtIn.id);
    expect(copy.subtitles).toEqual(SPANISH_OFF);
    expect(copy.revision).toBe(builtIn.revision);
  });

  it("keep each language once", async () => {
    const s = await someone();
    const res = await create(s, {
      subtitles: { enabled: true, languages: ["en", "de", "en"], automatic: true },
    });
    expect(FormatProfile.parse(await res.json()).subtitles.languages).toEqual(["en", "de"]);
  });

  it("refuse a language that isn't a code (400)", async () => {
    const s = await someone();
    const res = await create(s, {
      subtitles: { enabled: true, languages: ["en.*"], automatic: true },
    });
    expect(res.status).toBe(400);
  });

  it("are no longer yt-dlp's subtitle flags among a profile's extra arguments (400)", async () => {
    const s = await someone();
    const res = await create(s, { extraArgs: ["--write-subs", "--sub-langs=de"] });
    expect(res.status).toBe(400);
    expect(ApiErrorBody.parse(await res.json()).message).toBe(
      "subtitles are set in the profile's Subtitles settings, not with --write-subs",
    );
  });

  it("let a profile saved with those flags still be edited, losing them", async () => {
    const s = await someone();
    const made = FormatProfile.parse(
      await (await create(s, { extraArgs: ["--embed-metadata"] })).json(),
    );
    await testDb.db
      .updateTable("format_profiles")
      .set({ extra_args: ["--embed-metadata", "--write-subs", "--embed-subs"] })
      .where("id", "=", made.id)
      .execute();
    const res = await send(s, "PATCH", `/api/format-profiles/${made.id}`, { format: "b" });
    expect(res.status).toBe(200);
    expect(FormatProfile.parse(await res.json()).extraArgs).toEqual(["--embed-metadata"]);
  });
});

const ARGS: ProfileArgs = {
  format: "b",
  mergeFormat: null,
  audioOnly: false,
  audioFormat: null,
  extraArgs: ["--sleep-requests=0.75", "--sleep-interval=10", "--sleep-subtitles=5"],
};

describe("a download's subtitle choice", () => {
  it("is English with automatic captions for one queued before profiles had subtitles", () => {
    expect(subtitleChoiceOf(ARGS)).toEqual({ languages: ["en"], automatic: true });
  });

  it("is the profile's when it fetches them, and none when they are off", () => {
    const subtitles = { enabled: true, languages: ["de"], automatic: false };
    expect(subtitleChoiceOf({ ...ARGS, subtitles })).toEqual({
      languages: ["de"],
      automatic: false,
    });
    expect(subtitleChoiceOf({ ...ARGS, subtitles: { ...subtitles, enabled: false } })).toBeNull();
  });

  it("is paced by the profile's own request and subtitle sleeps, nothing else", () => {
    expect(subtitlePacing(ARGS)).toEqual(["--sleep-requests=0.75", "--sleep-subtitles=5"]);
  });

  it("leaves the revision alone", () => {
    expect(
      profileRevision({
        ...ARGS,
        subtitles: { enabled: false, languages: ["de"], automatic: false },
      }),
    ).toBe(profileRevision(ARGS));
  });

  it("never runs a retired subtitle flag a profile or a queued download still holds", () => {
    const old = { ...ARGS, extraArgs: ["--write-subs", "--sub-langs=en.*", "--embed-chapters"] };
    expect(ytdlpArgsFor(old).extraArgs).not.toContain("--write-subs");
    expect(ytdlpArgsFor(old).extraArgs).toContain("--embed-chapters");
  });
});

describe("argsOf", () => {
  it("snapshots the profile's subtitles beside its arguments, without retired flags", async () => {
    const s = await someone();
    const made = FormatProfile.parse(await (await create(s, { subtitles: SPANISH_OFF })).json());
    await testDb.db
      .updateTable("format_profiles")
      .set({ extra_args: ["--write-auto-subs", "--embed-chapters"] })
      .where("id", "=", made.id)
      .execute();
    const row = await testDb.db
      .selectFrom("format_profiles")
      .selectAll()
      .where("id", "=", made.id)
      .executeTakeFirstOrThrow();
    expect(argsOf(row)).toMatchObject({
      extraArgs: ["--embed-chapters"],
      subtitles: SPANISH_OFF,
    });
  });
});

import { z } from "@hono/zod-openapi";

/** `GET /api/health`, liveness: a process that answers is alive; no dependency is checked. */
export const Liveness = z.object({ status: z.literal("ok") }).openapi("Liveness");
export type Liveness = z.infer<typeof Liveness>;

/**
 * `ok` and `degraded` once the replica has migrated and attached its database (both 200: a
 * dependency blip keeps it ready); `starting` (503) before that.
 */
export const ReadinessStatus = z.enum(["ok", "degraded", "starting"]).openapi("ReadinessStatus");
export type ReadinessStatus = z.infer<typeof ReadinessStatus>;

export const DependencyName = z.enum(["database"]).openapi("DependencyName");
export type DependencyName = z.infer<typeof DependencyName>;

/** `GET /api/ready`: whether this replica takes traffic, and which dependencies fail. */
export const Readiness = z
  .object({ status: ReadinessStatus, failing: z.array(DependencyName) })
  .openapi("Readiness");
export type Readiness = z.infer<typeof Readiness>;

export const Info = z
  .object({
    name: z.literal("uroboros"),
    version: z.string(),
    /** `UROBOROS_PUBLIC_BASE_URL`, when set: the origin public links are copied with. */
    publicBaseUrl: z.string().nullable(),
    /**
     * Whether people can make clips of their videos, to save or share (`UROBOROS_CLIPS_ENABLED`,
     * read at start; docs/sharing.md#clips). An older server, which has none, answers without it:
     * off.
     */
    clips: z.boolean().default(false),
    /**
     * Whether subscriptions to YouTube channels can check by WebSub push: `UROBOROS_PUBLIC_BASE_URL`
     * is set, for Google's hub to call back on (docs/automation.md#checks). An older
     * server answers without it: off.
     */
    websub: z.boolean().default(false),
    /**
     * How many streams one person may watch at once (`UROBOROS_MAX_STREAMS_PER_USER`;
     * docs/streams.md), for the web app to say when it refuses another. An older server answers
     * without it: its fixed three.
     */
    maxStreamsPerUser: z.number().int().positive().default(3),
    /**
     * Whether a library search looks in the pictures too (smart search, docs/smart-search.md): on by
     * its setting, and with all it needs. An older server answers without it: off.
     */
    smartSearch: z.boolean().default(false),
  })
  .openapi("Info");
export type Info = z.infer<typeof Info>;

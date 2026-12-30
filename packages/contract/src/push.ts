import { z } from "@hono/zod-openapi";
import { NOTICE_TOPICS, PUSH_TOPICS, TOAST_TOPICS } from "./notices.ts";

/** The longest device label the server keeps; a longer one is cut, not refused. */
export const PUSH_LABEL_CHARS = 64;

export const PushDeviceId = z.uuid().openapi("PushDeviceId");
export type PushDeviceId = z.infer<typeof PushDeviceId>;

/** One browser that takes the caller's notifications. Times are ISO 8601. */
export const PushDevice = z
  .object({
    id: PushDeviceId,
    label: z.string(),
    createdAt: z.iso.datetime(),
    lastSuccessAt: z.iso.datetime().nullable(),
    failedAt: z.iso.datetime().nullable(),
  })
  .openapi("PushDevice");
export type PushDevice = z.infer<typeof PushDevice>;

/** Whether this server pushes, the VAPID key browsers subscribe with, and the caller's devices. */
export const PushView = z
  .object({
    enabled: z.boolean(),
    /** base64url, uncompressed P-256; null while push is off. */
    publicKey: z.string().nullable(),
    devices: z.array(PushDevice),
    maxDevices: z.number().int().positive(),
  })
  .openapi("PushView");
export type PushView = z.infer<typeof PushView>;

/** A browser's `PushSubscription.toJSON()`, flattened, plus a name to know it by. */
export const PushSubscriptionBody = z
  .object({
    endpoint: z.string().min(1).max(2048),
    /** base64url P-256 public key of the browser. */
    p256dh: z.string().min(1).max(256),
    /** base64url 16-byte auth secret of the browser. */
    auth: z.string().min(1).max(256),
    label: z.string().max(512),
  })
  .openapi("PushSubscriptionBody");
export type PushSubscriptionBody = z.infer<typeof PushSubscriptionBody>;

export const PushTestOutcome = z.enum(["delivered", "gone", "failed"]).openapi("PushTestOutcome");
export type PushTestOutcome = z.infer<typeof PushTestOutcome>;

export const PushTestResult = z.object({ outcome: PushTestOutcome }).openapi("PushTestResult");
export type PushTestResult = z.infer<typeof PushTestResult>;

/** Whether this browser's endpoint is one of the caller's devices, or was turned off from another device. */
export const PushEndpointStatus = z
  .object({ known: z.boolean(), turnedOffElsewhere: z.boolean() })
  .openapi("PushEndpointStatus");
export type PushEndpointStatus = z.infer<typeof PushEndpointStatus>;

/** Yes or no for each of `topics`, none left out. */
const choices = <T extends string>(topics: readonly T[]) =>
  z.object(Object.fromEntries(topics.map((t) => [t, z.boolean()])) as Record<T, z.ZodBoolean>);

/**
 * Which notices a person gets (docs/push.md#choosing), each kind on its own: `bell` files it in the
 * list under the bell, `push` sends it to their devices, `toast` keeps what asks them something on
 * screen until they answer. All of them by default.
 */
export const NotificationPrefs = z
  .object({
    bell: choices(NOTICE_TOPICS),
    push: choices(PUSH_TOPICS),
    // A replica of the release before says nothing of `cookies`.
    toast: choices(TOAST_TOPICS).extend({ cookies: z.boolean().default(true) }),
  })
  .openapi("NotificationPrefs");
export type NotificationPrefs = z.infer<typeof NotificationPrefs>;

/** Some kinds turned on or off; those left out stay as they are, whatever set them last. */
export const NotificationPrefsPatch = z
  .object({
    bell: choices(NOTICE_TOPICS).partial(),
    push: choices(PUSH_TOPICS).partial(),
    toast: choices(TOAST_TOPICS).partial(),
  })
  .partial()
  .openapi("NotificationPrefsPatch");
export type NotificationPrefsPatch = z.infer<typeof NotificationPrefsPatch>;

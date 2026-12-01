import type { ColumnType, Generated } from "kysely";

type Timestamp = ColumnType<Date, Date | string, Date | string>;

/**
 * `websub_topics`: Google's hub subscription for one YouTube channel, serving every subscription to
 * it that watches by push (docs/automation.md#watching-for-new-videos).
 */
export interface WebsubTopicsTable {
  id: Generated<string>;
  /** The channel's UC… id; the topic is its feed. */
  channel_id: string;
  /** The callback's path segment: random, so a callback can't be guessed. */
  token: string;
  /** What the hub signs each notification with (`hub.secret`). */
  secret: string;
  /** The callback URL registered; a different public URL subscribes again. */
  callback: string;
  wanted: ColumnType<"subscribe" | "unsubscribe", "subscribe" | "unsubscribe" | undefined>;
  requested_at: ColumnType<Date, Date | string | undefined, Date | string>;
  /** When the hub's subscription ends, as its verification said; null until verified. */
  lease_until: Timestamp | null;
  notified_at: Timestamp | null;
  /** Why the last request to the hub failed; null once one succeeds. */
  error: string | null;
  created_at: Generated<Date>;
}

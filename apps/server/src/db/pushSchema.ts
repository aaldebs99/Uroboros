import type { ColumnType, Generated } from "kysely";

/** Web Push's tables (docs/push.md), kept apart from schema.ts for its length. */

/** A `TIMESTAMPTZ`: read as a `Date`, written as a `Date` or an ISO string (as in schema.ts). */
type Timestamp = ColumnType<Date, Date | string, Date | string>;

/** `push_devices`: one browser's Web Push subscription (docs/push.md). */
export interface PushDevicesTable {
  id: Generated<string>;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  label: string;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  last_success_at: Timestamp | null;
  failed_at: Timestamp | null;
}

/** `vapid_keys`: the single generated VAPID pair (id is always 1). */
export interface VapidKeysTable {
  id: number;
  public_key: string;
  private_key: string;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

/** `push_device_tombstones`: an endpoint turned off from another device. */
export interface PushDeviceTombstonesTable {
  endpoint_hash: Buffer;
  user_id: string;
  deleted_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

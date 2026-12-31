import type { ColumnType } from "kysely";

/** `site_cookies`: a person's own cookies for one site, sealed (docs/downloads.md "Cookies"). */
export interface SiteCookiesTable {
  user_id: string;
  /** Its registered name (`cookieSite`): "youtube.com". */
  site: string;
  cookies_sealed: Buffer;
  saved_at: ColumnType<Date, Date | string | undefined, Date | string>;
  /** When a run last had them; null while none has. */
  last_used_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
}

import type { ColumnType, Generated } from "kysely";

/** The sign-in tables (docs/auth.md), kept apart from schema.ts for its length. */

type Timestamp = ColumnType<Date, Date | string, Date | string>;

/** `auth_sessions`: a signed-in browser; only the token's SHA-256 is stored. */
export interface AuthSessionsTable {
  token_hash: Buffer;
  user_id: string;
  csrf: string;
  user_agent: string | null;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  last_seen_at: ColumnType<Date, Date | string | undefined, Date | string>;
  expires_at: Timestamp;
}

/** `auth_logins`: an OIDC sign-in waiting for its callback. */
export interface AuthLoginsTable {
  state_hash: Buffer;
  binding_hash: Buffer;
  nonce: string;
  pkce_verifier: string;
  return_to: string;
  expires_at: Timestamp;
}

/** `oidc_grants`: an SSO user's refresh token for the claims sync. */
export interface OidcGrantsTable {
  user_id: string;
  refresh_token: string;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

/** `api_tokens`: a personal API token; only its SHA-256 is stored. */
export interface ApiTokensTable {
  id: Generated<string>;
  user_id: string;
  name: string;
  token_hash: Buffer;
  scopes: ColumnType<("api" | "mcp")[], ("api" | "mcp")[] | undefined, never>;
  read_only: ColumnType<boolean, boolean | undefined, never>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  last_used_at: Timestamp | null;
}

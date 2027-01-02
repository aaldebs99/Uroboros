# Sign-in and accounts

Use the sign-in method your administrator gave you. A **local account** has a Uroboros username and
password. **Single sign-on (SSO)** sends you to your organization's identity provider. Even if the
names match, these are separate accounts with separate libraries. Signing in a different way won't
link them.

You need an account to use the library. You don't need one to open a [public link](sharing.md#public-links).

## Signing in

If you forget a local password, ask an administrator to reset it. There's no email reset or public
registration form. For an SSO password, use your provider's recovery process instead.

| What you see                       | What to do                                                                                                            |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Local sign-in isn't offered        | Use SSO. An administrator can turn off local login for the whole server.                                              |
| Too many attempts (429)            | Stop retrying and wait for the 15-minute limit to clear. Other people on your network may share the same address.     |
| The provider isn't reachable       | Wait for the sign-in button to become available. If it stays disabled, ask the administrator to check OIDC discovery. |
| An expired or canceled SSO sign-in | Start again in the same browser. The sign-in request lasts ten minutes and only works once.                           |
| Unregistered account               | The provider recognized you, but Uroboros isn't accepting new SSO accounts. Contact the administrator.                |
| Disabled account                   | Ask an administrator to re-enable it. Resetting your password won't enable it.                                        |

**Sign out** ends this browser's session. With SSO, Uroboros also redirects to the provider's
end-session URL when available. Check that you've signed out there too on a shared computer.

## Sessions and CSRF

Open **Account** to review signed-in browsers. Sign out a single session you don't recognize or
choose **Sign out everywhere else** to keep only this one. Sessions expire a fixed time after
sign-in, even if you're active. The default is 720 hours (30 days), set by `UROBOROS_SESSION_TTL_HOURS`.

**If you suspect someone has your password**, change it and review **Settings › Tokens**. Changing
your own local password signs out your other sessions but **does not revoke API tokens**. Revoke
any you don't recognize. An administrator resetting your password or disabling your account ends
all sessions and deletes all your tokens. Enabling the account again doesn't restore them.

For browser integrations, `POST /api/auth/local/login` accepts `username` and `password` as JSON.
A successful sign-in returns 204 and sets cookies. On writes, send the readable `uroboros_csrf`
cookie's value in `X-Uroboros-CSRF`. Both must match the session or the request returns 403.
Use a personal token for scripts rather than copying session cookies.

## API tokens

In **Settings › Tokens**, choose **New token**, give it a unique name and choose the access the
client needs. Copy the secret when you create it. You can't reveal it again. If you lose it, revoke
it and make another. You can have up to 20 tokens. They don't expire on their own.

The `api` scope (the default) allows REST calls. The `mcp` scope allows [MCP tools](mcp.md). A
client can use both if you grant both. **Read-only** restricts REST to GET, HEAD and OPTIONS, so it
can't even start a playback session. MCP hides and refuses tools that write.

For example, set `UROBOROS_URL` to your server address and `UROBOROS_TOKEN` to your REST token
in your local shell. These are example shell variables, not server settings. This request lists the
first page of visible library entries:

```sh
curl --fail --header "Authorization: Bearer $UROBOROS_TOKEN" \
  "$UROBOROS_URL/api/library?hidden=false"
```

Bearer requests don't need a CSRF header. A 401 usually means the token is missing or invalid. For
a 403, check scopes, read-only access and whether the operation requires a browser. Tokens can't
access `/api/admin`, `/api/me/tokens`, `/api/me/password`, `/api/me/sessions`, `/api/me/push`,
`/api/me/site-logins`, `/api/me/site-cookies` or their subroutes. An admin's REST token still has
admin visibility on other routes, including downloads. MCP always acts as a member.

## Accounts

Administrators manage accounts in **Admin › Users**. Choose **Add user** for a local account.
You can rename local accounts, reset passwords, assign the member or admin role, disable accounts
and delete them. You can disable SSO accounts, but you can't delete them or override their role.
You can't disable, delete or change the role of your own account. There is no account CLI.

### First administrator

Without OIDC, set both `UROBOROS_BOOTSTRAP_USERNAME` and `UROBOROS_BOOTSTRAP_PASSWORD` before
starting the server. With OIDC the pair is optional. Use a unique password of at least 12 characters.
The production Compose file supplies no default. The development shortcuts can supply `admin` /
`admin` with `UROBOROS_ALLOW_WEAK_BOOTSTRAP_PASSWORD=true`; never use those defaults in production.

The username can contain 1–64 letters (`a`–`z`), digits, periods, underscores or hyphens.
The bootstrap account can't be disabled or deleted. Every startup reapplies its configured name,
password and admin role. **Update the configured password** when you rotate it. Otherwise the next restart
will restore the old password. If no account is marked as the bootstrap admin, an existing local account with that
username becomes the bootstrap admin.

### Set up single sign-on

1. Set `UROBOROS_PUBLIC_BASE_URL` to the external HTTPS URL. Register that URL followed by
   `/api/auth/oidc/callback` as the redirect URI at your provider. It must support PKCE S256 and
   `client_secret_basic`.
2. Set `UROBOROS_OIDC_ISSUER`, `UROBOROS_OIDC_CLIENT_ID` and `UROBOROS_OIDC_CLIENT_SECRET`
   together. `UROBOROS_OIDC_DISPLAY_NAME` controls the sign-in button's label.
3. Include group membership in the ID token. `UROBOROS_OIDC_GROUPS_CLAIM` defaults to `groups`.
   Membership in any group in `UROBOROS_OIDC_ADMIN_GROUPS` (comma-separated, default `authentik Admins`)
   grants admin access. Everyone else is a member. These groups don't grant access to shared videos;
   use [sharing groups](sharing.md#groups) for that.
4. Restart the service and verify an admin can sign in through the provider **before** setting
   `UROBOROS_LOCAL_LOGIN=false`.

By default anyone the provider admits gets an account on first sign-in. Restrict access at the
provider. `UROBOROS_OIDC_AUTO_CREATE=false` limits sign-in to existing SSO identities, matched by
issuer and subject. To admit someone new, enable creation while they sign in once. Creating a local
account with their name won't work. On a new server, disabling both account creation and local login
locks everyone out.

## Claims sync

SSO sign-in refreshes your name, email, groups and role. With background sync on, Uroboros requests
`offline_access`. Configure the provider to issue refresh tokens if you want changes to take effect
between sign-ins. `UROBOROS_OIDC_SYNC_INTERVAL_SECS` defaults to 900; zero disables background
sync. Use **Admin › Users › Sync with** your provider to run a pass immediately, even if scheduled
sync is off. A 409 means a pass is already running.

**Manual sync can only contact the provider for accounts with a stored refresh token.** When sync
is off, Uroboros doesn't request `offline_access`. A sign-in without a refresh token removes any
previous grant. For those accounts, sync can reapply the admin rules to stored groups, but new
membership changes at the provider won't take effect until the next sign-in. To block access
immediately, disable the account in **Admin › Users**.

Replicas check every minute, starting after 15 seconds. A database lock lets only one redeem
refresh tokens at once. A pass reapplies the admin group settings to stored groups, then refreshes
due accounts, oldest first. A manual pass ignores the age threshold. An unreachable provider leaves
claims unchanged. A refused grant (`invalid_grant`) clears the grant and groups, reduces the role to
member and blocks sessions and tokens until a successful SSO sign-in. A fresh sign-in supersedes an
in-progress refresh, even when the provider issues no new refresh token.

## Operator notes

Enable `UROBOROS_TRUST_PROXY` only behind a trusted proxy that appends the client address. Uroboros
uses the last `X-Forwarded-For` entry in that case. Compose sets this behind Caddy. Local sign-in
counts failures across replicas in Postgres. Within 15 minutes the limits are five per username and
address, 30 per address and 100 per username across addresses. IPv6 addresses share a /64 limit.
Attempts count before verification. Unknown names and incorrect passwords both return 401; a disabled
local account returns 403 only after the password checks out.

Local passwords use Argon2id. The `uroboros_session` cookie is HttpOnly, SameSite=Strict and Secure
on HTTPS. Only hashes of session secrets and API tokens are stored. The leader cleans up expired
sessions and pending sign-ins hourly. Last-seen timestamps update asynchronously at most once a
minute, so they aren't a live activity log.

OIDC discovery retries with a backoff of 1–60 seconds. The callback checks the pending state against
the `uroboros_oidc` browser cookie, verifies the nonce, issuer, audience, expiry and signature using
the provider's public keys, and permits only same-origin return paths. The ID token isn't stored,
so the logout redirect doesn't include an `id_token_hint`.

## Out of scope

There is no self-registration form, email password reset or device-code sign-in. A deployment
supports one OIDC provider. Plan any account migration before changing issuers: an identity at a
new issuer isn't the same account, even with the same email address.

[All guides](README.md)

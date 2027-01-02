# Connect an AI client to Uroboros

The [Model Context Protocol](https://modelcontextprotocol.io) (MCP) lets a compatible client use
your library. For example, you can ask it to find a talk, read the captions and tell you when the
speaker mentions a topic. With write access it can also download videos, organize playlists and
manage subscriptions.

**Start with a read-only token.** A client can see the results it requests, including titles and
transcripts. Check how it handles that data before connecting a private library. You don't need an
admin account or a token with REST access just to use MCP tools.

## Tokens for MCP

1. Open **Settings › Tokens › New token**. Name it after the client so you can revoke just that
   connection later.
2. Select **MCP**. Clear the API scope unless the client also needs REST endpoints. Select
   **Read-only** unless you want the client to make changes. If MCP is disabled, see
   [Turning it on](#turning-it-on).
3. Choose **Create**. Copy the secret now; this is the only time Uroboros shows it. Use the server
   address in the dialog. It's the public base URL, or the browser's origin, followed by `/api/mcp`.
4. Configure your client, reconnect and ask it to list your playlists. If you no longer use the
   client, choose **Revoke** next to its token in Settings.

These examples use `https://tube.example`. Replace it with your own address. Use HTTPS and keep
secrets out of shared configuration, source control, screenshots and shell history.

### Claude Code

The token dialog includes a command. If you've already put the token in a local environment
variable, you can use it without typing the secret into the command:

```sh
claude mcp add --transport http uroboros https://tube.example/api/mcp \
  --header "Authorization: Bearer $UROBOROS_TOKEN"
```

### Cursor

Add the server to your personal `~/.cursor/mcp.json`. Replace `<token>` locally. The file will
contain the secret, so keep it private.

```json
{
  "mcpServers": {
    "uroboros": {
      "url": "https://tube.example/api/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

### VS Code

This `.vscode/mcp.json` prompts for the token rather than storing it in the workspace:

```json
{
  "inputs": [{ "id": "uroboros-token", "type": "promptString", "password": true }],
  "servers": {
    "uroboros": {
      "type": "http",
      "url": "https://tube.example/api/mcp",
      "headers": { "Authorization": "Bearer ${input:uroboros-token}" }
    }
  }
}
```

## The tools

The client acts as **you, with member permissions**, even if you're an administrator. It can't
manage another person's downloads. A read-only token lists only the reading tools, and the server
also checks permissions when a tool runs. [Personal tokens](auth.md#api-tokens) don't expire.

| With read access                         | Tools                                                     |
| ---------------------------------------- | --------------------------------------------------------- |
| Find videos and inspect details          | `search_library`, `get_entry`, `list_channels`            |
| Read indexed captions with timestamps    | `read_transcript` (continue with `fromSeconds`)           |
| Browse playlists in order                | `list_playlists`, `get_playlist`                          |
| Inspect downloads, requests and formats  | `list_downloads`, `get_download_request`, `list_profiles` |
| Review subscriptions and recent activity | `list_subscriptions`, `list_subscription_items`           |

`search_library` accepts a search phrase (`q`) or filters such as channel, playlist, tag, watched
status and media kind. Matches identify where the result came from and, when possible, the time.
Use `in` to narrow the search. [Picture matches](smart-search.md) depend on server settings.

| Requires write access                                            | Tools                                                                                                                 |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Submit links or search YouTube and choose results                | `download_link`, `search_youtube`, `queue_selection`                                                                  |
| Cancel, retry or approve a large download                        | `cancel_download`, `retry_download`, `confirm_download`                                                               |
| Create a playlist or change its contents                         | `create_playlist`, `add_to_playlist`, `remove_from_playlist`                                                          |
| Replace tags, set watched status or protect a video from cleanup | `update_entry`                                                                                                        |
| Preview, create, change, check or remove a subscription          | `preview_subscription`, `create_subscription`, `update_subscription`, `check_subscription_now`, `delete_subscription` |

**Example: save one search result.** Unlike searching your library, `search_youtube` creates a
request. Call `get_download_request` with its ID and `waitSeconds` up to 15. If it's still
`probing`, wait again. When it reaches `choosing`, review the results and pass only the selected
entry IDs to `queue_selection`. Playlist and channel links follow the same selection process.
Check `sizeHold` before approving a large file. To pause a subscription instead of removing it,
use `update_subscription` with `enabled: false`.

## Turning it on

MCP is on by default, but no client has access until someone grants it a token. Administrators can
set `UROBOROS_MCP_ENABLED=false` on every replica and restart them. This disables the endpoint and
creation of MCP tokens, not existing secrets. Turning it back on restores access for tokens that
haven't been revoked.

| Symptom                                   | Check                                                                                               |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 401 or an OAuth prompt                    | Use a client that sends a bearer token. Cookies and OAuth-only connectors don't work.               |
| 403 or missing tools                      | Check the MCP scope and read-only setting. Thumbnail and other REST paths need the `api` scope too. |
| 404 or a disabled MCP checkbox            | Check the server address and `UROBOROS_MCP_ENABLED` on every replica.                               |
| 405 when opening the address in a browser | A browser GET isn't a tool call. Configure a Streamable HTTP client.                                |
| 413 or 503                                | Check the request size (64 KiB by default) or [server readiness](health.md#replicas).               |

## How it is served

`/api/mcp` is a stateless HTTP endpoint outside the REST OpenAPI document. It supports the
2026-07-28 protocol and 2025-era Streamable HTTP clients with JSON replies. No sticky routing,
long-lived GET stream or session DELETE is needed. `subscriptions/listen` closes immediately;
the server doesn't stream tool-list changes.

Tools reuse REST services and their ownership checks. Each result is structured content and the
same JSON as text. Expected errors use `code: message`; unexpected details stay in server logs.
See `packages/contract/src/mcp.ts` for the schemas.

## Left for later

The server offers tools, not resources or prompts. It doesn't support OAuth, change notifications
or permissions limited to a specific tool or playlist. Don't grant a write token if the client
should edit only one playlist.

[All guides](README.md)

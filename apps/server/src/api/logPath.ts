/**
 * A request's path as the log records it: a public link's code (`/s/<code>`, `/api/public/s/<code>`),
 * a save link's token (`/api/public/saves/<token>`) and a WebSub callback's token
 * (`/api/public/websub/<token>`) are the only secrets behind them, so anyone reading the logs could
 * open every link visited, save every file saved, or call a channel's callback.
 */
export const loggedPath = (path: string): string =>
  path
    .replace(/^((?:\/api\/public)?\/s\/)[^/]+/, "$1…")
    .replace(/^(\/api\/public\/(?:saves|websub)\/)[^/]+/, "$1…");

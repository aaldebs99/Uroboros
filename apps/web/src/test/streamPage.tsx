import type { StreamView } from "@uroboros/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render } from "@testing-library/react";

import { createAppRouter } from "../router";
import { fakeApi, type Handler } from "./fakeApi";

/** A stream's page for tests (docs/streams.md), on a fake api with a signed-in person. */

export const ID = "0190a3f2-7c1e-7000-8000-0000000000d1";
export const NEXT = "0190a3f2-7c1e-7000-8000-0000000000d2";

/** The stream's page, opened from `from` when given (so its back link leads there). */
export function setup(
  view: StreamView | null,
  routes: Record<string, Handler> = {},
  from?: string,
) {
  const calls = fakeApi({
    "GET /api/info": () =>
      Response.json({ name: "uroboros", version: "0.0.0", publicBaseUrl: null }),
    "GET /api/me": () =>
      Response.json({
        id: "0190a3f2-7c1e-7000-8000-000000000001",
        displayName: "Alice",
        email: null,
        role: "member",
        method: "local",
        isBootstrap: false,
      }),
    "GET /api/me/push": () =>
      Response.json({ enabled: false, publicKey: null, devices: [], maxDevices: 10 }),
    [`GET /api/streams/${ID}`]: () =>
      view === null
        ? Response.json({ code: "not_found", message: "no such stream" }, { status: 404 })
        : Response.json(view),
    [`DELETE /api/streams/${ID}`]: () => new Response(null, { status: 204 }),
    ...routes,
  });
  const history = createMemoryHistory({ initialEntries: [from ?? `/stream/${ID}`] });
  const router = createAppRouter(history);
  if (from !== undefined) history.push(`/stream/${ID}`);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { calls, router };
}

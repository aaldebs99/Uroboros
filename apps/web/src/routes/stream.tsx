import { getRouteApi } from "@tanstack/react-router";

import { StreamPage } from "@/stream/StreamPage";

const streamRoute = getRouteApi("/stream/$viewId");

/** `/stream/$viewId`: one person's stream (docs/streams.md). */
export function StreamRoute() {
  const viewId = streamRoute.useParams({ select: (p: { viewId: string }) => p.viewId });
  return <StreamPage key={viewId} viewId={viewId} />;
}

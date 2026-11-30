import { getRouteApi } from "@tanstack/react-router";

import { WatchChannel } from "@/streamChannels/WatchChannel";

const watchRoute = getRouteApi("/streams/$channelId/watch");

/** `/streams/<id>/watch`: starts watching a saved stream channel (docs/streams.md#channels). */
export function WatchChannelRoute() {
  const id = watchRoute.useParams({ select: (p: { channelId: string }) => p.channelId });
  return <WatchChannel key={id} channelId={id} />;
}

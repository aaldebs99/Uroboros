/** YouTube's Atom for tests (docs/automation.md#watching-for-new-videos): a feed of entries. */

/** Blender's channel id. */
export const CHANNEL = "UCSMOQeBJ2RAnuFungnQOxLg";

/** One `<entry>` as YouTube writes it. */
export function atomEntry(videoId: string, published: string, channelId = CHANNEL): string {
  return `
 <entry>
  <id>yt:video:${videoId}</id>
  <yt:videoId>${videoId}</yt:videoId>
  <yt:channelId>${channelId}</yt:channelId>
  <title>Video ${videoId}</title>
  <link rel="alternate" href="https://www.youtube.com/watch?v=${videoId}"/>
  <author><name>Blender</name><uri>https://www.youtube.com/channel/${channelId}</uri></author>
  <published>${published}</published>
  <updated>${published}</updated>
 </entry>`;
}

/** A feed of `entries`. */
export function atom(...entries: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
 <title>Blender</title>
 <published>2008-05-29T10:18:59+00:00</published>${entries.join("")}
</feed>`;
}

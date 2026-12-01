import { RadioChoice } from "@/components/ui/radio";

import type { FormValues, SetValue } from "./formValues";
import type { WatchOffer } from "./watchOffer";

const BACKSTOP = "The schedule above still runs a full check, to catch anything these miss.";

/**
 * How a YouTube subscription watches for new videos between its checks
 * (docs/automation.md#watching-for-new-videos): Push from YouTube or its feed, where both are on
 * offer; otherwise a line saying the feed watches. Nothing for another site's, or a Manual
 * schedule, which runs nothing on its own.
 */
export function Watch({ v, set, offer }: { v: FormValues; set: SetValue; offer: WatchOffer }) {
  if (offer === "none" || v.scheduleMode === "manual") return null;
  if (offer === "feed") {
    return (
      <p className="text-xs text-muted-foreground">
        Between checks, YouTube's feed is looked at every 15 minutes for new videos.
      </p>
    );
  }
  return (
    <fieldset className="grid gap-1">
      <legend className="mb-1 text-sm font-medium">Watch for new videos</legend>
      <RadioChoice
        name="watch"
        label="Push from YouTube"
        help="YouTube tells Uroboros the moment a video is up."
        checked={v.watch === "push"}
        onPick={() => {
          set("watch", "push");
        }}
      />
      <RadioChoice
        name="watch"
        label="Check YouTube's feed"
        help="Looks at the channel's public feed every 15 minutes."
        checked={v.watch === "feed"}
        onPick={() => {
          set("watch", "feed");
        }}
      />
      <p className="text-xs text-muted-foreground">{BACKSTOP}</p>
    </fieldset>
  );
}

import {
  type NotificationPrefs,
  type NoticeTopic,
  PUSH_TOPICS,
  type PushTopic,
} from "@uroboros/contract";

import { errorText } from "@/api/client";
import {
  type NotificationChange,
  useChangeNotification,
  useNotificationPrefs,
} from "@/api/notificationPrefs";
import { Checkbox } from "@/components/ui/checkbox";
import { SettingsGroup, SettingsRow } from "@/components/ui/settings-row";
import { notify } from "@/components/ui/sonner";

/** Each kind's row: its name, and when it comes. */
const ROWS: Record<NoticeTopic, { label: string; description: string }> = {
  finished: { label: "Finished downloads", description: "A link you added is ready" },
  failed: {
    label: "Failed downloads",
    description: "Some or all of a link you added couldn't be downloaded",
  },
  copies: { label: "Copies and clips", description: "A copy you asked for is ready to save" },
  large_downloads: {
    label: "Large downloads",
    description: "A download over the size limit needs your OK",
  },
  recordings: {
    label: "Live recordings",
    description: "A recording stopped early, or a broadcast wasn't downloaded",
  },
  rate_limits: {
    label: "Rate limits",
    description: "A site is limiting requests, so something waits",
  },
  new_videos: { label: "New videos", description: "A subscription found something new" },
  subscription_checks: {
    label: "Failing checks",
    description: "A subscription failed three checks in a row",
  },
  live: { label: "Going live", description: "A channel you saved is live" },
  stream_checks: {
    label: "Failing checks",
    description: "A channel you saved failed three live checks in a row",
  },
  shares: {
    label: "Shared with you",
    description: "Someone shared a video, clip or playlist with you",
  },
  groups: { label: "Groups", description: "Someone added you to a group" },
};

const GROUPS: { title: string; topics: NoticeTopic[] }[] = [
  {
    title: "Downloads",
    topics: ["finished", "failed", "copies", "large_downloads", "recordings", "rate_limits"],
  },
  { title: "Subscriptions", topics: ["new_videos", "subscription_checks"] },
  { title: "Stream channels", topics: ["live", "stream_checks"] },
  { title: "People", topics: ["shares", "groups"] },
];

const canPush = (topic: NoticeTopic): topic is PushTopic =>
  (PUSH_TOPICS as readonly NoticeTopic[]).includes(topic);

/** One tick with its word beside it, named in full for screen readers. */
function Tick({
  word,
  name,
  checked,
  disabled,
  onChange,
}: {
  word: "Bell" | "Push";
  name: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 w-16 items-center gap-2 text-sm md:min-h-8">
      <Checkbox
        aria-label={`${name}, ${word}`}
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.target.checked);
        }}
      />
      {word}
    </label>
  );
}

/** A kind's ticks. One that can't be pushed keeps Push's place empty, so the Bells line up. */
function Ticks({
  topic,
  name,
  prefs,
  onChange,
}: {
  topic: NoticeTopic;
  name: string;
  prefs: NotificationPrefs | undefined;
  onChange: (change: NotificationChange) => void;
}) {
  const disabled = prefs === undefined;
  return (
    <div className="flex items-center gap-3">
      <Tick
        word="Bell"
        name={name}
        checked={prefs?.bell[topic] ?? false}
        disabled={disabled}
        onChange={(on) => {
          onChange({ where: "bell", topic, on });
        }}
      />
      {canPush(topic) ? (
        <Tick
          word="Push"
          name={name}
          checked={prefs?.push[topic] ?? false}
          disabled={disabled}
          onChange={(on) => {
            onChange({ where: "push", topic, on });
          }}
        />
      ) : (
        <span className="w-16" aria-hidden />
      )}
    </div>
  );
}

/**
 * Which kinds of notification the person gets (docs/push.md#choosing), each listed under the bell
 * (Bell) and sent to their devices (Push) apart; each tick saves at once.
 */
export function NotificationKinds() {
  const prefs = useNotificationPrefs();
  const save = useChangeNotification((error) => {
    notify.error(`Could not save: ${errorText(error)}`);
  });
  if (prefs.isError) return <p className="text-sm text-destructive">{errorText(prefs.error)}</p>;
  return (
    <SettingsGroup
      title="What you hear about"
      description="Bell lists it under the bell; Push sends it to your devices. A subscription or stream channel can also turn off its own pushes."
    >
      <div className="grid gap-8">
        {GROUPS.map((g) => (
          <section key={g.title} aria-label={g.title}>
            <h3 className="mb-2 text-sm font-bold">{g.title}</h3>
            {g.topics.map((topic) => (
              <SettingsRow
                key={topic}
                label={ROWS[topic].label}
                description={ROWS[topic].description}
              >
                <Ticks
                  topic={topic}
                  name={`${g.title}: ${ROWS[topic].label}`}
                  prefs={prefs.data}
                  onChange={(c) => {
                    save.mutate(c);
                  }}
                />
              </SettingsRow>
            ))}
          </section>
        ))}
      </div>
    </SettingsGroup>
  );
}

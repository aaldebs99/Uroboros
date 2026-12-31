import {
  NOTICE_TOPICS,
  type NotificationPrefs,
  type NoticeTopic,
  PUSH_TOPICS,
  type PushTopic,
  TOAST_TOPICS,
  type ToastTopic,
} from "@uroboros/contract";

import { errorText } from "@/api/client";
import {
  type NotificationChange,
  useChangeNotification,
  useNotificationPrefs,
} from "@/api/notificationPrefs";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SettingsGroup, SettingsRow } from "@/components/ui/settings-row";
import { notify } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";

/** What a row is about: a kind of notice, or a question that is a toast alone. */
type Topic = NoticeTopic | ToastTopic;

/** Each kind's row: its name, and when it comes. */
const ROWS: Record<Topic, { label: string; description: string }> = {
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
  cookies: {
    label: "Using your cookies",
    description: "A download failed or waits, and you saved cookies for its site",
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

const GROUPS: { title: string; topics: Topic[] }[] = [
  {
    title: "Downloads",
    topics: [
      "finished",
      "failed",
      "copies",
      "large_downloads",
      "recordings",
      "rate_limits",
      "cookies",
    ],
  },
  { title: "Subscriptions", topics: ["new_videos", "subscription_checks"] },
  { title: "Stream channels", topics: ["live", "stream_checks"] },
  { title: "People", topics: ["shares", "groups"] },
];

const canList = (topic: Topic): topic is NoticeTopic =>
  (NOTICE_TOPICS as readonly Topic[]).includes(topic);

const canPush = (topic: Topic): topic is PushTopic =>
  (PUSH_TOPICS as readonly Topic[]).includes(topic);

const canAsk = (topic: Topic): topic is ToastTopic =>
  (TOAST_TOPICS as readonly Topic[]).includes(topic);

/** Keeps a tick's place where a kind has none, so the columns line up. */
const NoTick = () => <span className="w-16" aria-hidden />;

/** One tick with its word beside it, named in full for screen readers. */
function Tick({
  word,
  name,
  checked,
  disabled,
  className,
  onChange,
}: {
  word: "Bell" | "Push" | "Toast";
  name: string;
  checked: boolean;
  disabled: boolean;
  className?: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className={cn("flex min-h-11 w-16 items-center gap-2 text-sm md:min-h-8", className)}>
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

/**
 * A kind's ticks. One that can't be listed or pushed keeps that place empty, and Toast, which few
 * have, goes on the open side, so the Bells and the Pushes line up.
 */
function Ticks({
  topic,
  name,
  prefs,
  onChange,
}: {
  topic: Topic;
  name: string;
  prefs: NotificationPrefs | undefined;
  onChange: (change: NotificationChange) => void;
}) {
  const disabled = prefs === undefined;
  return (
    <div className="flex items-center gap-3">
      {canList(topic) ? (
        <Tick
          word="Bell"
          name={name}
          checked={prefs?.bell[topic] ?? false}
          disabled={disabled}
          onChange={(on) => {
            onChange({ where: "bell", topic, on });
          }}
        />
      ) : (
        <NoTick />
      )}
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
        <NoTick />
      )}
      {canAsk(topic) ? (
        <Tick
          word="Toast"
          name={name}
          checked={prefs?.toast[topic] ?? false}
          disabled={disabled}
          className="md:order-first"
          onChange={(on) => {
            onChange({ where: "toast", topic, on });
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * Which kinds of notification the person gets (docs/push.md#choosing), each listed under the bell
 * (Bell) and sent to their devices (Push) apart, and what asks them something also kept on screen
 * until they answer (Toast); each tick saves at once.
 */
export function NotificationKinds() {
  const prefs = useNotificationPrefs();
  const save = useChangeNotification((error) => {
    notify.error(`Could not save: ${errorText(error)}`);
  });
  if (prefs.isError && prefs.data === undefined) {
    return (
      <div className="flex items-center gap-3 text-sm">
        <p className="text-destructive">{errorText(prefs.error)}</p>
        <Button variant="secondary" size="compact" onClick={() => void prefs.refetch()}>
          Retry
        </Button>
      </div>
    );
  }
  return (
    <SettingsGroup
      title="What you hear about"
      description="Bell lists it under the bell, Push sends it to your devices, and Toast keeps it on screen in the app until you answer. A subscription or stream channel can also turn off its own pushes."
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

import type { TaskEvent, TaskKind, TaskOutcome } from "@uroboros/contract";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { errorText } from "@/api/client";
import { type TaskEventsFilter, useTaskEvents } from "@/api/health";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/field";
import { useNow } from "@/lib/useNow";

import { At } from "./At";
import {
  FILTERED_TASKS,
  TASK_NAME,
  TASK_OUTCOME,
  cell,
  clock,
  elapsed,
  head,
  row,
  runTime,
} from "./format";

/** Whose subscription or channel it was, linked when it is the viewer's own subscription. */
function Whose({ event: e }: { event: TaskEvent }) {
  if (e.person === null && e.subject === null) {
    return <span className="text-muted-foreground">The server</span>;
  }
  const subject =
    e.subject === null ? null : e.subscriptionId === null ? (
      <span className="break-words">{e.subject}</span>
    ) : (
      <Link
        to="/subscriptions/$subscriptionId"
        params={{ subscriptionId: e.subscriptionId }}
        className="break-words text-primary hover:underline"
      >
        {e.subject}
      </Link>
    );
  return (
    <span className="grid">
      {e.person === null ? null : <span className="font-medium">{e.person.name}</span>}
      {subject === null ? null : <span className="text-xs text-muted-foreground">{subject}</span>}
    </span>
  );
}

/** The video a run was about: in the viewer's library when they hold it, else its title. */
function Video({ event: e }: { event: TaskEvent }) {
  if (e.video === null) return null;
  const title = e.video.title ?? "The video";
  if (e.video.entryId === null) return <span className="break-words">{title}</span>;
  return (
    <Link
      to="/library/$entryId"
      params={{ entryId: e.video.entryId }}
      className="break-words text-primary hover:underline"
    >
      {title}
    </Link>
  );
}

function EventRow({ event: e, now }: { event: TaskEvent; now: number }) {
  const outcome = TASK_OUTCOME[e.outcome];
  return (
    <tr className={row}>
      <td className={`${cell} whitespace-nowrap`}>
        <At iso={e.at} className="font-medium tabular-nums">
          {elapsed(now - new Date(e.at).getTime())}
        </At>
        <span className="block text-xs text-muted-foreground">{clock(e.at)}</span>
      </td>
      <td className={cell}>
        <span className="text-muted-foreground md:sr-only">Task: </span>
        {TASK_NAME[e.task]}
      </td>
      <td className={cell}>
        <Badge tone={outcome.tone}>{outcome.label}</Badge>
      </td>
      <td className={`${cell} md:min-w-64`}>
        <p className="break-words">{e.summary}</p>
        {e.video === null ? null : (
          <p className="text-xs">
            <Video event={e} />
          </p>
        )}
        {e.detail === null ? null : (
          <p className="mt-1 font-mono text-xs break-words text-muted-foreground">{e.detail}</p>
        )}
      </td>
      <td className={`${cell} md:min-w-40`}>
        <span className="text-muted-foreground md:sr-only">For: </span>
        <Whose event={e} />
      </td>
      <td className={`${cell} whitespace-nowrap tabular-nums`}>
        <span className="text-muted-foreground md:sr-only">Took: </span>
        {e.durationMs === null ? "—" : runTime(e.durationMs)}
      </td>
    </tr>
  );
}

/** The two selects above the table: which task's runs, and which outcomes. */
function Filters({
  filter,
  onChange,
}: {
  filter: TaskEventsFilter;
  onChange: (next: TaskEventsFilter) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,16rem)_minmax(0,12rem)]">
      <SelectField
        label="Task"
        value={filter.task ?? ""}
        onChange={(e) => {
          onChange({
            ...filter,
            task: e.target.value === "" ? null : (e.target.value as TaskKind),
          });
        }}
      >
        <option value="">Every task</option>
        {FILTERED_TASKS.map((task) => (
          <option key={task} value={task}>
            {TASK_NAME[task]}
          </option>
        ))}
      </SelectField>
      <SelectField
        label="Outcome"
        value={filter.outcome ?? ""}
        onChange={(e) => {
          const value = e.target.value;
          onChange({ ...filter, outcome: value === "" ? null : (value as TaskOutcome) });
        }}
      >
        <option value="">Every outcome</option>
        {(["did_something", "nothing", "failed"] as const).map((o) => (
          <option key={o} value={o}>
            {TASK_OUTCOME[o].label}
          </option>
        ))}
      </SelectField>
    </div>
  );
}

/**
 * Events (docs/health.md "Events"): every run of the server's automated tasks in the past week,
 * newest first, filtered by task and outcome, an older page at a time.
 */
export function TaskEvents() {
  const [filter, setFilter] = useState<TaskEventsFilter>({ task: null, outcome: null });
  const pages = useTaskEvents(filter);
  const now = useNow(1000);
  const events = pages.data?.pages.flatMap((p) => p.events) ?? [];
  return (
    <section aria-labelledby="health-events" className="grid gap-3">
      <h2 id="health-events" className="text-base font-bold">
        Events
      </h2>
      <Filters filter={filter} onChange={setFilter} />
      {/* A refresh or an older page that fails keeps what was read: say so. */}
      {pages.data !== undefined && pages.isError ? (
        <p role="status" className="text-sm text-destructive">
          Couldn&apos;t refresh: {errorText(pages.error)}
        </p>
      ) : null}
      {pages.data === undefined ? (
        pages.isError ? (
          <p className="text-sm text-destructive">{errorText(pages.error)}</p>
        ) : (
          <p className="text-sm text-muted-foreground">Loading…</p>
        )
      ) : events.length === 0 ? (
        <p className="text-sm text-muted-foreground">No runs like that in the past week.</p>
      ) : (
        <div className="overflow-x-auto">
          <table aria-labelledby="health-events" className="w-full text-left text-sm">
            <thead className="max-md:sr-only">
              <tr>
                <th className={head}>When</th>
                <th className={head}>Task</th>
                <th className={head}>Outcome</th>
                <th className={head}>What it did</th>
                <th className={head}>For</th>
                <th className={head}>Took</th>
              </tr>
            </thead>
            <tbody className="max-md:grid">
              {events.map((e) => (
                <EventRow key={e.id} event={e} now={now} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages.hasNextPage ? (
        <Button
          variant="quiet"
          className="justify-self-center"
          disabled={pages.isFetchingNextPage}
          onClick={() => void pages.fetchNextPage()}
        >
          Show older
        </Button>
      ) : null}
    </section>
  );
}

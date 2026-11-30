import type { StreamChannel } from "@uroboros/contract";
import { Link } from "@tanstack/react-router";
import { EllipsisVertical, Pencil, Play, RefreshCw, Trash2 } from "lucide-react";

import { Avatar } from "@/components/Avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ResponsiveMenu, type MenuAction } from "@/components/ui/responsive-menu";

import { checksLine, liveBadge } from "./format";

/** What a row's menu does; the page owns the requests, the edit dialog and the confirmation. */
export interface ChannelActions {
  watch: (ch: StreamChannel) => void;
  check: (ch: StreamChannel) => void;
  edit: (ch: StreamChannel) => void;
  remove: (ch: StreamChannel) => void;
}

/** Watching a channel: its watch route starts the stream and opens its page. */
const watchLink = (ch: StreamChannel) =>
  ({ to: "/streams/$channelId/watch", params: { channelId: ch.id } }) as const;

function menuFor(ch: StreamChannel, actions: ChannelActions): MenuAction[] {
  return [
    {
      label: "Watch",
      icon: Play,
      onSelect: () => {
        actions.watch(ch);
      },
    },
    {
      label: "Check now",
      icon: RefreshCw,
      onSelect: () => {
        actions.check(ch);
      },
    },
    {
      label: "Edit",
      icon: Pencil,
      onSelect: () => {
        actions.edit(ch);
      },
    },
    {
      label: "Remove",
      icon: Trash2,
      destructive: true,
      separated: true,
      onSelect: () => {
        actions.remove(ch);
      },
    },
  ];
}

/**
 * One saved channel: its name (which watches it), whether it is live and with what, how often it
 * is checked and when it last was, a check that keeps failing, and a ⋮ menu.
 */
export function StreamChannelRow({
  channel: ch,
  actions,
}: {
  channel: StreamChannel;
  actions: ChannelActions;
}) {
  const badge = liveBadge(ch.live);
  const title = ch.live.state === "offline" ? null : ch.live.title;
  return (
    <li className="flex items-center gap-3 rounded-[0.75rem] p-3 hover:bg-raised">
      <Avatar name={ch.name} className="size-12 shrink-0 text-base" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            {...watchLink(ch)}
            className="truncate text-base font-medium hover:underline focus-visible:rounded-[0.25rem] focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:outline-none"
          >
            {ch.name}
          </Link>
          {badge === null ? null : <Badge tone={badge.tone}>{badge.label}</Badge>}
          {ch.failures > 0 ? <Badge tone="destructive">Checks failing</Badge> : null}
        </div>
        {title === null ? null : <p className="truncate text-sm">{title}</p>}
        <p className="truncate text-xs text-muted-foreground">{checksLine(ch)}</p>
        {ch.failures > 0 && ch.error !== null ? (
          <p className="truncate text-xs text-destructive">{ch.error}</p>
        ) : null}
      </div>
      <ResponsiveMenu
        title={ch.name}
        actions={menuFor(ch, actions)}
        trigger={
          <Button variant="ghost" size="icon" aria-label={`Actions for ${ch.name}`}>
            <EllipsisVertical className="size-5" aria-hidden />
          </Button>
        }
      />
    </li>
  );
}

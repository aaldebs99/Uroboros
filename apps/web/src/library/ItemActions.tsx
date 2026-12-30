import type { ClipRange, LibraryItem } from "@uroboros/contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { BookmarkPlus, Film, LibraryBig, ListPlus, Scissors, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";

import { errorText } from "@/api/client";
import { useRemoveEntry } from "@/api/library";
import { saveClip, savedClipsKey } from "@/api/savedClips";
import { addToLibrary } from "@/api/sharing";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { notify } from "@/components/ui/sonner";
import { Tooltip } from "@/components/ui/tooltip";
import { formatDuration } from "@/downloads/format";

import { ShareButton } from "../sharing/ShareDialog";
import { AddToPlaylist } from "./AddToPlaylist";
import { EditDetailsDialog } from "./EditDetailsDialog";
import { ItemMenu } from "./ItemMenu";
import { removeDescription } from "./removeText";
import { SaveFile } from "./SaveFile";
import { useVersionDeletion } from "./versionDeletion";

function ChannelLine({ item }: { item: LibraryItem }) {
  // A real basis (not flex-1's zero): when the row is short the actions wrap below, rather than
  // squeezing the name to nothing.
  return (
    <div className="flex min-w-0 grow basis-56 items-center gap-3">
      <Avatar name={item.channel} />
      <div className="min-w-0">
        {item.channelKey === null ? (
          <p className="truncate font-medium">{item.channel ?? "Unknown channel"}</p>
        ) : (
          <Link
            to="/library/channels/$channelKey"
            params={{ channelKey: item.channelKey }}
            className="truncate font-medium hover:underline"
          >
            {item.channel}
          </Link>
        )}
        <p className="text-xs text-muted-foreground">
          {[
            item.uploadDate,
            item.duration === null ? null : formatDuration(item.duration),
            item.profileName,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
    </div>
  );
}

/**
 * One of the watch page's actions (and a stream page's): an icon button named by its tooltip and
 * its label; disabled with a `why`, the tooltip says that instead.
 */
export function IconAction({
  label,
  icon: Icon,
  disabled = false,
  why,
  pressed,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  disabled?: boolean;
  /** Why it is disabled: its tooltip and its description while it is. */
  why?: string | undefined;
  /** A toggle's state (aria-pressed), in the accent while on. */
  pressed?: boolean;
  onClick: () => void;
}) {
  const whyId = useId();
  const explained = disabled && why !== undefined;
  const button = (
    <Button
      variant="icon"
      size="icon"
      aria-label={label}
      aria-pressed={pressed}
      aria-describedby={explained ? whyId : undefined}
      className={pressed === true ? "bg-accent text-primary" : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon aria-hidden />
    </Button>
  );
  if (!explained) return <Tooltip label={label}>{button}</Tooltip>;
  // A disabled button takes neither the pointer nor focus: the tooltip saying why hangs on a
  // wrapper that does.
  return (
    <Tooltip label={why}>
      <span
        tabIndex={0}
        className="inline-flex rounded-[0.625rem] focus-visible:outline-none focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45"
      >
        {button}
        <span id={whyId} className="sr-only">
          {why}
        </span>
      </span>
    </Tooltip>
  );
}

/**
 * Remove, from the ⋮ menu: asks first (what goes with it, `removeDescription`), then removes the
 * entry and goes back to the Library. `dialog` must be rendered once.
 */
function useRemoval(item: LibraryItem) {
  const confirm = useConfirm();
  const remove = useRemoveEntry();
  const navigate = useNavigate();
  const ask = () => {
    confirm.ask({
      title: `Remove "${item.title}"?`,
      description: removeDescription(item.origin),
      confirmLabel: "Remove",
      destructive: true,
      onConfirm: () => {
        remove.mutate(item.id, {
          onSuccess: () => void navigate({ to: "/" }),
          onError: (err) => {
            notify.error(errorText(err));
          },
        });
      },
    });
  };
  return { ask, dialog: confirm.dialog };
}

/** Add to my library, for a video someone shared: the person's own entry on the same file. */
function AddToMine({ item }: { item: LibraryItem }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      disabled={busy}
      onClick={() => {
        setBusy(true);
        addToLibrary(item.id)
          .then(async (mine) => {
            notify.success("Added to your library.");
            await client.invalidateQueries({ queryKey: ["api", "library"] });
            await navigate({ to: "/library/$entryId", params: { entryId: mine.id } });
          })
          .catch((err: unknown) => {
            notify.error(errorText(err));
          })
          .finally(() => {
            setBusy(false);
          });
      }}
    >
      <LibraryBig aria-hidden /> Add to my library
    </Button>
  );
}

interface ActionsProps {
  item: LibraryItem;
  /** Mark as unwatched (the ⋮ menu): the page's player goes back to the start, paused. */
  onStartOver?: (() => void) | undefined;
  /** The clip picked in the player (docs/sharing.md#clips): Save and Share offer just it. */
  clip?: ClipRange | null;
  /** The Clip button's press, picking a clip or dropping it; no button without it (clips off). */
  onClip?: (() => void) | undefined;
  /** Whether a clip can be picked yet (the video's length is known). */
  canClip?: boolean;
  /**
   * A saved clip played on its own (docs/sharing.md#clips): Show full video stands in for Clip,
   * and Save and Share offer the clip.
   */
  viewing?: { range: ClipRange; onFullVideo: () => void } | undefined;
}

/**
 * The watch page's icon buttons, 0.5rem apart; the row wraps rather than widen a 375 pixel phone's
 * page.
 */
const actionRow = "flex flex-wrap items-center gap-2";

/** Clip (docs/sharing.md#clips): picks a range on the timeline, or drops the one picked. */
function ClipAction({ clip = null, onClip, canClip = false }: ActionsProps) {
  if (onClip === undefined) return null;
  return (
    <IconAction
      label="Clip"
      icon={Scissors}
      pressed={clip !== null}
      disabled={!canClip}
      onClick={onClip}
    />
  );
}

/** Show full video: a saved clip played on its own goes on to the whole video. */
function FullVideoAction({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="icon" size="icon" className="w-auto gap-2 px-4" onClick={onClick}>
      <Film aria-hidden /> Show full video
    </Button>
  );
}

/**
 * Clip and Save clip; or, for a saved clip played on its own, Show full video in their place. The
 * clip that Save and Share then offer: the one picked, or the saved clip playing.
 */
function ClipActions(props: ActionsProps & { canSave: boolean }) {
  const { item, clip = null, viewing, canSave } = props;
  if (viewing !== undefined) return <FullVideoAction onClick={viewing.onFullVideo} />;
  return (
    <>
      <ClipAction {...props} />
      {canSave ? <SaveClipAction item={item} clip={clip} /> : null}
    </>
  );
}

/**
 * Save clip (docs/sharing.md#clips): while a clip is picked, keeps it in Library › Clips. Saving the
 * same range again says it is there already.
 */
function SaveClipAction({ item, clip }: { item: LibraryItem; clip: ClipRange | null }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const save = useMutation({
    mutationFn: (range: ClipRange) => saveClip(item.id, range),
    onSettled: () => client.invalidateQueries({ queryKey: savedClipsKey }),
  });
  if (clip === null) return null;
  return (
    <IconAction
      label="Save clip"
      icon={BookmarkPlus}
      disabled={save.isPending}
      onClick={() => {
        save.mutate(clip, {
          onSuccess: ({ created }) => {
            notify.success(created ? "Saved to Clips." : "Already in Clips.", {
              action: {
                label: "View",
                onClick: () => {
                  void navigate({ to: "/library/clips" });
                },
              },
            });
          },
          onError: (err) => {
            notify.error(`Could not save the clip: ${errorText(err)}`);
          },
        });
      }}
    />
  );
}

/**
 * The person's own actions on their entry, icon buttons each named in its tooltip: Clip (and, with
 * one picked, Save clip), Save, Save to playlist, Share, and the ⋮ menu (`ItemMenu`), which holds
 * Edit details (for everyone on their upload, docs/uploads.md; for them alone on any other video,
 * docs/library.md#your-own-details) and Remove.
 */
function OwnActions(props: ActionsProps) {
  const { item, onStartOver } = props;
  const clip = props.viewing?.range ?? props.clip ?? null;
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const removal = useRemoval(item);
  const versionDeletion = useVersionDeletion(item);
  const edit =
    item.editable || item.personalEditable
      ? () => {
          setEditing(true);
        }
      : undefined;
  return (
    <>
      <div className={actionRow}>
        <ClipActions {...props} canSave />
        <SaveFile item={item} clip={clip} />
        <IconAction
          label="Save to playlist"
          icon={ListPlus}
          onClick={() => {
            setSaving(true);
          }}
        />
        <ShareButton kind="entry" id={item.id} title={item.title} clip={clip} iconOnly />
        <ItemMenu
          item={item}
          onStartOver={onStartOver}
          onEdit={edit}
          onDeleteVersion={versionDeletion.ask}
          onRemove={removal.ask}
        />
      </div>
      {saving ? (
        <AddToPlaylist
          entryIds={[item.id]}
          holding={[item.playlists.map((p) => p.id)]}
          title={item.title}
          open
          onOpenChange={setSaving}
        />
      ) : null}
      {editing ? <EditDetailsDialog item={item} open onOpenChange={setEditing} /> : null}
      {removal.dialog}
      {versionDeletion.dialog}
    </>
  );
}

/**
 * The row under a watch page's title: the channel and the actions, the ⋮ menu last. On the
 * person's own entry those are theirs (docs/library.md); on one shared with them (docs/sharing.md),
 * who shared it, Save and Add to my library.
 */
export function ItemActions(props: ActionsProps) {
  const { item, onStartOver } = props;
  const clip = props.viewing?.range ?? props.clip ?? null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <ChannelLine item={item} />
      {item.sharedBy === null ? (
        <OwnActions {...props} />
      ) : (
        <>
          <span className="text-sm text-muted-foreground">Shared by {item.sharedBy}</span>
          <div className={actionRow}>
            <ClipActions {...props} canSave={false} />
            <SaveFile item={item} clip={clip} />
            <AddToMine item={item} />
            <ItemMenu item={item} onStartOver={onStartOver} />
          </div>
        </>
      )}
    </div>
  );
}

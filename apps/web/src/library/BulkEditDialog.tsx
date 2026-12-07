import { UPLOAD_CREATOR_CHARS, type LibraryPageEntry } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { LoaderCircle, X } from "lucide-react";
import { useState, type SyntheticEvent } from "react";

import { ApiError, errorText } from "@/api/client";
import { bulkEditEntries } from "@/api/library";
import { BulkMark, BulkSetting, mixedText } from "@/components/ui/bulk-mark";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ComboboxField } from "@/components/ui/combobox-field";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { notify } from "@/components/ui/sonner";
import { useBulkForm, type BulkForm } from "@/lib/useBulkForm";

import {
  changedLabels,
  channelProblem,
  entrySettings,
  normalTag,
  tagKey,
  tagOverflow,
  toEntryPatch,
  type BulkEntry,
  type EntrySetting,
  type EntryValues,
} from "./bulkEntrySettings";
import { useChannelNames } from "./OwnDetailsForm";
import { videos } from "./useEntryBulkActions";

type Form = BulkForm<EntryValues, EntrySetting, BulkEntry>;

/** "Alpha, Beta and 2 more". */
function names(entries: readonly BulkEntry[]): string {
  const shown = entries.slice(0, 2).map((e) => e.title);
  const rest = entries.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${String(rest)} more` : shown.join(", ");
}

/** Why a save was refused, in words for the person. */
function refusal(err: unknown): string {
  if (err instanceof ApiError && err.status === 413) {
    return "That's too much to save at once. Select fewer videos.";
  }
  return errorText(err);
}

/** One tag any of them has: ticked when all have it, dashed ("Mixed") when some do. */
function TagRow({ form, tag }: { form: Form; tag: string }) {
  const key = tagKey(tag);
  const mixed = form.mixed(key);
  return (
    <li data-bulk-setting className="flex min-h-11 flex-wrap items-center gap-x-3 md:min-h-8">
      <label className="flex cursor-pointer items-center gap-3 text-sm">
        <Checkbox
          checked={!mixed && form.values[key]}
          indeterminate={mixed}
          onChange={(e) => {
            form.set(key, e.target.checked);
          }}
        />
        {tag}
      </label>
      <BulkMark marks={form} unit={key} label={`Tag ${tag}`} />
    </li>
  );
}

/** A field that adds a tag to all of them: one they have already is ticked instead. */
function AddTags({ form, tags, one }: { form: Form; tags: readonly string[]; one: boolean }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const tag = normalTag(draft);
    setDraft("");
    if (tag === null) return;
    if (tags.includes(tag)) form.set(tagKey(tag), true);
    else if (!form.values.addTags.includes(tag)) form.set("addTags", [...form.values.addTags, tag]);
  };
  return (
    <div data-bulk-setting className="grid gap-2">
      <div className="flex items-start gap-2">
        <Field
          className="flex-1"
          label="Add a tag"
          value={draft}
          maxLength={32}
          help={one ? undefined : "Every one of them gets it."}
          onChange={(e) => {
            setDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            // Enter adds the tag, never submits the form.
            if (e.key !== "Enter") return;
            e.preventDefault();
            add();
          }}
        />
        <Button type="button" variant="secondary" className="h-14" onClick={add}>
          Add
        </Button>
      </div>
      {form.values.addTags.length === 0 ? null : (
        <ul className="flex flex-wrap gap-2" aria-label="Tags to add">
          {form.values.addTags.map((t) => (
            <li
              key={t}
              className="inline-flex h-8 items-center gap-1 rounded-full bg-raised pr-1 pl-3 text-[0.8125rem] font-medium"
            >
              {t}
              <button
                type="button"
                aria-label={`Don't add ${t}`}
                className="grid size-6 place-items-center rounded-full hover:bg-accent focus-visible:ring-[0.1875rem] focus-visible:ring-ring/45 focus-visible:outline-none"
                onClick={() => {
                  form.set(
                    "addTags",
                    form.values.addTags.filter((x) => x !== t),
                  );
                }}
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <BulkMark marks={form} unit="addTags" label="Tags to add" />
    </div>
  );
}

/**
 * The form over the picked videos as they were when it opened: "Mixed" where they differ, "Will
 * change" where changed, and Save sends each its own patch with only those changes, all or nothing.
 */
function BulkEditForm({
  entries,
  onSaved,
}: {
  entries: readonly LibraryPageEntry[];
  onSaved: () => void;
}) {
  const [snapshot] = useState(entries);
  const [{ spec, tags }] = useState(() => entrySettings(snapshot));
  const form = useBulkForm<EntryValues, EntrySetting, BulkEntry>(snapshot, spec, (e) => e.id);
  const channels = useChannelNames();
  const client = useQueryClient();
  const [channelError, setChannelError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Those still here: one removed meanwhile (a save naming it is 404, and the list is fetched
  // again) leaves the form, while the changes stay for the rest.
  const present = new Set(entries.map((e) => e.id));
  const live = snapshot.filter((e) => present.has(e.id));
  const overflow = tagOverflow(live, form.overlay);
  const keepMixed = form.mixed("kept");
  const one = live.length === 1;

  // A video's channel shows on its pages, in lists, shares and copies.
  const refresh = () =>
    Promise.all(
      ["library", "shares", "shared", "exports", "groups"].map((k) =>
        client.invalidateQueries({ queryKey: ["api", k] }),
      ),
    );

  const save = async () => {
    const edits = form.patches(toEntryPatch).filter((e) => present.has(e.id));
    if (edits.length === 0) {
      notify.success("Nothing to change.");
      onSaved();
      return;
    }
    try {
      await bulkEditEntries(edits);
      await refresh();
      notify.success(`Saved ${videos(edits.length)}.`);
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) await refresh();
      notify.error(refusal(err));
    }
  };

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = form.dirty("channel") ? channelProblem(form.values.channel, one) : null;
    setChannelError(problem);
    if (problem !== null) return;
    setBusy(true);
    void save().finally(() => {
      setBusy(false);
    });
  };

  return (
    <form onSubmit={submit} className="grid min-w-0 grid-cols-1 gap-4" noValidate>
      <BulkSetting marks={form} unit="channel" label="Channel" showsMixed>
        <ComboboxField
          label="Channel"
          free
          options={channels}
          {...mixedText(form, "channel", form.values.channel)}
          maxLength={UPLOAD_CREATOR_CHARS}
          help={`Moves ${one ? "it" : "them"} to your channel of that name, or a new one.`}
          error={channelError}
          onChange={(value) => {
            form.set("channel", value);
            setChannelError(null);
          }}
        />
      </BulkSetting>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Tags</legend>
        {tags.length === 0 ? null : (
          <ul className="grid">
            {tags.map((t) => (
              <TagRow key={t} form={form} tag={t} />
            ))}
          </ul>
        )}
        <AddTags form={form} tags={tags} one={one} />
      </fieldset>
      {form.applies("kept") ? (
        <BulkSetting marks={form} unit="kept" label="Keep">
          <label className="flex cursor-pointer items-center gap-3 text-sm">
            <Checkbox
              checked={!keepMixed && form.values.kept}
              indeterminate={keepMixed}
              onChange={(e) => {
                form.set("kept", e.target.checked);
              }}
            />
            <span>
              Keep
              <span className="block text-xs text-muted-foreground">
                {one
                  ? "Its subscription's clean-up never removes it."
                  : "Their subscriptions' clean-up never removes them."}
              </span>
            </span>
          </label>
        </BulkSetting>
      ) : null}
      {overflow.length === 0 ? null : (
        <p role="alert" className="text-sm text-destructive">
          More than 20 tags for {overflow.join(", ")}.
        </p>
      )}
      {/* Above the actions: beside them, a narrow dialog would wrap Save under it. */}
      {form.changed.length === 0 ? null : (
        <p className="text-sm text-muted-foreground">
          Will change: {changedLabels(form.changed).join(", ")}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="quiet">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={busy || form.changed.length === 0 || overflow.length > 0}>
          {busy ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          Save {videos(live.length)}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * Edit, from a library grid's select mode (docs/library.md#editing-several-at-once): the picked
 * videos' channel, tags and Keep in one dialog. Saving closes it (`onSaved`).
 */
export function BulkEditDialog({
  entries,
  onOpenChange,
  onSaved,
}: {
  entries: readonly LibraryPageEntry[];
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  return (
    <Dialog open onOpenChange={onOpenChange}>
      {/* A phone's screen is shorter than the form: the dialog scrolls inside it. */}
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogTitle>Edit {videos(entries.length)}</DialogTitle>
        <DialogDescription className="line-clamp-2">{names(entries)}</DialogDescription>
        <BulkEditForm entries={entries} onSaved={onSaved} />
      </DialogContent>
    </Dialog>
  );
}

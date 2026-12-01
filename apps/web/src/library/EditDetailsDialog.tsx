import {
  EntryDetailsBody,
  UPLOAD_CREATOR_CHARS,
  UPLOAD_DESCRIPTION_CHARS,
  UPLOAD_TITLE_CHARS,
  type LibraryItem,
} from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { type SyntheticEvent, useEffect, useState } from "react";

import { errorText } from "@/api/client";
import { editDetails, itemKey, replaceThumbnail, useItem } from "@/api/library";
import { ThumbnailPicker } from "@/components/ThumbnailPicker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, TextareaField } from "@/components/ui/field";
import { notify } from "@/components/ui/sonner";

import { OwnDetailsForm } from "./OwnDetailsForm";

/**
 * "Edit details" from a library tile's ⋮ (docs/library.md): the dialog opens at once and fills in
 * once the entry's item (its description, and the site's details under the person's own) is
 * loaded; a failed load says why and closes.
 */
export function EditEntryDetails({
  entryId,
  onOpenChange,
}: {
  entryId: string;
  onOpenChange: (open: boolean) => void;
}) {
  const item = useItem(entryId);
  const failed = item.isError ? item.error : null;
  useEffect(() => {
    if (failed === null) return;
    notify.error(errorText(failed));
    onOpenChange(false);
  }, [failed, onOpenChange]);
  return <EditDetailsDialog item={item.data} open={failed === null} onOpenChange={onOpenChange} />;
}

/**
 * "Edit details" on a video's page: on an upload, its uploader changes the title, description,
 * creator and thumbnail for everyone who holds it (docs/uploads.md); on any other video of theirs,
 * a person gives it a title, description and channel of their own (`OwnDetailsForm`,
 * docs/library.md#your-own-details). Until `item` is there, a spinner stands in for the form.
 */
export function EditDetailsDialog({
  item,
  open,
  onOpenChange,
}: {
  item: LibraryItem | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const done = () => {
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* A phone's screen is shorter than the form: the dialog scrolls inside it. */}
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogTitle>Edit details</DialogTitle>
        {item === undefined ? (
          <>
            <DialogDescription className="sr-only">
              Loading this video&apos;s details.
            </DialogDescription>
            <LoaderCircle
              role="status"
              aria-label="Loading"
              className="mx-auto my-6 size-6 animate-spin text-muted-foreground"
            />
          </>
        ) : item.editable ? (
          <>
            <DialogDescription className="sr-only">
              Change this video&apos;s title, description, creator and thumbnail.
            </DialogDescription>
            <DetailsForm item={item} onDone={done} />
          </>
        ) : (
          <>
            <DialogDescription className="text-sm text-muted-foreground">
              Your own title, description and channel: only you see them, and whoever you share it
              with.
            </DialogDescription>
            <OwnDetailsForm item={item} onDone={done} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DetailsForm({ item, onDone }: { item: LibraryItem; onDone: () => void }) {
  const client = useQueryClient();
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description ?? "");
  const [creator, setCreator] = useState(item.channel ?? "");
  const [image, setImage] = useState<File | null>(null);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [creatorError, setCreatorError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (details: EntryDetailsBody) => {
    let latest = await editDetails(item.id, details);
    if (image !== null) latest = await replaceThumbnail(item.id, image);
    client.setQueryData(itemKey(item.id), latest);
    await client.invalidateQueries({ queryKey: ["api", "library"] });
  };

  const onSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTitleError(title.trim() === "" ? "Give it a title." : null);
    setCreatorError(creator.trim() === "" ? "Say who it is by." : null);
    const body = EntryDetailsBody.safeParse({ title, description, creator });
    if (!body.success) return;
    setBusy(true);
    save({ title: body.data.title, description: body.data.description, creator: body.data.creator })
      .then(() => {
        notify.success("Saved.");
        onDone();
      })
      .catch((err: unknown) => {
        notify.error(errorText(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <form onSubmit={onSubmit} className="grid min-w-0 grid-cols-1 gap-3.5" noValidate>
      <Field
        label="Title"
        value={title}
        maxLength={UPLOAD_TITLE_CHARS}
        counter={`${String(title.length)}/${String(UPLOAD_TITLE_CHARS)}`}
        error={titleError}
        onChange={(event) => {
          setTitle(event.target.value);
          setTitleError(null);
        }}
      />
      <TextareaField
        label="Description"
        value={description}
        maxLength={UPLOAD_DESCRIPTION_CHARS}
        counter={`${String(description.length)}/${String(UPLOAD_DESCRIPTION_CHARS)}`}
        onChange={(event) => {
          setDescription(event.target.value);
        }}
      />
      <Field
        label="Creator"
        value={creator}
        maxLength={UPLOAD_CREATOR_CHARS}
        help="Who the video is by; your uploads are grouped under it."
        error={creatorError}
        onChange={(event) => {
          setCreator(event.target.value);
          setCreatorError(null);
        }}
      />
      <ThumbnailPicker
        current={item.thumbnailUrl}
        file={image}
        onFile={setImage}
        fallback="The thumbnail it has now stays unless you pick another."
      />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="quiet">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={busy}>
          {busy ? <LoaderCircle className="animate-spin" aria-hidden /> : null}
          {busy ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}

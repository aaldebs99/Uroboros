import { UPLOAD_CREATOR_CHARS } from "@uroboros/contract";

import { ComboboxField } from "@/components/ui/combobox-field";

import { useChannelNames } from "./OwnDetailsForm";

/**
 * An upload's channel, in the Upload and Edit details dialogs (docs/uploads.md): a name everyone
 * sees, suggested from the person's channels; naming one of theirs puts the upload in it for them.
 */
export function UploadChannelField({
  value,
  error,
  onChange,
}: {
  value: string;
  error: string | null;
  onChange: (value: string) => void;
}) {
  const names = useChannelNames();
  return (
    <ComboboxField
      label="Channel"
      free
      options={names}
      value={value}
      maxLength={UPLOAD_CREATOR_CHARS}
      help="Puts it in your channel of that name, or a new one."
      error={error}
      onChange={onChange}
    />
  );
}

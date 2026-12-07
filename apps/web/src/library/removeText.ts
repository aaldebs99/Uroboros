import type { EntryOrigin } from "@uroboros/contract";

/**
 * What removing an entry does, for its confirmation: a download's file stays for others; an
 * upload's goes (after the reaper's day), unless someone it was shared with added it.
 */
export function removeDescription(origin: EntryOrigin): string {
  switch (origin) {
    case "download":
      return "It leaves your library. Others who downloaded it keep their copy.";
    case "upload":
      return "It leaves your library, and its file is deleted unless someone you shared it with added it to theirs. An upload can't be downloaded again.";
  }
}

/** What removing several entries does, for their confirmation, by what they are. */
export function removeManyDescription(origins: readonly EntryOrigin[]): string {
  const uploads = origins.filter((o) => o === "upload").length;
  if (uploads === 0)
    return "They leave your library. Others who downloaded them keep their copies.";
  if (uploads === origins.length) {
    return "They leave your library, and their files are deleted unless someone you shared them with added them to theirs. An upload can't be downloaded again.";
  }
  return "They leave your library. Others who downloaded them keep their copies, but your uploads' files are deleted unless someone you shared them with added them to theirs. An upload can't be downloaded again.";
}

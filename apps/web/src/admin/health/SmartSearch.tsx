import type { SmartSearchStatus } from "@uroboros/contract";

import { useSmartSearchStatus } from "@/api/health";
import { CopyLine } from "@/components/ui/copy-line";
import { Notice } from "@/components/ui/notice";
import { docsUrl } from "@/lib/docs";

const DOCS = docsUrl("smart-search.md#the-extension");

/** Why it can't run: the extension isn't turned on, or the server has none to turn on. */
function NoExtension({ offered }: { offered: string | null }) {
  return (
    <Notice tone="warning" title="It needs the vector extension in Uroboros's database.">
      {offered === null ? (
        <p>This Postgres server doesn&apos;t have it. </p>
      ) : (
        <>
          <p>An admin of the database turns it on once. Uroboros notices within a minute.</p>
          <CopyLine label="statement" value="CREATE EXTENSION vector;" />
        </>
      )}
      <a className="text-primary hover:underline" href={DOCS} target="_blank" rel="noreferrer">
        {offered === null ? "How to add it" : "More about the extension"}
      </a>
    </Notice>
  );
}

/** A newer version came with the server: nothing breaks until an admin of the database runs this. */
function ExtensionUpdate({ installed, offered }: { installed: string; offered: string }) {
  return (
    <Notice title="The vector extension can be updated.">
      <p>
        The database uses {installed}, and its server has {offered}. Smart search goes on working
        until an admin of the database runs this:
      </p>
      <CopyLine label="statement" value="ALTER EXTENSION vector UPDATE;" />
    </Notice>
  );
}

function Progress({ status }: { status: SmartSearchStatus }) {
  if (status.state === "fetching_model")
    return <p className="text-sm text-muted-foreground">Fetching its model. This is done once.</p>;
  if (status.state !== "on") return null;
  const [read, all] = [status.videosRead, status.videosWithStills];
  return (
    <p className="text-sm">
      <span className="font-medium">
        {read.toLocaleString()} of {all.toLocaleString()} videos ready
      </span>{" "}
      <span className="text-muted-foreground">· {status.model} model</span>
    </p>
  );
}

/**
 * Smart search on Admin › Health (docs/smart-search.md), unless it is off: the videos read so far, and
 * what it needs of the database, with the statement to run.
 */
export function SmartSearch() {
  const status = useSmartSearchStatus().data;
  if (status === undefined || status.state === "off") return null;
  const { installed, offered } = status.extension;
  return (
    <section aria-labelledby="health-smart-search" className="grid gap-3">
      <h2 id="health-smart-search" className="text-base font-bold">
        Smart search
      </h2>
      <Progress status={status} />
      {status.state === "no_extension" ? <NoExtension offered={offered} /> : null}
      {installed !== null && offered !== null && installed !== offered ? (
        <ExtensionUpdate installed={installed} offered={offered} />
      ) : null}
    </section>
  );
}

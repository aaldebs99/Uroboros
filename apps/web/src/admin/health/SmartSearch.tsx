import type { SmartSearchStatus } from "@uroboros/contract";
import type { ReactNode } from "react";

import { useSmartSearchStatus } from "@/api/health";
import { CopyLine } from "@/components/ui/copy-line";
import { Notice } from "@/components/ui/notice";
import { docsUrl } from "@/lib/docs";

const DOCS = docsUrl("smart-search.md#the-extension");

const DocsLink = ({ children }: { children: ReactNode }) => (
  <a className="text-primary hover:underline" href={DOCS} target="_blank" rel="noreferrer">
    {children}
  </a>
);

/** Why it can't run though there is an extension: one from before what smart search needs of it. */
function OldExtension({ installed, offered, updatable }: SmartSearchStatus["extension"]) {
  return (
    <Notice tone="warning" title="Its vector extension is too old.">
      <p>
        Smart search needs version 0.7.0 or newer.{" "}
        {installed === null
          ? `This Postgres server has ${offered ?? "none"}.`
          : `The database uses ${installed}.`}{" "}
        {updatable
          ? `Its server has ${offered ?? ""}, which an admin of the database changes to with this:`
          : installed === null
            ? null
            : "Its server has no version that will do."}
      </p>
      {updatable ? <CopyLine label="statement" value="ALTER EXTENSION vector UPDATE;" /> : null}
      <DocsLink>{updatable ? "More about the extension" : "How to add it"}</DocsLink>
    </Notice>
  );
}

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
      <DocsLink>{offered === null ? "How to add it" : "More about the extension"}</DocsLink>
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
  const { installed, offered, tooOld, updatable } = status.extension;
  return (
    <section aria-labelledby="health-smart-search" className="grid gap-3">
      <h2 id="health-smart-search" className="text-base font-bold">
        Smart search
      </h2>
      <Progress status={status} />
      {tooOld ? (
        <OldExtension {...status.extension} />
      ) : status.state === "no_extension" ? (
        <NoExtension offered={offered} />
      ) : null}
      {!tooOld && updatable && installed !== null && offered !== null ? (
        <ExtensionUpdate installed={installed} offered={offered} />
      ) : null}
    </section>
  );
}

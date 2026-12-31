import type { CookiesOffer } from "@uroboros/contract";
import { useQueryClient } from "@tanstack/react-query";
import { Cookie } from "lucide-react";

import { errorText } from "@/api/client";
import { dismissCookieOffers } from "@/api/siteCookies";
import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/sonner";
import { failureText } from "@/downloads/errorText";
import type { CookiesTarget } from "@/downloads/TryWithCookies";

import { AskCard, askButton } from "./AskCard";

/** Why it is asked: what holds the download, or how it failed, without the way on that text gives. */
function reason(offer: CookiesOffer): string {
  if (offer.waiting) return `${offer.site} is limiting requests. It will try again by itself.`;
  return `${failureText(offer.errorKind).split(". ")[0]?.replace(/\.$/, "") ?? ""}.`;
}

/**
 * Offers the person's own cookies for a download or link that failed or waits (docs/downloads.md
 * "Cookies"): the oldest alone, the next once it is answered, as this is nothing to press on
 * anyone. Its button asks once more (`onUse`), saying what it risks; that question is its caller's to
 * keep, as this card goes when something else needs its place.
 */
export function CookiesAsk({
  offers,
  busy,
  onUse,
}: {
  offers: readonly [CookiesOffer, ...CookiesOffer[]];
  busy: boolean;
  onUse: (target: CookiesTarget) => void;
}) {
  const client = useQueryClient();
  const [offer] = offers;
  const dismiss = (ids: string[]) => {
    dismissCookieOffers(client, ids).catch((error: unknown) => {
      notify.error(errorText(error));
    });
  };
  return (
    <AskCard
      icon={Cookie}
      title="Try with your cookies?"
      detail={offer.title}
      note={reason(offer)}
      busy={busy}
      dismissLabel={`Dismiss ${offer.title}`}
      onDismiss={() => {
        dismiss([offer.id]);
      }}
    >
      <Button
        variant="secondary"
        size="compact"
        className={askButton}
        aria-label={`Use my cookies for ${offer.title}`}
        disabled={busy}
        onClick={() => {
          onUse({ ...offer, name: offer.title });
        }}
      >
        Use my cookies
      </Button>
      {offers.length > 1 ? (
        <Button
          variant="quiet"
          size="compact"
          className={askButton}
          disabled={busy}
          onClick={() => {
            dismiss(offers.map((o) => o.id));
          }}
        >
          Dismiss all {String(offers.length)}
        </Button>
      ) : null}
    </AskCard>
  );
}

import type { PlayingClaimBody, PlayingPlaceBody } from "@uroboros/contract";

/** Where playback is: seconds in, and of how many (null for a live stream). */
export interface Place {
  position: number;
  duration: number | null;
}

/** How often a playing device says where it is, at most. */
export const PLACE_EVERY_MS = 10_000;
/** Past this share it counts as watched, as the library's progress does: nothing to go on with. */
const WATCHED_AT = 0.9;

export interface ReporterApi {
  claim: (body: PlayingClaimBody) => Promise<string>;
  place: (id: string, body: PlayingPlaceBody) => Promise<unknown>;
  clear: (id: string) => Promise<unknown>;
  deviceId: () => string;
  /** This browser leaves the claim paused: it isn't to be offered it again. */
  left: (id: string) => void;
}

/** One playback, from its start to its end, close, or another's start. */
interface Held {
  source: PlayingClaimBody["source"];
  /** The server's claim; null while it is asked for. */
  id: string | null;
  place: Place;
  paused: boolean;
  /** When the server last heard, for `PLACE_EVERY_MS`. */
  toldAt: number;
  /** It ended or was closed before the claim came. */
  over: "cleared" | "left" | null;
}

const same = (a: PlayingClaimBody["source"], b: PlayingClaimBody["source"]) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Tells the server what this device plays (docs/library.md "Mini player"): a claim as playback
 * starts, its place every 10 s, as it pauses and as the page goes, and that it is over. A report
 * the server refuses (another device's playback started since) ends the claim: this one goes on
 * playing, and claims again when it next starts. Failures otherwise don't matter: the next report
 * carries the newer place.
 */
export class PlayingReporter {
  #held: Held | null = null;
  readonly #api: ReporterApi;
  /** False with the mini player off: nothing is kept for other devices. */
  enabled = true;

  constructor(api: ReporterApi) {
    this.#api = api;
  }

  /** Playback started, or went on after a pause. */
  start(source: Held["source"], place: Place): void {
    if (!this.enabled) return;
    const had = this.#held;
    if (had !== null && !had.paused && same(had.source, source)) return;
    const held: Held = {
      source,
      id: null,
      place,
      paused: false,
      toldAt: Date.now(),
      over: null,
    };
    this.#held = held;
    this.#api
      .claim({ deviceId: this.#api.deviceId(), source, ...place })
      .then((id) => {
        held.id = id;
        if (held.over === "cleared") this.#clear(id);
        else if (held.over === "left") this.#leave(held, id);
        else if (held.paused) this.#tell(held);
      })
      .catch(() => {
        if (this.#held === held) this.#held = null;
      });
  }

  /** Where it is now; sent every 10 s at most. */
  time(place: Place): void {
    const held = this.#held;
    if (held === null) return;
    held.place = place;
    if (Date.now() - held.toldAt >= PLACE_EVERY_MS) this.#tell(held);
  }

  pause(place: Place): void {
    const held = this.#held;
    if (held === null) return;
    held.place = place;
    held.paused = true;
    this.#tell(held);
  }

  /** The page is going (closed, reloaded): its last place, for whichever device goes on. */
  flush(): void {
    const held = this.#held;
    if (held?.id == null) return;
    if (watched(held.place)) this.#clear(held.id);
    else this.#tell(held);
  }

  /** The player closed without being asked to (its page was left paused, another took over). */
  leave(): void {
    const held = this.#take();
    if (held === null) return;
    if (held.id === null) held.over = "left";
    else this.#leave(held, held.id);
  }

  /** It finished, or its person closed it: no device offers it any more. */
  clear(): void {
    const held = this.#take();
    if (held === null) return;
    if (held.id === null) held.over = "cleared";
    else this.#clear(held.id);
  }

  #take(): Held | null {
    const held = this.#held;
    this.#held = null;
    return held;
  }

  #tell(held: Held): void {
    if (held.id === null) return;
    held.toldAt = Date.now();
    this.#api.place(held.id, { ...held.place, paused: held.paused }).catch((err: unknown) => {
      if (this.#held === held && isGone(err)) this.#held = null;
    });
  }

  #leave(held: Held, id: string): void {
    if (watched(held.place)) {
      this.#clear(id);
      return;
    }
    this.#api.left(id);
    this.#api.place(id, { ...held.place, paused: true }).catch(() => undefined);
  }

  #clear(id: string): void {
    this.#api.clear(id).catch(() => undefined);
  }
}

const watched = ({ position, duration }: Place) =>
  duration !== null && position >= WATCHED_AT * duration;

const isGone = (err: unknown) =>
  typeof err === "object" && err !== null && (err as { status?: unknown }).status === 404;

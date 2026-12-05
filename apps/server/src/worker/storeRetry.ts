/**
 * A pull's writes against a store that can't be reached for a while (docs/streams.md "When the
 * store stalls"): an S3 server restarting, or one whose disk stalls, refuses connections or answers
 * 5xx for seconds at a time, and a write that broke the run would start the pull again, losing a
 * part. A write is tried again until the store has been out of reach for the whole while; one the
 * store refuses outright (access denied, no such bucket) fails at once.
 */

/** Network failures that mean the store couldn't be reached, not that it refused the write. */
const PASSING_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/** S3 errors that say the server is busy or broken for now, whatever their status. */
const PASSING_NAMES = new Set([
  "TimeoutError",
  "RequestTimeout",
  "SlowDown",
  "ServiceUnavailable",
  "InternalError",
]);

/** The longest wait between two tries. */
const MAX_WAIT_MS = 8000;

interface ErrorLike {
  code?: unknown;
  name?: unknown;
  cause?: unknown;
  $metadata?: { httpStatusCode?: unknown };
}

/**
 * Whether `err` says the store was out of reach or overloaded for now: a network failure, a 5xx or
 * 429, or every address Node tried refusing (an `AggregateError`), or such a failure as the cause.
 */
export function passingStoreError(err: unknown, depth = 0): boolean {
  if (typeof err !== "object" || err === null || depth > 3) return false;
  if (err instanceof AggregateError && err.errors.length > 0) {
    return err.errors.every((one) => passingStoreError(one, depth + 1));
  }
  const e = err as ErrorLike;
  if (typeof e.code === "string" && PASSING_CODES.has(e.code)) return true;
  const status = e.$metadata?.httpStatusCode;
  if (typeof status === "number" && (status >= 500 || status === 429)) return true;
  if (typeof e.name === "string" && PASSING_NAMES.has(e.name)) return true;
  return passingStoreError(e.cause, depth + 1);
}

export interface RetryOptions {
  /** How long it keeps trying, from the first write. */
  forMs: number;
  /** The first wait between tries; each next twice the last, up to 8 s. */
  firstWaitMs: number;
  /** Stops the waiting (the replica shutting down, the job lost): the store's error is thrown. */
  signal?: AbortSignal;
  /** Told of each failure it tries again after, and how long it waits first. */
  onRetry?: (err: unknown, waitMs: number) => void;
}

/** Waits `ms`, unless `signal` stops it first (false). */
function pause(ms: number, signal: AbortSignal | undefined): Promise<boolean> {
  if (signal?.aborted === true) return Promise.resolve(false);
  return new Promise((resolve) => {
    const stop = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve(true);
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/**
 * `write`, tried again after a passing failure (`passingStoreError`) until `forMs` is over: the
 * store's last error once it is, or at once for any other.
 */
export async function retryStore<T>(write: () => Promise<T>, o: RetryOptions): Promise<T> {
  const started = Date.now();
  let wait = o.firstWaitMs;
  for (;;) {
    try {
      return await write();
    } catch (err) {
      if (!passingStoreError(err) || Date.now() - started + wait > o.forMs) throw err;
      o.onRetry?.(err, wait);
      if (!(await pause(wait, o.signal))) throw err;
      wait = Math.min(wait * 2, MAX_WAIT_MS);
    }
  }
}

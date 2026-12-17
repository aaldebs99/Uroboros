import type { Logger } from "pino";

/**
 * Bookkeeping writes a request starts and never waits for, such as a session's `last_seen_at`: a
 * stalled database write (a disk that stops flushing) then holds up only the write, never the
 * request's reads. At most one write per key is under way on a replica, so a stall leaves one
 * waiting per session rather than one per request.
 */
export interface Touches {
  /** Starts `write` unless one for `key` is under way; never throws, and a failure is logged. */
  start(key: string, write: () => Promise<unknown>): void;
  /** Resolves once every write under way has settled. */
  settled(): Promise<void>;
}

export function createTouches(logger: Logger, what: string): Touches {
  const underWay = new Map<string, Promise<void>>();
  const failed = (err: unknown, key: string) => {
    logger.warn({ err, key }, `${what}: a background write failed`);
  };
  return {
    start(key, write) {
      if (underWay.has(key)) return;
      let pending: Promise<unknown>;
      try {
        // Started at once, so the query goes out with the request rather than after it.
        pending = write();
      } catch (err) {
        failed(err, key);
        return;
      }
      const done = pending
        .then(
          () => undefined,
          (err: unknown) => {
            failed(err, key);
          },
        )
        .finally(() => {
          underWay.delete(key);
        });
      underWay.set(key, done);
    },
    async settled() {
      await Promise.all(underWay.values());
    },
  };
}

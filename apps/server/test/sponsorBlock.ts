import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { StoredSegment } from "../src/library/sponsorSegments.ts";
import {
  SponsorBlockError,
  type SponsorBlockClient,
  type SponsorBlockFindings,
} from "../src/sponsorblock/client.ts";

/** One request the stub SponsorBlock received. */
export interface StubAsk {
  path: string;
  query: URLSearchParams;
}

/** What the stub answers: a status, a JSON body, and how long it waits first. */
export interface StubAnswer {
  status: number;
  body?: unknown;
  delayMs?: number;
}

/**
 * SponsorBlock's API on 127.0.0.1, so no test reaches the real one: answers each segments request
 * with the next queued answer (the last repeats; 404 when none is queued), each label request
 * (`/api/videoLabels/…`) with its own answer (404 until `labels` sets one), and records them all.
 */
export class SponsorBlockStub {
  readonly asked: StubAsk[] = [];
  private answers: StubAnswer[] = [];
  private labelAnswer: StubAnswer = { status: 404 };
  private server: Server | null = null;
  private port = 0;

  static async start(): Promise<SponsorBlockStub> {
    const stub = new SponsorBlockStub();
    stub.server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://stub");
      stub.asked.push({ path: url.pathname, query: url.searchParams });
      const answer = url.pathname.startsWith("/api/videoLabels/")
        ? stub.labelAnswer
        : stub.answers.length > 1
          ? stub.answers.shift()
          : stub.answers[0];
      const send = () => {
        res.writeHead(answer?.status ?? 404, { "content-type": "application/json" });
        res.end(answer?.body === undefined ? "" : JSON.stringify(answer.body));
      };
      if (answer?.delayMs === undefined) send();
      else setTimeout(send, answer.delayMs);
    });
    await new Promise<void>((resolve) => stub.server?.listen(0, "127.0.0.1", resolve));
    stub.port = (stub.server.address() as AddressInfo).port;
    return stub;
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${String(this.port)}`;
  }

  /** Sets the answers for the next segments requests, in order, and takes any label away. */
  answer(...answers: StubAnswer[]): void {
    this.answers = answers;
    this.labelAnswer = { status: 404 };
  }

  /** Sets the answer to every label request, until the next `answer`. */
  labels(answer: StubAnswer): void {
    this.labelAnswer = answer;
  }

  async close(): Promise<void> {
    const server = this.server;
    if (server === null) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  }
}

/** A fake answer's findings: without a `label`, the video has none. */
type FakeFindings = Omit<SponsorBlockFindings, "label"> &
  Partial<Pick<SponsorBlockFindings, "label">>;

/**
 * A SponsorBlock client for job tests: answers each video id from `answers` (segments alone mean
 * no highlight and no label; an Error fails it), nothing for any other, and records the ids (and
 * file lengths) it was asked about.
 */
export function fakeSponsorBlock(
  answers: Record<string, StoredSegment[] | FakeFindings | Error> = {},
): SponsorBlockClient & { asked: string[]; durations: (number | null)[] } {
  const asked: string[] = [];
  const durations: (number | null)[] = [];
  return {
    asked,
    durations,
    lookUp(videoId, duration) {
      asked.push(videoId);
      durations.push(duration);
      const answer = answers[videoId];
      if (answer instanceof Error) {
        return Promise.reject(new SponsorBlockError(answer.message, { cause: answer }));
      }
      if (answer === undefined) {
        return Promise.resolve({ segments: [], highlight: null, label: null });
      }
      return Promise.resolve(
        Array.isArray(answer)
          ? { segments: answer, highlight: null, label: null }
          : { ...answer, label: answer.label ?? null },
      );
    },
  };
}

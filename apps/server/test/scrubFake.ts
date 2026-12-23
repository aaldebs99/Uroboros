import type { FakeRun, Scenario } from "@uroboros/ytdlp/testing";
import { GRID } from "../src/previews/scrub.ts";

/** Picks the scrub previews' runs out (docs/library.md "Scrub previews"): stills, then grids. */
const STILLS_ARG = "0:v:0";
const SHEETS_ARG = `tile=${String(GRID)}x${String(GRID)}`;

const isScrubRun = (argv: string[]) => argv.includes(STILLS_ARG) || argv.includes(SHEETS_ARG);

/**
 * The fake ffmpeg's answers to a scrub previews' two runs: `stills` stills ("still 0", …) beside
 * its output pattern, then their grids ("grid 0", …). A `failStills` run exits 1, saying so.
 */
export function scrubVariants({
  stills = 2,
  failStills = false,
}: { stills?: number; failStills?: boolean } = {}): NonNullable<Scenario["variants"]> {
  const beside = (name: string) => `{{lastArg}}/../${name}`;
  return [
    failStills
      ? { whenArg: STILLS_ARG, steps: [{ stderr: "stills failed\n" }], exitCode: 1 }
      : {
          whenArg: STILLS_ARG,
          steps: Array.from({ length: stills }, (_, i) => ({
            writeFile: beside(`still-${String(i).padStart(5, "0")}.jpg`),
            content: `still ${String(i)}`,
          })),
        },
    {
      whenArg: SHEETS_ARG,
      steps: Array.from({ length: Math.ceil(stills / (GRID * GRID)) }, (_, i) => ({
        writeFile: beside(`sheet-${String(i)}.jpg`),
        content: `grid ${String(i)}`,
      })),
    },
  ];
}

/** `scenario`, answering a scrub previews' runs too (after its own variants). */
export const withScrub = (
  scenario: Scenario,
  options?: Parameters<typeof scrubVariants>[0],
): Scenario => ({
  ...scenario,
  variants: [...(scenario.variants ?? []), ...scrubVariants(options)],
});

/** The arguments of the fake's last run that wasn't a scrub previews' (the preview's own). */
export async function previewArgv(run: FakeRun): Promise<string[]> {
  const found = (await run.argvs()).findLast((argv) => !isScrubRun(argv));
  if (found === undefined) throw new Error("the fake made no preview");
  return found;
}

/** The scrub previews' runs, stills then grids, in the order they started. */
export async function scrubArgvs(run: FakeRun): Promise<string[][]> {
  return (await run.argvs()).filter(isScrubRun);
}

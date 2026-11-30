import type { StreamView } from "@uroboros/contract";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { streamView } from "../test/streams";
import { OnDemandPlayer } from "./OnDemandPlayer";

/**
 * A video on demand's player (docs/streams.md "On demand: periods and jumps"): the library's player
 * on its current period's playlist, which starts at the period's first part.
 */

vi.mock("@/library/Player", () => ({
  Player: (p: { start: number; timeline: { time: ReactNode } }) => (
    <div data-testid="player" data-start={String(p.start)}>
      {p.timeline.time}
    </div>
  ),
}));

function renderPeriod(period: NonNullable<StreamView["period"]>) {
  const view = streamView({
    mode: "on_demand",
    duration: 3600,
    period,
    pulled: { startS: period.fromS, endS: period.fromS + 30 },
  });
  render(<OnDemandPlayer view={view} native={false} onJump={() => undefined} />);
  return screen.getByTestId("player");
}

describe("OnDemandPlayer", () => {
  it("plays a jump's period from the spot asked for, where its sound starts", () => {
    // Its first part starts at the keyframe before, seconds of video with no audio.
    const player = renderPeriod({ n: 1, startS: 1797.73, fromS: 1800 });
    expect(Number(player.dataset.start)).toBeCloseTo(2.27, 6);
    expect(player).toHaveTextContent("30:00");
  });

  it("plays a video's first period from its start", () => {
    const player = renderPeriod({ n: 0, startS: 0, fromS: 0 });
    expect(player.dataset.start).toBe("0");
    expect(player).toHaveTextContent("0:00");
  });
});

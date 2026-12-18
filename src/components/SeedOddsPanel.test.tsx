import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SeedOddsPanel } from "./SeedOddsPanel";

/*
 * The seed odds grid's Likely column (2.10): the seeds each team finishes in, at least eight
 * simulated seasons in ten, beside the chance of each. Placeholder teams.
 */

describe("SeedOddsPanel", () => {
  it("gives each team the seeds it finishes in eight seasons in ten", () => {
    render(
      <SeedOddsPanel
        teams={[
          { id: "A", name: "Aces" },
          { id: "B", name: "Bears" },
          { id: "C", name: "Comets" },
        ]}
        bracketOdds={{
          seedDistribution: { A: [95, 5, 0], B: [5, 60, 35], C: [0, 35, 65] },
          championOdds: { A: 60, B: 30, C: 10 },
          finalsOdds: { A: 80, B: 70, C: 50 },
          iterations: 1000,
        }}
        cutoff={2}
        cardClassName=""
      />
    );
    const grid = screen.getByRole("table");
    expect(within(grid).getByRole("columnheader", { name: "Likely" })).toBeInTheDocument();
    const likelyOf = (abbr: string) =>
      within(grid).getByRole("rowheader", { name: abbr }).closest("tr")?.lastElementChild
        ?.textContent;
    expect(likelyOf("ACE")).toBe("1");
    expect(likelyOf("BEA")).toBe("2–3");
    expect(likelyOf("COM")).toBe("2–3");
  });

  /*
   * The Silver bracket's title odds, listed as the Gold bracket's are. Only the Gold bracket was
   * simulated, so the teams below the cut had a seed and no chance printed at anything.
   */
  const silverOdds = {
    seedDistribution: {
      A: [90, 10, 0, 0],
      B: [10, 80, 10, 0],
      C: [0, 10, 60, 30],
      D: [0, 0, 30, 70],
    },
    championOdds: { A: 62, B: 36, C: 2, D: 0 },
    finalsOdds: { A: 100, B: 90, C: 10, D: 0 },
    iterations: 1000,
  };
  const four = ["Aces", "Bears", "Comets", "Ducks"].map((name) => ({ id: name.charAt(0), name }));
  const rowsOf = (heading: string) =>
    within(screen.getByRole("list", { name: heading }))
      .getAllByRole("listitem")
      .map((row) => row.textContent);

  it("lists the Silver bracket's title odds under the Gold bracket's, likeliest first", () => {
    render(
      <SeedOddsPanel
        teams={four}
        bracketOdds={{
          ...silverOdds,
          silver: {
            championOdds: { A: 0, B: 4, C: 41, D: 55 },
            finalsOdds: { A: 0, B: 10, C: 90, D: 100 },
          },
        }}
        cutoff={2}
        cardClassName=""
      />
    );
    expect(rowsOf("Gold title odds")).toEqual([
      "Aces62%100% final",
      "Bears36%90% final",
      "Comets2%10% final",
    ]);
    // A team with no season below the cut is not in the Silver list at all.
    expect(rowsOf("Silver title odds")).toEqual([
      "Ducks55%100% final",
      "Comets41%90% final",
      "Bears4%10% final",
    ]);
    expect(screen.getByText(/wins the Silver Bracket/)).toBeInTheDocument();
  });

  it("lists one bracket's title odds where the simulation gave no Silver bracket", () => {
    render(<SeedOddsPanel teams={four} bracketOdds={silverOdds} cutoff={4} cardClassName="" />);
    expect(rowsOf("Title odds")).toHaveLength(3);
    expect(screen.queryByRole("list", { name: "Silver title odds" })).toBeNull();
    expect(screen.queryByText(/Silver/)).toBeNull();
  });
});

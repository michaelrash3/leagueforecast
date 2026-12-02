import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OnboardingTour } from "./OnboardingTour";

/*
 * The tour was a box over the page and not a dialog: nothing told a screen reader it had opened,
 * focus stayed on the page behind it, and Escape did nothing. And it described an app that had
 * moved on: a scorer typing "runs, hits, and strikeouts", a "blank round-robin" to generate.
 */
describe("the quick tour", () => {
  it("is a dialog named for its step, holds focus, and closes on Escape", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <>
        <button type="button">Behind the tour</button>
        <OnboardingTour open onClose={onClose} />
      </>
    );
    const tour = screen.getByRole("dialog", { name: "Welcome to League Forecast" });
    await waitFor(() => expect(tour.contains(document.activeElement)).toBe(true));

    // Tab goes round the tour's own buttons, never out to the page.
    for (let press = 0; press < 6; press += 1) {
      await user.tab();
      expect(tour.contains(document.activeElement)).toBe(true);
    }

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("dialog", { name: "Create your league" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says what the app does now", async () => {
    const user = userEvent.setup();
    render(<OnboardingTour open onClose={() => undefined} />);
    const said: string[] = [];
    for (;;) {
      said.push(screen.getByRole("dialog").textContent ?? "");
      const next = screen.queryByRole("button", { name: "Next" });
      if (!next) break;
      await user.click(next);
    }
    const all = said.join(" ");
    expect(all).not.toMatch(/runs, hits, and strikeouts|blank round-robin/);
    expect(all).toMatch(/restore a backup/);
    expect(all).toMatch(/type each final score/);
    expect(all).toMatch(/GameChanger/);
  });

  it("draws nothing while closed", () => {
    render(<OnboardingTour open={false} onClose={() => undefined} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

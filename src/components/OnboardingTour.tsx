import { useId, useRef, useState } from "react";
import { dialogKeyDown, useEscape, useFocusTrap } from "../hooks/useFocusTrap";

/*
 * What each step says is what the app does now. It told a scorer to type "runs, hits, and
 * strikeouts", where a season records the final score unless it is set to keep the box score; to
 * "generate a blank round-robin", which is the Blank CSV button; and it named neither a backup nor
 * GameChanger among the ways to start.
 */
const STEPS = [
  {
    title: "Welcome to League Forecast",
    body: "Forecast your season entirely in the browser — no account, no setup. Enter games as they happen and the model projects standings, Gold Bracket odds, and clinch scenarios in real time.",
  },
  {
    title: "Create your league",
    body: "Start from the empty screen: import a schedule CSV, restore a backup from another device, type your teams into the season builder, start from the league's clubs on GameChanger, or load the demo season to explore with sample data.",
  },
  {
    title: "Enter results and schedule future games",
    body: "On the Schedule tab, add games and type each final score. Marking a game Final updates standings, simulated odds, and the “why projections moved” recap instantly. A league that keeps hits and strikeouts too can turn the full box score on in Settings.",
  },
  {
    title: "Get around fast",
    body: "Use the tabs to move between views, and Share to send the whole season as a link. On a keyboard, press ? for the shortcuts and d to toggle dark mode.",
  },
];

export function OnboardingTour({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [step, setStep] = useState(0);
  /*
   * A dialog, as the app's others are: named, with focus held inside it and given back when it
   * closes, and Escape to leave. It was a plain box over the page: a screen reader was not told it
   * had opened, and Tab walked the page behind it, where focus had stayed.
   */
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(open, ref as React.RefObject<HTMLElement>);
  useEscape(open, onClose);

  // `visible` used to mirror `open` through an effect, which meant one render
  // showing nothing before the tour appeared. `open` is the answer already, so
  // the only thing worth tracking is where to restart: step 0, each time it
  // opens. (react.dev: "adjusting state when a prop changes".)
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setStep(0);
  }

  if (!open) return null;
  const current = STEPS[step];
  if (!current) return null;

  // The parent owns `open`, so closing is entirely its call — the local
  // setVisible(false) here was only ever hiding the tour a render before the
  // prop caught up.
  const dismiss = onClose;

  return (
    <div className="fixed inset-0 z-60 flex items-end justify-center bg-slate-950/30 p-3 sm:items-center">
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={dialogKeyDown(onClose)}
        className="w-full max-w-md rounded-lg bg-white p-5 shadow-2xl ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700"
      >
        <div className="mb-2 flex items-center justify-between gap-3 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          <span>
            Step {step + 1} / {STEPS.length}
          </span>
          <button
            type="button"
            onClick={dismiss}
            className="rounded-sm px-2 py-0.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            Skip
          </button>
        </div>
        <h2
          id={titleId}
          className="text-lg font-black tracking-tight text-slate-950 dark:text-slate-100"
        >
          {current.title}
        </h2>
        <p className="mt-2 text-sm font-semibold leading-6 text-slate-600 dark:text-slate-300">
          {current.body}
        </p>
        <div className="mt-5 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            disabled={step === 0}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-bold text-slate-700 disabled:opacity-40 dark:border-slate-600 dark:text-slate-200"
          >
            Back
          </button>
          {step < STEPS.length - 1 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}
              className="rounded-lg bg-slate-950 px-4 py-1.5 text-sm font-bold text-white shadow-xs hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
            >
              Next
            </button>
          ) : (
            <button
              type="button"
              onClick={dismiss}
              className="rounded-lg bg-slate-950 px-4 py-1.5 text-sm font-bold text-white shadow-xs hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
            >
              Get Started
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

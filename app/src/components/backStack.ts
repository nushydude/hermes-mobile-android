type Step = { order: number; close: () => void };
const steps = new Set<Step>();
let opened = 0;

export const nextOrder = () => ++opened;

/** Adds something that Back closes, and returns what removes it. */
export function addBackStep(step: Step) {
  steps.add(step);
  return () => {
    steps.delete(step);
  };
}

/** Closes what opened last. Returns false when nothing is open; Android then leaves the app. */
export function pressBack(): boolean {
  let last: Step | undefined;
  for (const step of steps) if (!last || step.order > last.order) last = step;
  last?.close();
  return !!last;
}

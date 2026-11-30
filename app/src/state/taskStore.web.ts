import type { TaskProjection } from "./taskProjection";
const empty: TaskProjection[] = [];
const unavailable = async (..._args: unknown[]) => {
  throw new Error("Unavailable in the browser preview");
};
export const taskStore = {
  activate: (_origin: string) => {},
  subscribe: (_listener: () => void) => () => {},
  get: (_origin: string, _id: string) => empty,
  refresh: unavailable,
  interrupt: unavailable,
};

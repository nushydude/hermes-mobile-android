export type CompletionEvent = {
  type?: unknown;
  session_id?: unknown;
  admission_id?: unknown;
  payload?: any;
};
const MOST_WAITING = 5000;
/** Whether the chat has nothing left to wait for from this message, which can be gone from it. */
export function turnIsOver(
  messages: Array<{ submission_id: string; status: string; row_ids?: number[] }> | undefined,
  submission: string | null,
) {
  const message = messages?.find((x) => x.submission_id === submission);
  // Until its turn starts, only this shows that Hermes has the message.
  return message?.status !== "accepted" || !!message.row_ids;
}
/** Finds the events of one submission, also those that come before its admission is known. */
export class VoiceCorrelation {
  private id: string | null = null;
  private pending: CompletionEvent[] = [];
  /** What Hermes writes before the end of the turn. */
  private written: CompletionEvent[] = [];
  private done = false;
  constructor(
    private session: string,
    private admission: (submission: string) => string | undefined,
    private matched: (event: CompletionEvent) => void,
    private writes?: (event: CompletionEvent) => void,
  ) {}
  event(event: CompletionEvent) {
    if (this.done || event.session_id !== this.session) return;
    if (event.type === "message.complete") {
      this.pending.push(event);
      if (this.pending.length > 100) this.pending.shift();
    } else if (
      this.writes &&
      (event.type === "message.delta" || event.type === "message.interim")
    ) {
      this.written.push(event);
      // With a gap in it, the text would make no sense. The whole reply is spoken instead.
      if (this.written.length > MOST_WAITING) this.writes = undefined;
    } else return;
    this.flush();
  }
  bind(submission: string) {
    if (this.done) return;
    this.id = submission;
    this.flush();
  }
  refresh() {
    this.flush();
  }
  private flush() {
    if (!this.id || this.done) return;
    const admission = this.admission(this.id);
    if (admission) {
      const mine = this.written.filter((e) => e.admission_id === admission);
      this.written = [];
      for (const event of mine) this.writes?.(event);
    }
    const event = this.pending.find(
      (e) =>
        e.payload?.persisted_turn?.submission_id === this.id ||
        (!!admission && e.admission_id === admission),
    );
    if (event) {
      this.close();
      this.matched(event);
    }
  }
  close() {
    this.done = true;
    this.pending = [];
    this.written = [];
  }
}

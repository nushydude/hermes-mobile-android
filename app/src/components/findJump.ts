import { measuredSearchHop } from "./chatActions";

/** After a jump, the list draws the rows around it, and learns how high they are. */
const CORRECTION_MS = 350;
const CORRECTIONS = 2;

interface JumpList {
  /** Scrolls to a message. False when it is gone, or when the list refuses. */
  toMessage: (key: string, animated: boolean) => boolean;
  toRow: (index: number) => boolean;
  failed: () => void;
}

/**
 * Brings a found message into view. The list only estimates how high the rows are that it has not
 * drawn yet, so a first jump can end a screen away from the message. It aims again after that.
 */
export class FindJump {
  private target: Parameters<typeof measuredSearchHop>[0] & { key: string } = none();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private hopping = false;

  constructor(private readonly list: JumpList) {}

  start(key: string): void {
    this.cancel();
    this.target = { ...none(), key };
    this.aim();
  }

  cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.target = none();
  }

  /** For `onScrollToIndexFailed`, which the list calls for a row below all that it has measured. */
  missed(info: Parameters<typeof measuredSearchHop>[1]): void {
    const { target } = this;
    if (!target.key) return;
    const hop = measuredSearchHop(target, info);
    if (this.hopping || !hop) return this.fail();
    Object.assign(target, hop);
    // Move only to a row the list has measured; never guess offsets for messages of any height.
    this.timer = setTimeout(() => {
      this.hopping = true;
      const moved = this.list.toRow(hop.frame);
      this.hopping = false;
      if (this.target !== target) return;
      if (!moved) return this.fail();
      this.timer = setTimeout(() => this.aim(), 180);
    }, 0);
  }

  private aim(corrections = CORRECTIONS): void {
    const { target } = this;
    this.timer = undefined;
    const first = corrections === CORRECTIONS;
    if (!this.list.toMessage(target.key, first)) {
      // Once it was found, it can still go: a reply that ends becomes another row.
      if (first) this.fail();
      else this.cancel();
      return;
    }
    // `missed` can have run by now. It then goes on by itself, or gave up.
    if (this.timer || this.target !== target || !corrections) return;
    this.timer = setTimeout(() => this.aim(corrections - 1), CORRECTION_MS);
  }

  private fail(): void {
    this.cancel();
    this.list.failed();
  }
}

const none = () => ({ key: "", attempts: 0, lastMeasured: -1, stagnant: 0 });

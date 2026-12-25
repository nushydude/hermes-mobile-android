import type { GatewayEvent, Snapshot } from "@hermes-mobile/protocol";
import { describe, expect, it, vi } from "vitest";
import { withDeadlines } from "./promptDeadline";
import { emptyChat, reduceEvent, snapshotChat } from "./reducer";

const NOW = 1_800_000_000_000;
const prompt = { prompt_id: "p1", execution_generation: 3 };
const expiresAt = (value: object, before: object[] = [], now = NOW) =>
  (withDeadlines([{ ...prompt, ...value }], before, now)[0] as { expiresAt?: number }).expiresAt;

describe("withDeadlines", () => {
  it("counts from the time a snapshot arrived, whatever the clock of the PC says", () => {
    const wrongClock = { timeout_s: 300, created_at: 1_000, deadline_at: 1_300 };
    expect(expiresAt({ ...wrongClock, remaining_s: 42.5 })).toBe(NOW + 42_500);
    expect(expiresAt({ ...wrongClock, remaining_s: 0 })).toBe(NOW);
  });

  it("uses the whole time of a new request", () => {
    expect(expiresAt({ timeout_s: 300 })).toBe(NOW + 300_000);
    // An hour behind or ahead: the PC's own deadline does not help.
    for (const skew of [-3600, 3600])
      expect(expiresAt({ timeout_s: 300, deadline_at: NOW / 1000 + 300 + skew })).toBe(
        NOW + 300_000,
      );
  });

  it("does not start again for a replay or a restored request", () => {
    expect(expiresAt({ timeout_s: 300, deadline_at: NOW / 1000 + 60 })).toBe(NOW + 60_000);
    const known = { ...prompt, expiresAt: NOW + 5_000 };
    expect(expiresAt({ timeout_s: 300 }, [known])).toBe(NOW + 5_000);
    expect(expiresAt({}, [known])).toBe(NOW + 5_000);
    // The next run of the same chat asks again.
    const earlier = { ...known, execution_generation: 2 };
    expect(expiresAt({ timeout_s: 300 }, [earlier])).toBe(NOW + 300_000);
  });

  it("holds still between snapshots but follows a real correction", () => {
    const known = { ...prompt, expiresAt: NOW + 60_000 };
    expect(expiresAt({ remaining_s: 62 }, [known])).toBe(NOW + 60_000);
    expect(expiresAt({ remaining_s: 58 }, [known])).toBe(NOW + 58_000);
    expect(expiresAt({ remaining_s: 600 }, [known])).toBe(NOW + 600_000);
  });

  it("gives no time to a request without a limit, or with one it cannot read", () => {
    for (const none of [{}, { timeout_s: null }, { timeout_s: 0 }, { timeout_s: "300" }])
      expect(withDeadlines([{ ...prompt, ...none }], [], NOW)).toEqual([{ ...prompt, ...none }]);
    expect(expiresAt({ timeout_s: Infinity, remaining_s: -1, deadline_at: NaN })).toBeUndefined();
    expect(expiresAt({ expiresAt: 1 })).toBeUndefined();
    expect(withDeadlines([null, "text", { id: "old" }], [], NOW)).toEqual([
      null,
      "text",
      { id: "old" },
    ]);
  });
});

it("a request keeps its deadline through events, snapshots and session updates", () => {
  vi.useFakeTimers({ now: NOW });
  try {
    const event = (type: string, payload: object) =>
      ({ type, payload, session_id: "s" }) as unknown as GatewayEvent;
    const asked = { ...prompt, command: "ls", timeout_s: 300 };
    const times = (chat: { prompts: unknown[] }) =>
      chat.prompts.map((value) => (value as { expiresAt?: number }).expiresAt);

    let chat = reduceEvent(emptyChat(), event("approval.request", asked));
    expect(times(chat)).toEqual([NOW + 300_000]);
    vi.advanceTimersByTime(100_000);
    chat = reduceEvent(chat, event("approval.request", asked));
    expect(times(chat)).toEqual([NOW + 300_000]);
    chat = snapshotChat(
      { execution_generation: 3, prompts: [{ ...asked, remaining_s: 201 }] } as unknown as Snapshot,
      chat,
    );
    expect(times(chat)).toEqual([NOW + 300_000]);
    chat = reduceEvent(chat, event("session.info", { prompts: [asked] }));
    expect(times(chat)).toEqual([NOW + 300_000]);
    chat = reduceEvent(chat, event("approval.settled", { prompt_id: "p1" }));
    expect(chat.prompts).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

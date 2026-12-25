import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  request: vi.fn(),
  shareFile: vi.fn(),
  app: { currentState: "active" },
  lock: "open",
}));
vi.mock("react-native", () => ({ AppState: m.app }));
vi.mock("../components/AppLockCover", () => ({ appLock: { getView: () => m.lock } }));
vi.mock("../state", () => ({ appManager: { request: m.request } }));
vi.mock("./outboundShare", () => ({ outboundShare: { shareFile: m.shareFile } }));
import { exportChat, exportFileName } from "./exportChat";

const asked = { redact: true, wanted: () => true };
beforeEach(() => {
  vi.clearAllMocks();
  m.app.currentState = "active";
  m.lock = "open";
  m.request.mockResolvedValue({ format: "md", filename: "hermes_session_1.md", content: "# All" });
});

it("makes a file name from the title that no system refuses or misreads", () => {
  const at = new Date(2026, 0, 2, 3, 4, 5);
  const name = (title: string) => {
    const [, start] = /^(.*) 2026-01-02 03\.04\.05\.md$/.exec(exportFileName(title, at))!;
    return start;
  };
  expect(name("Design review")).toBe("Design review");
  expect(name('../a\\b:c*d?"e<f>g|h%2F#')).toBe("a b c d e f g h 2F");
  expect(name("line\n\tbreak  ")).toBe("line break");
  // Characters that turn the text around could hide what kind of file it is.
  expect(name("photo\u202egpj.exe")).toBe("photo gpj.exe");
  expect(name("日本語 été")).toBe("日本語 été");
  for (const empty of ["", "...", " / "]) expect(name(empty)).toBe("Hermes chat");
  // Android allows 255 bytes.
  const long = exportFileName("🗺️".repeat(200), at);
  expect(new TextEncoder().encode(long).length).toBeLessThan(255);
  expect(long).not.toMatch(/\ufffd/);
});

it("shares what Hermes wrote, unless the owner has left the chat meanwhile", async () => {
  await exportChat("s1", "Trip", asked);
  expect(m.request).toHaveBeenCalledWith("session.export", {
    session_id: "s1",
    format: "md",
    redact: true,
  });
  expect(m.shareFile).toHaveBeenCalledExactlyOnceWith({
    name: expect.stringMatching(/^Trip .*\.md$/),
    mime: "text/markdown",
    content: "# All",
  });
  await exportChat("s1", "Trip", { ...asked, wanted: () => false });
  expect(m.shareFile).toHaveBeenCalledOnce();
});

it("does not open the share sheet above the app lock or from the background", async () => {
  m.lock = "locked";
  await expect(exportChat("s1", "Trip", asked)).rejects.toThrow("you left Hermes");
  m.lock = "open";
  m.app.currentState = "background";
  await expect(exportChat("s1", "Trip", asked)).rejects.toThrow("you left Hermes");
  expect(m.shareFile).not.toHaveBeenCalled();
});

it("shares no empty file", async () => {
  for (const answer of [{}, null, { content: "" }]) {
    m.request.mockResolvedValue(answer);
    await expect(exportChat("s1", "Trip", asked)).rejects.toThrow("empty file");
  }
  expect(m.shareFile).not.toHaveBeenCalled();
});

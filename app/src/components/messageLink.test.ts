import { URL as PhoneURL } from "whatwg-url-minimum";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readLink } from "./messageLink";

// Expo gives the app a URL parser of its own.
describe.each([
  ["Node", URL],
  ["the phone", PhoneURL],
])("links in messages, with the URL parser of %s", (_name, parser) => {
  beforeEach(() => vi.stubGlobal("URL", parser));
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["https://example.com/docs", "https://example.com/docs"],
    ["https://example.com/docs", "example.com"],
    ["https://www.example.com/docs", "example.com/docs"],
    ["http://example.com:8080/a", "example.com:8080"],
    ["https://example.com/a/very/long/path", "https://example.com/a/ve…"],
    ["mailto:someone@example.com", "someone@example.com"],
    ["http://%5Bfd7a::1%5D:9120/a", "http://[fd7a::1]:9120/a"],
  ])("%s says where it leads in “%s”", (href, label) => {
    expect(readLink(href, label).shown).toBe(true);
  });

  it.each([
    ["https://example.com/docs", "the docs", "example.com"],
    ["https://evil.example/login", "https://bank.example/login", "evil.example"],
    ["https://bank.example.evil.example/", "bank.example", "bank.example.evil.example"],
    ["https://bank.example@evil.example/", "https://bank.example@evil.example/", "evil.example"],
    ["https://evil.example/", "https://bank.example@evil.example/", "evil.example"],
    ["http://bank.example/", "https://bank.example/", "bank.example"],
    ["https://bank.example:8443/", "bank.example", "bank.example:8443"],
    ["https:\\\\evil.example\\@bank.example", "bank.example", "evil.example"],
    ["https://xn--pple-43d.example/", "аpple.example", "xn--pple-43d.example"],
    ["https://example.com/", "example.com \u202Emoc.live", "example.com"],
    ["https://user@example.com/", "example.com", "example.com"],
    [
      "https://bank.example.evil.example/",
      "bank.example\n.evil.example",
      "bank.example.evil.example",
    ],
    ["https://example.com/", "", "example.com"],
    ["http://%5Bfd7a::1%5D/", "the PC", "[fd7a::1]"],
    ["mailto:evil@example.com", "help@example.com", "evil@example.com"],
    ["mailto:help@b%D0%B0nk.example", "help@bаnk.example", "help@bаnk.example"],
    ["mailto:a@example.com?bcc=evil@example.com", "a@example.com", "a@example.com"],
  ])("asks before %s with the text “%s”", (href, label, to) => {
    expect(readLink(href, label)).toMatchObject({ shown: false, to });
    expect(readLink(href, label).kind).not.toBe("other");
  });

  it.each([
    "intent://scan/#Intent;scheme=zxing;end",
    "tel:+100000000",
    "javascript:alert(1)",
    "file:///sdcard/notes.txt",
    "content://media/external",
    "//evil.example/path",
    "src/index.ts",
    "https://",
    "https://example.com/\u0007",
    "mailto:a@example.com%0Abcc:evil@example.com",
    "",
  ])("does not open %s", (href) => {
    expect(readLink(href, href)).toMatchObject({ kind: "other", shown: false });
  });

  it("opens the address that it checked", () => {
    expect(readLink("https:\\\\evil.example\\@bank.example", "x").url).toBe(
      "https://evil.example/@bank.example",
    );
  });

  it("shows a file path as it was written", () => {
    expect(readLink("C:%5CMy%20Files%5Cnotes.txt", "notes").url).toBe("C:\\My Files\\notes.txt");
    expect(readLink("bad%ZZpath", "x").url).toBe("bad%ZZpath");
  });
});

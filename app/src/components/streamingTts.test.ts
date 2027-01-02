import { describe, expect, it } from "vitest";
import { StreamedReply } from "./streamingTts";
import { speechText } from "./voiceText";

/** What is said while `text` comes in pieces of `size` characters. */
function stream(reply: StreamedReply, text: string, size = 7) {
  const said: string[] = [];
  for (let at = 0; at < text.length; at += size) said.push(reply.delta(text.slice(at, at + size)));
  return said.filter(Boolean);
}
const REPLIES = {
  prose:
    "The build passes on all three machines. It took 3.5 minutes, i.e. half of before! " +
    "Dr. Lee asked for a second run?  That one is still open… Nothing else is.",
  short: "Yes.",
  "no end of a sentence": "One line without any end but with quite a lot of words in it",
  "several paragraphs":
    "First things first.\n\nThe second paragraph is longer than the first.\nBye.",
  code: "Run this command in the project folder:\n\n```sh\nnpm test. Then wait.\n\n# done\n```\n\nIt prints a report. Send it to me.",
  "code without a blank line":
    "Run it. Like this:\n~~~\n```\nnpm test\n```\n~~~\nThen you are done with it.",
  "code that never ends":
    "Here is the file that you asked for.\n\n```ts\nconst a = 1;\nconst b = 2. ",
  "code in a list":
    "1. Install it first. Then:\n\n    ```sh\n    npm i. Go.\n\n    npm t\n    ```\n\n2. Run the whole thing again.",
  "a paragraph in a list":
    "1. The first step takes a while.\n\n    It is `npm. i` and **then. some** more. Wait.\n\n2. Go on.",
  formatted:
    "**Done. All of it.** The *second. part* is `a.b c. d` and __the third. one__ is ~~gone. now~~ fine. " +
    "See [the docs. here](https://example.com/a_b) for more. A snake_case word. The end.",
  "open emphasis":
    "This costs 5 * 3 euros in total. It is a lot of money. Or 2 * 7 euros. Who knows. Bye now.",
  list: "Here is what I found in the logs today:\n- The first test fails. It is slow\n- **The second. one** passes\n* The third one is `x. y` new\n\nWhat now?",
  "lines that only look like a list":
    "The new price is *much higher than I had expected. It is\n2. 5 times* the old one. That is `a lot.\n    - And. more` of it. Bye.",
  "a blank line in HTML":
    "<script>\n\n</script>\nThis is a longer *first sentence with words. And* more. Fine.",
  headings:
    "# The plan for today\nWe start with the tests. Then the docs.\n## And then\nWe rest for a while.",
  table:
    "The numbers of this week. And more:\n\n| Day | Runs |\n| --- | --- |\n| Mon. x | 3 |\n\nThat is all. For now.",
  references:
    "The sky is blue on most days of the year [1]. It is red at night [the. sea][2].\n\nThat is all.\n\n[1]: https://example.com/a\n[2]: https://example.com/b",
  "links and entities":
    "Look at https://example.com/a. It is about R&amp;D. A < b. An image: ![a. b](c.png) here. Done.",
  "other languages":
    "これは最初の文です。二番目の文はもう少し長くて、早く話せるようになります。終わり。Und jetzt etwas auf Deutsch. Schluss.",
};

describe("StreamedReply", () => {
  it.each(Object.entries(REPLIES))("says all of the reply once: %s", (_name, text) => {
    for (const size of [1, 2, 3, 7, 40, 1000]) {
      const reply = new StreamedReply();
      const said = [...stream(reply, text, size), reply.complete(text)].filter(Boolean);
      expect(said.join("").replace(/\s/g, "")).toBe(speechText(text).replace(/\s/g, ""));
    }
  });

  it("starts with the first sentences, and not with very short ones", () => {
    const reply = new StreamedReply();
    expect(reply.delta("Sure. I looked at the build of last night. It")).toBe(
      "Sure. I looked at the build of last night.",
    );
    expect(reply.delta(" failed. The disk of the server")).toBe("");
    expect(reply.delta(" was full since Monday. ")).toBe(
      "It failed. The disk of the server was full since Monday.",
    );
    expect(
      reply.complete(
        "Sure. I looked at the build of last night. It failed. The disk of the server was full since Monday. Sorry.",
      ),
    ).toBe("Sorry.");
  });

  it("does not say what later text can still change", () => {
    const reply = new StreamedReply();
    expect(stream(reply, "**This sentence is long enough to be said. But it", 1)).toEqual([]);
    expect(stream(reply, " is still open** and here it is closed. So", 1)).toEqual([
      "This sentence is long enough to be said. But it is still open and here it is closed.",
    ]);
    expect(stream(reply, "\n```\nThis is code, and it is not read. No.\n", 1)).toEqual([]);
  });

  describe("remarks between steps", () => {
    const REMARK = "I will look at the logs first.";
    const REPLY = "The disk was full. I made some room.";

    it("says each one when Hermes closes it, and the reply once", () => {
      const reply = new StreamedReply();
      expect(stream(reply, REMARK)).toEqual([]);
      expect(reply.delta(null)).toBe(REMARK);
      expect(reply.interim(REMARK)).toBe("");
      stream(reply, "Now the disk.");
      expect(reply.interim("Now the disk.")).toBe("Now the disk.");
      expect(stream(reply, REPLY)).toEqual([]);
      expect(reply.complete(REPLY)).toBe(REPLY);
    });

    it("says a remark that was not streamed, or only in part", () => {
      const reply = new StreamedReply();
      expect(reply.interim(REMARK)).toBe(REMARK);
      stream(reply, "Now the");
      expect(reply.delta(null)).toBe("Now the");
      expect(reply.interim("Now the disk.")).toBe("disk.");
      expect(reply.interim("Almost.")).toBe("Almost.");
      expect(reply.complete(REPLY)).toBe(REPLY);
    });

    it("does not repeat a reply that was a remark before", () => {
      let reply = new StreamedReply();
      stream(reply, REPLY);
      expect(reply.interim(REPLY)).toBe(REPLY);
      expect(reply.complete(REPLY)).toBe("");

      reply = new StreamedReply();
      reply.interim(REPLY);
      reply.interim("The checks pass too.");
      expect(reply.complete(REPLY, true)).toBe("");
    });

    it("finds the reply after a remark that Hermes did not close", () => {
      const remark = "I will look at all of the logs of last night first.";
      let reply = new StreamedReply();
      expect(stream(reply, `${remark} ${REPLY} Bye`).join(" ")).toBe(`${remark}`);
      expect(reply.complete(`${REPLY} Bye`)).toBe(`${REPLY} Bye`);

      reply = new StreamedReply();
      expect(stream(reply, `${remark}\n\n${REPLY} It is fine again. Bye`).join(" ")).toBe(
        `${remark} ${REPLY} It is fine again.`,
      );
      expect(reply.complete(`${REPLY} It is fine again. Bye`)).toBe("Bye");
    });

    it("goes on with a reply that comes in several pieces", () => {
      const reply = new StreamedReply();
      stream(reply, "The first half of it");
      expect(reply.delta(null)).toBe("The first half of it");
      stream(reply, "and the second.");
      expect(reply.complete("The first half of it and the second.")).toBe("and the second.");
    });
  });

  describe("a reply that ends in another way", () => {
    const START = "The backup of last night is complete. It has 214 files. ";

    it("says that it has changed, and goes on where it differs", () => {
      const reply = new StreamedReply();
      stream(reply, `${START}None of the files in it is broken or missing. `);
      expect(reply.complete(`${START}One of the files is broken.`)).toBe(
        "Hermes has changed this reply. One of the files is broken.",
      );
    });

    it("does not start in the middle of a word", () => {
      const reply = new StreamedReply();
      stream(reply, "This time I have read the whole of the file. Then");
      const text = "This time I have read the whole of the file.txt and then stopped there.";
      expect(reply.complete(text)).toBe(`Hermes has changed this reply. ${text}`);
    });

    it("says all of a reply that has nothing in common with it", () => {
      const reply = new StreamedReply();
      stream(reply, START);
      expect(reply.complete("This reply is not available.")).toBe(
        "Hermes has changed this reply. This reply is not available.",
      );
    });

    it("says so when a part is gone", () => {
      const reply = new StreamedReply();
      stream(reply, START);
      expect(reply.complete("The backup of last night is complete.")).toBe(
        "Hermes has changed this reply.",
      );
    });

    it("says only the new text when nothing was said yet", () => {
      const reply = new StreamedReply();
      stream(reply, "The backup");
      expect(reply.complete("This reply is not available.")).toBe("This reply is not available.");
    });

    it("says the rest when Hermes sends no text at the end", () => {
      const reply = new StreamedReply();
      stream(reply, `${START}That is`);
      expect(reply.complete("")).toBe("That is");
    });
  });
});

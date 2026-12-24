export type CodePart = { text: string; kind: "plain" | "keyword" | "string" | "number" };

const SPLIT =
  /(\b(?:const|let|var|function|return|if|else|class|import|from|def|for|while|true|false|null|None)\b|"[^"\n]*"|'[^'\n]*'|\b\d+\b)/g;
const KEYWORD =
  /^(const|let|var|function|return|if|else|class|import|from|def|for|while|true|false|null|None)$/;

/** Splits code into as few coloured parts as possible: each part becomes a text element of its own. */
export function codeParts(code: string): CodePart[] {
  const parts: CodePart[] = [];
  for (const text of code.split(SPLIT)) {
    if (!text) continue;
    const last = parts.at(-1);
    // Spaces show no colour, so they join the part before them.
    const kind =
      last && !text.trim()
        ? last.kind
        : KEYWORD.test(text)
          ? "keyword"
          : /^['"]/.test(text)
            ? "string"
            : /^\d/.test(text)
              ? "number"
              : "plain";
    if (last?.kind === kind) last.text += text;
    else parts.push({ text, kind });
  }
  return parts;
}

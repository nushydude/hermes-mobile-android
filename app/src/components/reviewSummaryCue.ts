export interface ReviewSummaryEntry {
  id: string;
  text: string;
}

export interface ReviewCueSummary {
  /** Compact single-line summary shown while the cue is collapsed. */
  label: string;
  /** True when at least one skill update was identified in the summaries. */
  hasSkillUpdate: boolean;
  /** Unique skill names extracted in order of first appearance. */
  skills: string[];
  /** Cleaned detail lines retaining each entry's original id for individual dismissal. */
  items: ReviewSummaryEntry[];
}

const LEADING_EMOJI_RE = /^(?:[\u{1F4BE}\u{2728}\u{1F50D}\u{1F4DD}\uFE0F]+\s*)+/u;
const REVIEW_PREFIX_RE = /^(?:self-improvement\s+review|turn\s+review)\s*:\s*/i;
const SKILL_CLAUSE_RE =
  /\bSkill\s+['"`]([^'"`]+)['"`](?:\s+(?:patched|updated|created|edited|saved|refined|modified))?/gi;

/** Strip noisy status prefixes while preserving the underlying review message. */
export function cleanReviewText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const withoutEmoji = trimmed.replace(LEADING_EMOJI_RE, "").trim();
  const withoutPrefix = withoutEmoji.replace(REVIEW_PREFIX_RE, "").trim();
  return withoutPrefix || withoutEmoji || trimmed;
}

function addUnique(target: string[], seen: Set<string>, value: string): void {
  const normalized = value.trim();
  if (!normalized || seen.has(normalized)) return;
  seen.add(normalized);
  target.push(normalized);
}

/** Collapse one or more turn-review summaries into a single quiet status cue. */
export function summarizeReviewCue(
  reviewSummaries?: readonly ReviewSummaryEntry[] | null,
): ReviewCueSummary | null {
  if (!reviewSummaries?.length) return null;

  const items: ReviewSummaryEntry[] = [];
  const skills: string[] = [];
  const seenSkills = new Set<string>();
  const otherNotes: string[] = [];
  const seenNotes = new Set<string>();

  for (const entry of reviewSummaries) {
    const cleaned = cleanReviewText(entry.text);
    if (!cleaned) continue;
    items.push({ id: entry.id, text: cleaned });

    for (const segment of cleaned.split(/[·\n]+/)) {
      const piece = segment.trim();
      if (!piece) continue;

      SKILL_CLAUSE_RE.lastIndex = 0;
      let matchedSkill = false;
      const remainder = piece
        .replace(SKILL_CLAUSE_RE, (_full, name: string) => {
          matchedSkill = true;
          addUnique(skills, seenSkills, name);
          return "";
        })
        .replace(/^[\s:,\-;]+|[\s:,\-;]+$/g, "")
        .trim();

      if (!matchedSkill) {
        addUnique(otherNotes, seenNotes, piece);
      } else if (remainder) {
        addUnique(otherNotes, seenNotes, remainder);
      }
    }
  }

  if (items.length === 0) return null;

  let label: string;
  if (skills.length === 1 && otherNotes.length === 0) {
    label = `Skill updated: ${skills[0]}`;
  } else if (skills.length > 1 && otherNotes.length === 0) {
    label = `${skills.length} skills updated`;
  } else if (skills.length === 1) {
    label = `Skill updated: ${skills[0]} (+${otherNotes.length})`;
  } else if (skills.length > 1) {
    label = `${skills.length} skills updated (+${otherNotes.length})`;
  } else if (otherNotes.length === 1) {
    label = otherNotes[0];
  } else {
    label = `${otherNotes.length} review notes`;
  }

  return {
    label,
    hasSkillUpdate: skills.length > 0,
    skills,
    items,
  };
}

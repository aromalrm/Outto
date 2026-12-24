/**
 * `[instruction]` spans inside a template: Claude writes just those parts for each lead,
 * everything else is sent word for word. "Hi {{first_name}}, [one line about their latest post]. Worth a chat?"
 */

const SPAN = /\[([^\[\]\n]{2,300})\]/g;

export function instructionSpans(text: string) {
  return [...text.matchAll(SPAN)].map((m) => m[1].trim());
}

export const hasInstructions = (text: string) => instructionSpans(text).length > 0;

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** The template's fixed wording, in order, between the instruction spans. */
export function fixedParts(template: string) {
  return template
    .split(SPAN)
    .filter((_, i) => i % 2 === 0)
    .map(norm)
    .filter(Boolean);
}

/**
 * True when Claude's message keeps every fixed part of the template, in order, and fills every span.
 * Spacing and letter case may differ (a filled span can start a sentence).
 */
export function fillMatches(template: string, output: string) {
  if (hasInstructions(output)) return false;
  const out = norm(output);
  let at = 0;
  for (const part of fixedParts(template)) {
    const i = out.indexOf(part, at);
    if (i < 0) return false;
    at = i + part.length;
  }
  return true;
}

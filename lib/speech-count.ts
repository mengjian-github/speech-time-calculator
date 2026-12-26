// One place decides how many words a calculation is based on.
//
// The count is never taken from a prefill or an example: the text a visitor
// types or pastes is the count until they type one into the manual word-count
// field. A manual count that matches the pasted count is not an override (the
// example writes that value in), and a manual count left set beside a
// different script stays a deliberate choice the visitor can take back with
// "Use pasted count" or by clearing the field.

/** How many words the text holds. */
export function countWords(text: string): number {
  return (text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

/** The number a visitor types into the word-count field, or null when it is
 * empty. Blanks and text the field cannot hold never become a count. */
export function manualWords(value: string): number | null {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The word count a calculation uses: the script's own words, overridden only
 * by a word count the visitor typed in (which equals the pasted count only
 * when the visitor's own script holds that many words). */
export function effectiveWords(text: string, manual: string): number {
  const pasted = countWords(text);
  const typed = manualWords(manual);
  if (typed !== null && typed !== pasted) return typed;
  return pasted;
}

/** Which input the count comes from, for the source line under the field. */
export function countSource(text: string, manual: string): "pasted" | "manual" {
  const pasted = countWords(text);
  const typed = manualWords(manual);
  return typed !== null && typed !== pasted ? "manual" : "pasted";
}

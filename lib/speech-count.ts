// One place decides how many words a calculation is based on.
//
// The count is never taken from a prefill or an example: the text a visitor
// types or pastes is the count until they type one into the manual word-count
// field. Any number the visitor types there is a real manual override — the
// accepted contract expects 300 typed beside a 35-word script to calculate
// 300 — and it stays a deliberate choice the visitor can take back with
// "Use pasted count" or by clearing the field. Nothing ever pre-fills the
// field, so a manual count can only come from the visitor.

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
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** The word count a calculation uses: the script's own words, overridden by
 * any positive whole number the visitor typed into the manual word-count
 * field, even one equal to the script's own count. */
export function effectiveWords(text: string, manual: string): number {
  const typed = manualWords(manual);
  return typed !== null ? typed : countWords(text);
}

/** Which input the count comes from, for the source line under the field. */
export function countSource(text: string, manual: string): "pasted" | "manual" {
  return manualWords(manual) !== null ? "manual" : "pasted";
}

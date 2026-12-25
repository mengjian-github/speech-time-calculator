# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
_(none yet)_

## Open issues
_(none yet)_

## Lessons
- 2026-12-25 · Adding a route to lib/site-config.json requires a matching component entry in components/native/registry.tsx (nativeRoutes), or static export fails on /[...path]. — why: PageRenderer resolves non-home routes through nativeRoutes; without an entry, the export of /how-many-words-is-a-5-minute-speech/ threw an error during npm run build. (from run_9ef29b5a-412)
- 2026-12-25 · Shortening content/*.json sections to fix home page-length findings fails frozen_copy_cut in run_build_check. — why: Approved copy cannot be cut or merged; folding depth sections into collapsed <details> kept full copy while reducing measured home height from 10588px to 2524px. (from run_993ba597-ea3)

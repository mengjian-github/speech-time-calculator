# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-26 · Speech Time Calculator's first screen is led by a large script input as the dominant element, with mode switching kept readable at equal heights, short numeric settings (word count, speaking rate, pauses) aligned into 2- — owner's words: "首页桌面单列超宽小字段导致主操作沉底。保留当前色板与清晰主标题，大的脚本输入占主体，模式切换保持可读等高，桌面把短数值设置（词数、语速、停顿）对齐成2或3列，相关说明就近，手机按一列或足宽两列，用合理内边距。收紧不必要空行，让计算按钮和示例入口彼此留白且首屏易找。" — examples, not rules: 大的脚本输入占主体; 5-Minute Speech Words 竖排 — why: The desktop single-column layout made short fields stretch too wide and sink the main action below the fold. (from owner)

## Never do
_(none yet)_

## Product decisions
_(none yet)_

## Open issues
- 2026-12-28 · QA keeps finding: commerce:google-sign-in: Sign in with Google did not reach Google (at /); the click received HTTP 302 from the sign-in start route; the separate /api/auth/google/start probe said status 200 — why: it blocked 3 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 3×] (from run_14f66a40-1fe-infra-qa)
- 2026-12-26 · QA keeps finding: route-1:jtbd-e2e-failed:calculate:speech-time-calculator:tool-default-input-error:speech-time-calculator:the example the tool opens with (wpm, pause-seconds) ends in an error on the first click; make th — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_a52ac79d-418-infra-qa)
- 2026-12-26 · QA keeps finding: build-gate:/:tool-sample-regressed:speech-time-calculator/pause-added: the previous version passed this acceptance sample and this build fails it (contains: expected output to include 02:15; saw: Estima — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_eb482df0-0e4-infra-qa)

## Lessons
- 2026-12-25 · Adding a route to lib/site-config.json requires a matching component entry in components/native/registry.tsx (nativeRoutes), or static export fails on /[...path]. — why: PageRenderer resolves non-home routes through nativeRoutes; without an entry, the export of /how-many-words-is-a-5-minute-speech/ threw an error during npm run build. (from run_9ef29b5a-412)
- 2026-12-25 · Shortening content/*.json sections to fix home page-length findings fails frozen_copy_cut in run_build_check. — why: Approved copy cannot be cut or merged; folding depth sections into collapsed <details> kept full copy while reducing measured home height from 10588px to 2524px. (from run_993ba597-ea3)

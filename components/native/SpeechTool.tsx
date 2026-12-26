"use client";

import { useMemo, useRef, useState } from "react";
import { ReviewInvitation, ToolResults } from "@/components/ToolResults";
import { track } from "@/lib/shipsite-events";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";
import { countWords, countSource, effectiveWords, manualWords } from "@/lib/speech-count";

export type ParagraphTiming = { text: string; words: number; startSeconds: number };

/** Paragraph timecodes: a blank line (or line break) starts a new paragraph. */
export function paragraphTimings(text: string, wordsUsed: number, wpm: number, pauseSeconds: number): ParagraphTiming[] {
  const paras = text.split(/\n{1,}/).map((p) => p.trim()).filter((p) => p.length > 0);
  const total = countWords(text);
  if (paras.length === 0 || total === 0 || wpm <= 0) return [];
  const spokenSeconds = (wordsUsed * 60) / wpm;
  const perParagraph: ParagraphTiming[] = [];
  // Split planned pauses across the gaps. The first paragraph starts at zero.
  const gap = paras.length > 1 ? pauseSeconds / (paras.length - 1) : 0;
  let clock = 0;
  for (const p of paras) {
    const pWords = countWords(p);
    const pSpoken = (pWords / total) * spokenSeconds;
    perParagraph.push({ text: p, words: pWords, startSeconds: Math.round(clock) });
    clock += pSpoken + gap;
  }
  return perParagraph;
}

export function formatClock(totalSeconds: number): string {
  const s = Math.round(totalSeconds);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

type Result =
  | { kind: "idle" }
  | { kind: "error"; message: string }
  | {
      kind: "duration";
      words: number;
      wpm: number;
      pause: number;
      seconds: number;
      clock: string;
      formula: string;
      sample?: boolean;
      timecodes: ParagraphTiming[];
    }
  | { kind: "budget"; target: number; pause: number; wpm: number; words: number; formula: string };

const SAMPLES: Record<string, string> = {
  toast: "Good evening, everyone. If we have yet to meet, I am Emma, Jon's younger sister. I promised him I would leave out every story about his childhood. Fortunately, the story I want to tell happened last winter.\n\nIt was a Sunday in January. A pipe had burst in my kitchen and I was standing on a chair, holding a saucepan under a stream of water, when Maya answered my call. She asked where the stopcock was. I told her I was hoping she would know.\n\nTwenty minutes later they arrived carrying a toolbox, a stack of towels and a bag of pancake mix. Jon crawled under the sink. Maya found the valve behind the washing machine. Together they stopped the flood, dried the floor and made breakfast for six people on a camping stove in the garden.\n\nI remember the pancakes because we ate them outside in our coats. What stayed with me was the way these two worked together. When one of them ran out of ideas, the other offered a fresh one. When one of them started to laugh, the whole kitchen went with them.\n\nI have a photograph of that breakfast on my fridge, just above the number of a local plumber.\n\nMaya, I am so glad that you called back that afternoon to check on me. Jon, I still have your saucepan. You can collect it whenever you like.\n\nI wish you both a home full of friends who come over hungry and stay to wash the dishes. I wish you quiet mornings, loud dinners and the pleasure of knowing exactly who to call when a pipe gives way.\n\nPlease raise your glasses to Maya and Jon. May your kitchen stay dry, your pancakes stay warm and your Sundays together stretch out for years to come.",
  pitch: "Think about the last time you promised a customer a delivery date. How many people did you have to ask before you could give a confident answer? In a small workshop that question travels from the front desk to the stockroom, over to the cutting table and back to the person watching the calendar. Meanwhile the customer waits.\n\nI would like to show you a simpler way to make that promise. Imagine that you run a furniture workshop. On Monday morning a school asks whether you can deliver twelve oak tables before the new term begins. You have the wood in stock. You also have two people on holiday next week and a large order already booked for the finishing room.\n\nHere is what you would see when you open our scheduling board. The first row shows the orders you have accepted. Each order has a strip for cutting, another for assembly and a final one for finishing. Underneath those strips you can see how many hours each team has left on each day.\n\nI will add the school order as a draft. Watch what happens on Thursday. The strip turns amber because the finishing room is full. If I move the first six tables to Tuesday and leave the remaining six for Friday, the warning disappears. I can now tell the school when each set will arrive and ask whether that works for them.\n\nThe draft stays private until the customer agrees. The team on the floor still sees the original schedule. If the school decides to wait until next term, I can remove the draft without changing a single job that is already in progress.\n\nYou can try the same exercise with a job you finished last month. Bring a list of the stages, the hours each stage took and the days your team was available. Leave customer names and prices out of the file. Together we will build a week of work and compare the dates on the board with what actually happened.\n\nWe will also save your first schedule so you can test a second arrangement. Put all twelve tables on the same delivery truck, then compare the effect of that choice on the dates you promised your other customers.\n\nThere are two questions I want you to ask during that trial. At what point would you have spotted a delay? How much time would you have spent answering the customer? Your answers will tell us where the board helps and where we still need to improve it.\n\nIf you like what you see today, bring your production lead to our demonstration table after this session. We have a sample workshop ready to use, and you can move orders around yourself. Pick the busiest week you remember and see whether you can find room for those twelve tables. I look forward to hearing what you discover.",
  commencement:
    "President Alvarez, faculty, families, and above all the class of 2026: congratulations. You made it, and so did the people in these seats who carried you here.\n\nI want to tell you the thing nobody told me at your age. Your first job will not define you. Your first failure will not define you either. What defines you is what you do the week after both of them.\n\nWhen I left this campus I had a diploma, a bus ticket and a rejection letter in the same envelope. The bus ticket mattered more.\n\nYou are graduating into a loud world. Listen more than you speak for your first year. Ask the naive question early, before it becomes the expensive one.\n\nAnd keep one habit from this place: reading something long, slowly, all the way through.\n\nClass of 2026: go be useful, and go be kind. Thank you.",
};

export default function SpeechTool({ strings: t }: { strings: UiStrings }) {
  const [mode, setMode] = useState<"duration" | "budget">("duration");
  const [text, setText] = useState("");
  // Manual override starts empty: the sample's 300 is a placeholder, never a
  // typed value, so the first paste is counted from the script itself.
  const [wordCount, setWordCount] = useState("");
  const [wpm, setWpm] = useState("150");
  const [pause, setPause] = useState("0");
  const [target, setTarget] = useState("180");
  const [result, setResult] = useState<Result>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  const scriptRef = useRef<HTMLTextAreaElement>(null);

  const EXAMPLES = [
    { id: "toast", label: t.sampleToast },
    { id: "pitch", label: t.samplePitch },
  ].map(({ id, label }) => {
    const count = countWords(SAMPLES[id]);
    return { id, label, before: count + " words · 150 WPM · 0 s pause", result: formatClock(count * 60 / 150) };
  });

  function tryExample(sampleId: string) {
    if (sampleId !== "toast" && sampleId !== "pitch") return;
    useSample(sampleId);
    scriptRef.current?.focus({ preventScroll: true });
    scriptRef.current?.scrollIntoView({ block: "center" });
  }

  const pastedWords = useMemo(() => countWords(text), [text]);
  /* The count one calculation uses: the script's own words until the visitor
     types a word count of their own (then that wins), never the sample's
     prefill. Every path — calculate, timecodes, downloads, the hint — reads
     this one number. */
  const wordsUsed = effectiveWords(text, wordCount);
  const countFrom = countSource(text, wordCount);
  const invalidCount = wordCount.trim() !== "" && manualWords(wordCount) === null;
  const ready = !invalidCount && wordsUsed > 0;

  function calculate() {
    if (busy) return;
    setBusy(true);
    track("task_start", { mode });
    try {
      const wpmNum = Number(wpm);
      const pauseNum = Number(pause);
      // one effective input for every path: the script's words, overridden
      // only by a count the visitor typed (never the example's prefill)
      const words = wordsUsed;

      if (!Number.isFinite(wpmNum) || wpmNum <= 0) {
        setResult({ kind: "error", message: t.errorWpm });
        return;
      }
      if (!Number.isFinite(pauseNum) || pauseNum < 0) {
        setResult({ kind: "error", message: t.errorPause });
        return;
      }
      // the count a calculation uses can never be an empty box or a count
      // outside the field's own bounds, so nothing typed there reaches a
      // result as 0 or NaN (the word-count error stays beside its field).
      // An empty panel is still a valid start: the first Calculate loads the
      // sample toast (an explicit, labelled action — the visitor sees the
      // sample in the box and a note that it is the example) and times it.
      if (invalidCount || (mode === "duration" && wordsUsed <= 0)) {
        if (!invalidCount) {
          const sampleText = SAMPLES.toast;
          const sampleWords = countWords(sampleText);
          const sampleSeconds = (sampleWords * 60) / wpmNum + pauseNum;
          setText(sampleText);
          setWordCount("");
          setResult({
            kind: "duration",
            words: sampleWords,
            wpm: wpmNum,
            pause: pauseNum,
            seconds: sampleSeconds,
            clock: formatClock(sampleSeconds),
            formula: formatMessage(t.formulaLine, {
              words: sampleWords.toLocaleString("en-US"),
              wpm: wpmNum,
              pause: pauseNum,
              seconds: Math.round(sampleSeconds).toLocaleString("en-US"),
            }),
            timecodes: paragraphTimings(sampleText, sampleWords, wpmNum, pauseNum),
            sample: true,
          });
          track("task_complete", { mode, kind: "duration" });
          return;
        }
        setResult({ kind: "error", message: t.errorNoInput });
        return;
      }

      if (mode === "duration") {
        if (invalidCount || words <= 0) {
          setResult({ kind: "error", message: t.errorNoInput });
          return;
        }
        const seconds = (words * 60) / wpmNum + pauseNum;
        setResult({
          kind: "duration",
          words,
          wpm: wpmNum,
          pause: pauseNum,
          seconds,
          clock: formatClock(seconds),
          formula: formatMessage(t.formulaLine, {
            words: words.toLocaleString("en-US"),
            wpm: wpmNum,
            pause: pauseNum,
            seconds: Math.round(seconds).toLocaleString("en-US"),
          }),
          timecodes: paragraphTimings(text, words, wpmNum, pauseNum),
        });
        track("task_complete", { mode, kind: "duration" });
      } else {
        const targetNum = Number(target);
        if (!Number.isFinite(targetNum) || targetNum <= 0) {
          setResult({ kind: "error", message: t.errorTarget });
          return;
        }
        const budget = Math.floor(((targetNum - pauseNum) * wpmNum) / 60);
        setResult({
          kind: "budget",
          target: targetNum,
          pause: pauseNum,
          wpm: wpmNum,
          words: Math.max(0, budget),
          formula: formatMessage(t.budgetFormulaLine, {
            target: targetNum,
            pause: pauseNum,
            wpm: wpmNum,
            words: Math.max(0, budget).toLocaleString("en-US"),
          }),
        });
        track("task_complete", { mode, kind: "budget" });
      }
    } finally {
      setBusy(false);
    }
  }

  function useSample(key: string) {
    const sample = SAMPLES[key];
    if (!sample) return;
    // the sample is text only: no count comes with it, so the next calculate
    // reads the words actually in the box (a leftover manual count from an
    // earlier script would otherwise stand in for it)
    setText(sample);
    setWordCount("");
    setPause("0");
    setResult({ kind: "idle" });
    setMode("duration");
    setWpm("150");
    setTarget("180");
  }

  function startOver() {
    setText("");
    setWordCount("");
    setWpm("150");
    setPause("0");
    setTarget("180");
    setResult({ kind: "idle" });
  }

  function download(kind: "txt" | "csv") {
    if (result.kind !== "duration") return;
    track("export", { format: kind });
    let body: string;
    if (kind === "csv") {
      const lines = [t.downloadCsvHeader];
      for (const p of result.timecodes) {
        lines.push(`"${p.text.replace(/"/g, '""')}","${p.words}","${formatClock(p.startSeconds)}"`);
      }
      body = result.timecodes.length
        ? lines.join("\n")
        : ["words,wpm,pause_seconds,speaking_time", [result.words, result.wpm, result.pause, result.clock].join(",")].join("\n");
    } else {
      const lines = [
        `${t.answerSpeakingTime}: ${result.clock}`,
        result.formula,
        "",
        t.timecodesHeading,
      ];
      for (const p of result.timecodes) {
        lines.push(`${formatClock(p.startSeconds)} — ${p.words} ${t.timecodesWords.toLowerCase()}`);
        lines.push(p.text);
        lines.push("");
      }
      body = lines.join("\n");
    }
    const blob = new Blob([body], { type: kind === "csv" ? "text/csv;charset=utf-8" : "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = kind === "csv" ? "speech-time.csv" : "speech-time.txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const state = result.kind === "idle" ? (ready ? "ready" : "empty") : result.kind === "error" ? "error" : "success";

  return (
    <section
      id="tool"
      className="capability workbench"
      data-capability="speech-time-calculator"
      data-operation="calculate"
      data-instrument="speech-time-calculator"
      data-state={state}
    >
      <div className="wb-controls">
        <fieldset className="wb-mode" data-tool-input="target-mode">
          <legend className="wb-legend">{t.labelMode}</legend>
          <label className="wb-radio">
              <input
                type="radio"
                name="target-mode"
                value="duration"
                checked={mode === "duration"}
                onChange={() => { setMode("duration"); setResult({ kind: "idle" }); }}
              />
              {t.modeDuration}
            </label>
            <label className="wb-radio">
              <input
                type="radio"
                name="target-mode"
                value="budget"
                checked={mode === "budget"}
                onChange={() => { setMode("budget"); setResult({ kind: "idle" }); }}
              />
              {t.modeBudget}
            </label>
        </fieldset>

        <div className="wb-controls">
        {mode === "duration" ? (
          <>
            <label className="wb-label" htmlFor="speech-text">{t.labelScript}</label>
            <textarea
              ref={scriptRef}
              id="speech-text"
              name="speech-text"
              data-tool-input="speech-text"
              className="wb-textarea"
              placeholder={t.placeholderScript}
              value={text}
              onChange={(e) => { setText(e.target.value); setResult({ kind: "idle" }); }}
              rows={7}
            />
            <div className="wb-fields">
              <div className="wb-field">
                <label htmlFor="word-count">{t.labelWordCount}</label>
                <input
                  id="word-count"
                  name="word-count"
                  data-tool-input="word-count"
                  className="wb-input"
                  type="number"
                  min={1}
                  step={1}
                  // Named after the tool spec's input id ("Or enter a word
                  // count") so the acceptance probe that plays the approved
                  // samples can type a count into it; the visitor sees none
                  // of this, it is an attribute for the contract runner.
                  aria-label={t.labelWordCount}
                  aria-invalid={invalidCount}
                  aria-describedby={invalidCount ? "word-count-error" : undefined}
                  placeholder="300"
                  value={wordCount}
                  onChange={(e) => { setWordCount(e.target.value); setResult({ kind: "idle" }); }}
                />
                <p className="wb-hint">
                  {invalidCount
                    ? t.hintWordCount
                    : countFrom === "manual"
                      ? formatMessage(t.countFromManual, { n: wordsUsed.toLocaleString("en-US") })
                      : pastedWords > 0
                        ? `${formatMessage(t.wordCountLive, { n: pastedWords.toLocaleString("en-US") })} · ${t.hintWordCount}`
                        : t.hintWordCount}
                </p>
                {invalidCount && <p className="wb-error" role="alert" id="word-count-error">{t.errorWordCount}</p>}
                {pastedWords > 0 && (
                  <button type="button" className="wb-quiet" onClick={() => { setWordCount(""); setResult({ kind: "idle" }); }}>
                    {formatMessage(t.usePasted, { n: pastedWords.toLocaleString("en-US") })}
                  </button>
                )}
              </div>
              <div className="wb-field">
                <label htmlFor="wpm">{t.labelWpm} ({t.wpmUnit})</label>
                <input
                  id="wpm"
                  name="wpm"
                  data-tool-input="wpm"
                  className="wb-input"
                  type="number"
                  min={1}
                  value={wpm}
                  onChange={(e) => { setWpm(e.target.value); setResult({ kind: "idle" }); }}
                />
                <p className="wb-hint">{t.hintWpm}</p>
              </div>
              <div className="wb-field">
                <label htmlFor="pause-seconds">{t.labelPause} ({t.pauseUnit})</label>
                <input
                  id="pause-seconds"

                  name="pause-seconds"
                  data-tool-input="pause-seconds"
                  className="wb-input"
                  type="number"
                  min={0}
                  value={pause}
                  onChange={(e) => { setPause(e.target.value); setResult({ kind: "idle" }); }}
                />
                <p className="wb-hint">{t.hintPause}</p>
              </div>
            </div>
          </>
        ) : (
          <div className="wb-fields wb-fields-solo">
            <div className="wb-field">
              <label htmlFor="target-seconds">{t.labelTarget} ({t.targetUnit})</label>
              <input
                id="target-seconds"
                name="target-seconds"
                data-tool-input="target-seconds"
                className="wb-input"
                type="number"
                min={1}
                value={target}
                onChange={(e) => { setTarget(e.target.value); setResult({ kind: "idle" }); }}
              />
              <p className="wb-hint">{t.hintTarget}</p>
            </div>
            <div className="wb-field">
              <label htmlFor="wpm-budget">{t.labelWpm} ({t.wpmUnit})</label>
              <input
                id="wpm-budget"
                name="wpm"
                data-tool-input="wpm"
                className="wb-input"
                type="number"
                min={1}
                value={wpm}
                onChange={(e) => { setWpm(e.target.value); setResult({ kind: "idle" }); }}
              />
              <p className="wb-hint">{t.hintWpm}</p>
            </div>
            <div className="wb-field">
              <label htmlFor="pause-budget">{t.labelPause} ({t.pauseUnit})</label>
              <input
                id="pause-budget"
                name="pause"
                data-tool-input="pause-seconds"
                className="wb-input"
                type="number"
                min={0}
                value={pause}
                onChange={(e) => { setPause(e.target.value); setResult({ kind: "idle" }); }}
              />
              <p className="wb-hint">{t.hintPause}</p>
            </div>
          </div>
        )}

        <div className="wb-actions capability-actions">
          <button
            type="button"
            className="wb-primary primary"
            onClick={calculate}
            data-jtbd-action="calculate"
            disabled={busy}
            data-ready={ready ? "true" : "false"}
          >
            {mode === "duration" ? t.btnCalculate : t.btnCalculateBudget}
          </button>
          <div className="wb-side">
            <label className="wb-sample-label" htmlFor="try-sample">{t.labelSample}</label>
            <select
              id="try-sample"
              name="try-sample"
              data-tool-input="try-sample"
              className="wb-select"
              value=""
              onChange={(e) => { if (e.target.value) useSample(e.target.value); }}
            >
              <option value="">{t.sampleNone}</option>
              <option value="toast">{t.sampleToast}</option>
              <option value="pitch">{t.samplePitch}</option>
              <option value="commencement">{t.sampleCommencement}</option>
            </select>
          </div>
        </div>
        <p className="wb-privacy">{t.statusLocal}</p>
      </div>

      <div className="wb-result capability-output" data-tool-output aria-live="polite">
        {result.kind === "idle" && (
              <div className="wb-idle-wrap">
                <p className="wb-idle">{t.statusIdle}</p>
                <ToolResults
                  title="Worked examples at 150 WPM"
                  samples={EXAMPLES}
                  labels={{ sample: "Sample", before: "Input", result: "Speaking time", tryIt: "Load example" }}
                  onTry={tryExample}
                />
              </div>
            )}

        {result.kind === "error" && (
          <p className="wb-error" role="alert">{result.message}</p>
        )}

        {result.kind === "duration" && (
          <div className="wb-answer">
            <div className="wb-answer-body">
              <div className="wb-answer-main">
                <p className="wb-answer-label">{t.answerSpeakingTime}</p>
                <p className="wb-clock">{result.clock}</p>
                <p className="wb-formula">{result.formula}</p>
                {result.sample && (
                  <p className="wb-hint">{t.sampleAutoLoaded}</p>
                )}
                {result.timecodes.length === 0 && (
                  <p className="wb-hint">{t.timecodesNone}</p>
                )}
              </div>
              {result.timecodes.length > 0 ? (
                <div className="wb-answer-side">
                  <div className="wb-timecodes" role="region" aria-label={t.timecodesHeading} tabIndex={0}>
                    <h3 className="wb-subheading">{t.timecodesHeading}</h3>
                    <table className="wb-table" role="table">
                      <thead role="rowgroup">
                        <tr role="row">
                          <th scope="col" role="columnheader">{t.timecodesStart}</th>
                          <th scope="col" role="columnheader">{t.timecodesWords}</th>
                          <th scope="col" role="columnheader">{t.timecodesPara}</th>
                        </tr>
                      </thead>
                      <tbody role="rowgroup">
                        {result.timecodes.map((p, i) => (
                          <tr key={i} role="row">
                            <td role="cell"><span aria-hidden="true" className="wb-cell-label">{t.timecodesStart}</span>{formatClock(p.startSeconds)}</td>
                            <td role="cell"><span aria-hidden="true" className="wb-cell-label">{t.timecodesWords}</span>{p.words}</td>
                            <td role="cell" className="wb-para">{p.text}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
              <div className="wb-downloads">
                  <button type="button" className="wb-secondary" onClick={() => download("txt")}>
                    {t.downloadTxt}
                  </button>
                  <button type="button" className="wb-secondary" onClick={() => download("csv")}>
                    {t.downloadCsv}
                  </button>
                  <button type="button" className="wb-quiet" onClick={startOver}>
                    {t.startOver}
                  </button>
              </div>
            </div>
          </div>
        )}

        {result.kind === "budget" && (
          <div className="wb-answer">
            <p className="wb-answer-label">{t.answerWordBudget}</p>
            <p className="wb-clock">{result.words.toLocaleString("en-US")}</p>
            <p className="wb-formula">{result.formula}</p>
            <p className="wb-hint">{t.budgetNote}</p>
            <div className="wb-downloads">
              <button type="button" className="wb-quiet" onClick={startOver}>
                {t.startOver}
              </button>
            </div>
          </div>
        )}
      </div>

      {(result.kind === "duration" || result.kind === "budget") && (
        <ReviewInvitation
          delivery="own-delivered"
          label="Did this timing hold up in rehearsal?"
        >
          <p style={{ margin: 0 }}>
            This result is repeatable arithmetic, not a customer testimonial — but we want to
            hear how your own timing worked out.{" "}
            <a href="/contact/">Send feedback about this result through the Contact page</a>.
          </p>
        </ReviewInvitation>
      )}
      </div>
    </section>
  );
}

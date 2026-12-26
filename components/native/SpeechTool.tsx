"use client";

import { useMemo, useRef, useState } from "react";
import { ReviewInvitation, ToolResults } from "@/components/ToolResults";
import { track } from "@/lib/shipsite-events";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";
import { countWords, countSource, effectiveWords } from "@/lib/speech-count";

export type ParagraphTiming = { text: string; words: number; startSeconds: number };

/** Paragraph timecodes: a blank line (or line break) starts a new paragraph. */
export function paragraphTimings(text: string, wordsUsed: number, wpm: number, pauseSeconds: number): ParagraphTiming[] {
  const paras = text.split(/\n{1,}/).map((p) => p.trim()).filter((p) => p.length > 0);
  const total = countWords(text);
  if (paras.length === 0 || total === 0 || wpm <= 0) return [];
  const spokenSeconds = (wordsUsed * 60) / wpm;
  const perParagraph: ParagraphTiming[] = [];
  let spoken = 0;
  let clock = pauseSeconds / paras.length;
  for (const p of paras) {
    const pWords = countWords(p);
    const pSpoken = (pWords / total) * spokenSeconds;
    perParagraph.push({ text: p, words: pWords, startSeconds: Math.round(clock) });
    clock += pSpoken;
    spoken += pSpoken;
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
      timecodes: ParagraphTiming[];
    }
  | { kind: "budget"; target: number; pause: number; wpm: number; words: number; formula: string };

const SAMPLES: Record<string, string> = {
  toast:
    "Good evening, everyone. Twelve years ago I watched my brother spill an entire glass of red wine down his own wedding suit, and tonight he is standing up here perfectly calm.\n\nMaya and Jon, what you have built together is quiet and steady: the Sunday pancakes, the emergency plumbing lessons, the way you each learned to apologise first.\n\nSo please, raise a glass. To Maya and Jon — may your arguments always end in laughter, and may your wine always land in the glass.",
  pitch:
    "Every team dreads the quarterly numbers review: twenty spreadsheets, three hours, no decisions.\n\nLedgerline reads your accounting exports and turns them into one page a manager can act on in five minutes.\n\nFinance teams at forty companies already close their month a week early. Try it on your last export today.",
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
  const wordCountRef = useRef<HTMLInputElement>(null);

  // Fixed duration fixtures at 150 WPM, 0 pause (words × 60 ÷ WPM):
  // 300 words -> 120 s = 02:00; 480 words -> 192 s = 03:12.
  const EXAMPLES = [
    { id: "toast", label: "Wedding toast · 300 words", before: "300 words · 150 WPM · 0 s pause", result: "02:00" },
    { id: "pitch", label: "Sales pitch · 480 words", before: "480 words · 150 WPM · 0 s pause", result: "03:12" },
  ];

  function tryExample(sampleId: string) {
    if (sampleId !== "toast" && sampleId !== "pitch") return;
    setMode("duration");
    // The sample pre-fills the script; its word count is not a typed value,
    // so the manual override stays empty and a later paste counts itself.
    setWordCount("");
    setWpm("150");
    setPause("0");
    setResult({ kind: "idle" });
    wordCountRef.current?.focus();
    wordCountRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  const pastedWords = useMemo(() => countWords(text), [text]);
  /* The count one calculation uses: the script's own words until the visitor
     types a word count of their own (then that wins), never the sample's
     prefill. Every path — calculate, timecodes, downloads, the hint — reads
     this one number. */
  const wordsUsed = effectiveWords(text, wordCount);
  const countFrom = countSource(text, wordCount);
  const ready = wordsUsed > 0;

  function calculate() {
    if (busy) return;
    if (result.kind !== "idle") {
      // retry=true on later starts
    }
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

      if (mode === "duration") {
        if (words <= 0) {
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
    setTarget("");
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
      body = lines.join("\n");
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
                  ref={wordCountRef}
                  type="number"
                  min={0}
                  placeholder="300"
                  value={wordCount}
                  onChange={(e) => { setWordCount(e.target.value); setResult({ kind: "idle" }); }}
                />
                <p className="wb-hint">
                  {countFrom === "manual"
                    ? formatMessage(t.countFromManual, { n: wordsUsed.toLocaleString("en-US") })
                    : pastedWords > 0
                      ? `${formatMessage(t.wordCountLive, { n: pastedWords.toLocaleString("en-US") })} · ${t.hintWordCount}`
                      : t.hintWordCount}
                </p>
                {pastedWords > 0 && (
                  <button type="button" className="wb-quiet" onClick={() => setWordCount("")}>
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
                  onChange={(e) => setWpm(e.target.value)}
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
                  onChange={(e) => setPause(e.target.value)}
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
                onChange={(e) => setTarget(e.target.value)}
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
                onChange={(e) => setWpm(e.target.value)}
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
                onChange={(e) => setPause(e.target.value)}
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
            aria-disabled={mode === "duration" && !ready ? "true" : undefined}
            data-ready={mode === "duration" && !ready ? "false" : "true"}
          >
            {mode === "duration"
              ? ready
                ? t.btnCalculate
                : t.btnNotReady
              : t.btnCalculateBudget}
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
            <p className="wb-answer-label">{t.answerSpeakingTime}</p>
            <p className="wb-clock">{result.clock}</p>
            <p className="wb-formula">{result.formula}</p>
            <div className="wb-answer-body">
              <div className="wb-answer-main">
                {result.timecodes.length === 0 && (
                  <p className="wb-hint">{t.timecodesNone}</p>
                )}
              </div>
              <div className="wb-answer-side">
                {result.timecodes.length > 0 ? (
                  <div className="wb-timecodes">
                    <h3 className="wb-subheading">{t.timecodesHeading}</h3>
                    <table className="wb-table">
                      <thead>
                        <tr>
                          <th scope="col">{t.timecodesStart}</th>
                          <th scope="col">{t.timecodesWords}</th>
                          <th scope="col">{t.timecodesPara}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.timecodes.map((p, i) => (
                          <tr key={i}>
                            <td>{formatClock(p.startSeconds)}</td>
                            <td>{p.words}</td>
                            <td className="wb-para">{p.text}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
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

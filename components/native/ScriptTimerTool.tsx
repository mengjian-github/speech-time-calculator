"use client";

import { useEffect, useRef, useState } from "react";
import { formatClock, paragraphTimings } from "./SpeechTool";
import {
  countWords,
  countSource,
  effectiveWords,
  manualWords,
} from "@/lib/speech-count";
import {
  PRESET_PAUSE,
  PRESET_SCRIPT,
  PRESET_WPM,
  PRESET_WORDS,
} from "@/lib/script-timer-preset";

type Mode = "duration" | "budget";

/** "05:00" or a plain number of seconds. */
function parseSlot(value: string): number | null {
  const v = value.trim();
  const m = /^(\d{1,3}):([0-5]?\d)$/.exec(v);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && v !== "" ? n : null;
}

/** Script Timer: a whole or sectioned script timed against a fixed slot.
 *  Fully derived: every result is recalculated from the current inputs and an
 *  invalid input clears the previous output instead of keeping it. */
export default function ScriptTimerTool() {
  const [script, setScript] = useState(PRESET_SCRIPT);
  const [wpm, setWpm] = useState(String(PRESET_WPM));
  const [pause, setPause] = useState(String(PRESET_PAUSE));
  const [wordCount, setWordCount] = useState("");
  const [mode, setMode] = useState<Mode>("duration");
  const [slot, setSlot] = useState("05:00");

  // Rehearsal stopwatch
  const [running, setRunning] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const startRef = useRef(0);
  const baseRef = useRef(0);

  useEffect(() => {
    if (!running) return;
    startRef.current = Date.now();
    const timer = window.setInterval(
      () => setElapsedMs(baseRef.current + (Date.now() - startRef.current)),
      250,
    );
    return () => {
      window.clearInterval(timer);
      baseRef.current = baseRef.current + (Date.now() - startRef.current);
    };
  }, [running]);

  // Supported query string: ?wpm=&pause=&slot=&words= act as typed inputs.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const w = q.get("wpm");
    const p = q.get("pause");
    const s = q.get("slot");
    const words = q.get("words");
    if (w !== null && Number(w) > 0) setWpm(w);
    if (p !== null && Number(p) >= 0) setPause(p);
    if (s !== null && (parseSlot(s) ?? 0) > 0) setSlot(s);
    if (words !== null && manualWords(words) !== null) setWordCount(words);
  }, []);

  const pastedWords = countWords(script);
  const words = effectiveWords(script, wordCount);
  const source = countSource(script, wordCount);
  const wpmNum = Number(wpm.trim());
  const pauseNum = Number(pause.trim());
  const slotSec = parseSlot(slot);

  const rateOk = Number.isFinite(wpmNum) && wpmNum > 0;
  const pauseOk = Number.isFinite(pauseNum) && pauseNum >= 0;
  const slotOk = slotSec !== null;

  const canDuration = rateOk && pauseOk && words > 0;
  const totalSeconds = canDuration ? (words * 60) / wpmNum + pauseNum : null;
  const timecodes =
    canDuration && script.trim().length > 0
      ? paragraphTimings(script, words, wpmNum, pauseNum)
      : [];

  const canBudget = rateOk && pauseOk && slotOk && slotSec > pauseNum;
  const budget = canBudget
    ? Math.floor(((slotSec - pauseNum) * wpmNum) / 60)
    : null;

  const measured =
    !running && elapsedMs > 0 && canDuration
      ? Math.round(words / (elapsedMs / 60000))
      : null;

  function loadPreset() {
    setScript(PRESET_SCRIPT);
    setWordCount("");
    setWpm(String(PRESET_WPM));
    setPause(String(PRESET_PAUSE));
    setMode("duration");
    setSlot("05:00");
    resetStopwatch();
  }

  function startOver() {
    setScript("");
    setWordCount("");
    resetStopwatch();
  }

  function resetStopwatch() {
    setRunning(false);
    baseRef.current = 0;
    setElapsedMs(0);
  }

  function downloadTxt() {
    if (!canDuration) return;
    const lines = [
      `Script timing: ${words} words · ${wpm} words per minute · ${pause} s pauses · total ${formatClock(totalSeconds as number)}`,
      "",
    ];
    for (let i = 0; i < timecodes.length; i++) {
      const p = timecodes[i];
      lines.push(
        `${formatClock(p.startSeconds)}  ${String(i + 1).padStart(2, "0")}  ${p.words} words  ${p.text.slice(0, 72)}${p.text.length > 72 ? "…" : ""}`,
      );
    }
    const blob = new Blob([lines.join("\n")], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "script-timer-timecodes.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  const wpmError = !rateOk ? "Enter a speaking rate above zero." : "";
  const pauseError = !pauseOk ? "Pause seconds cannot be negative." : "";
  const slotError =
    mode === "budget" && !slotOk
      ? "Enter the slot as mm:ss or seconds."
      : mode === "budget" && slotOk && !canBudget
        ? "The planned pauses do not fit inside the slot, so no word budget is derived."
        : "";

  const noResult =
    mode === "duration"
      ? canDuration
        ? ""
        : words === 0 && wordCount.trim() === ""
          ? "Enter a script or a word count to see the timing."
          : rateOk && pauseOk
            ? ""
            : "The timing is not derived while the rate or pause entry is invalid."
      : canBudget
        ? ""
        : slotError || "Enter the slot to derive a word budget.";

  return (
    <section
      id="tool"
      className="doc-section"
      data-capability="script-timer"
      data-operation="calculate"
      aria-label="Script Timer"
    >
      <div className="wb-panel">
        <div className="wb-controls">
          <div className="wb-controls" data-tool-input="mode">
            <fieldset className="wb-mode">
              <legend className="wb-legend">Mode</legend>
              <label className="wb-radio">
                <input
                  type="radio"
                  name="script-timer-mode"
                  checked={mode === "duration"}
                  onChange={() => setMode("duration")}
                />
                Estimate time
              </label>
              <label className="wb-radio">
                <input
                  type="radio"
                  name="script-timer-mode"
                  checked={mode === "budget"}
                  onChange={() => setMode("budget")}
                />
                Word budget
              </label>
            </fieldset>
            <p className="wb-hint">
              Loaded example: {PRESET_WORDS} words · {PRESET_WPM} words per
              minute · {PRESET_PAUSE} s pauses ·{" "}
              <button type="button" className="wb-quiet" onClick={loadPreset}>
                Reload example
              </button>
            </p>
          </div>

          <div className="wb-field">
            <label htmlFor="script-text">
              Your script (a blank line starts a new section)
            </label>
            <textarea
              id="script-text"
              className="wb-textarea"
              data-tool-input="script"
              value={script}
              onChange={(e) => setScript(e.target.value)}
              rows={9}
              placeholder="Paste your script here. Leave a blank line between sections."
            />
            <p className="wb-hint" id="script-source" aria-live="polite">
              {source === "manual"
                ? `Using the word count you entered: ${words.toLocaleString("en-US")} words.`
                : `Using the script's own count: ${words.toLocaleString("en-US")} words.`}
            </p>
          </div>

          {mode === "duration" ? (
            <div className="wb-fields">
              <div className="wb-field">
                <label htmlFor="script-word-count">Or enter a word count</label>
                <input
                  id="script-word-count"
                  className="wb-input"
                  data-tool-input="word-count"
                  inputMode="numeric"
                  value={wordCount}
                  placeholder={String(PRESET_WORDS)}
                  onChange={(e) => setWordCount(e.target.value)}
                  aria-describedby="script-source"
                />
                {manualWords(wordCount) !== null && pastedWords > 0 && (
                  <button
                    type="button"
                    className="wb-quiet"
                    onClick={() => setWordCount("")}
                  >
                    Use pasted count ({pastedWords.toLocaleString("en-US")})
                  </button>
                )}
                {manualWords(wordCount) === null &&
                  wordCount.trim() !== "" && (
                    <p className="wb-error" role="alert">
                      Enter a whole number of words above zero, or clear the
                      field to use the script.
                    </p>
                  )}
              </div>
              <div className="wb-field">
                <label htmlFor="script-wpm">
                  Speaking rate (words per minute)
                </label>
                <input
                  id="script-wpm"
                  className="wb-input"
                  data-tool-input="wpm"
                  inputMode="numeric"
                  value={wpm}
                  onChange={(e) => setWpm(e.target.value)}
                />
                {wpmError && (
                  <p className="wb-error" role="alert">
                    {wpmError}
                  </p>
                )}
              </div>
              <div className="wb-field">
                <label htmlFor="script-pause">
                  Planned pauses (seconds, whole script)
                </label>
                <input
                  id="script-pause"
                  className="wb-input"
                  data-tool-input="pause"
                  inputMode="numeric"
                  value={pause}
                  onChange={(e) => setPause(e.target.value)}
                />
                {pauseError && (
                  <p className="wb-error" role="alert">
                    {pauseError}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="wb-fields">
              <div className="wb-field">
                <label htmlFor="script-slot">Time slot (mm:ss or seconds)</label>
                <input
                  id="script-slot"
                  className="wb-input"
                  data-tool-input="slot"
                  value={slot}
                  onChange={(e) => setSlot(e.target.value)}
                />
                {slotError && (
                  <p className="wb-error" role="alert">
                    {slotError}
                  </p>
                )}
              </div>
              <div className="wb-field">
                <label htmlFor="budget-pause">
                  Planned pauses (seconds, whole script)
                </label>
                <input
                  id="budget-pause"
                  className="wb-input"
                  data-tool-input="pause"
                  inputMode="numeric"
                  value={pause}
                  onChange={(e) => setPause(e.target.value)}
                />
                {pauseError && (
                  <p className="wb-error" role="alert">
                    {pauseError}
                  </p>
                )}
              </div>
              <div className="wb-field">
                <label htmlFor="budget-wpm">
                  Speaking rate (words per minute)
                </label>
                <input
                  id="budget-wpm"
                  className="wb-input"
                  data-tool-input="wpm"
                  inputMode="numeric"
                  value={wpm}
                  onChange={(e) => setWpm(e.target.value)}
                />
                {wpmError && (
                  <p className="wb-error" role="alert">
                    {wpmError}
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="wb-actions capability-actions">
            <button
              type="button"
              className="wb-secondary"
              onClick={downloadTxt}
              disabled={!canDuration}
            >
              Download TXT
            </button>
            <button type="button" className="wb-quiet" onClick={startOver}>
              Start over
            </button>
          </div>

          <p className="wb-privacy">
            The script stays in your browser; nothing is uploaded.
          </p>
        </div>

        <div
          className="wb-result capability-output"
          data-tool-output
          data-state={noResult ? "invalid" : "ok"}
          aria-live="polite"
        >
          {noResult ? (
            <p className="wb-error" role="alert">
              {noResult}
            </p>
          ) : mode === "duration" && totalSeconds !== null ? (
            <div className="wb-answer">
              <div className="wb-answer-body">
                <div className="wb-answer-main">
                  <p className="wb-answer-label">Estimated total time</p>
                  <p className="wb-clock">{formatClock(totalSeconds)}</p>
                  <p className="wb-formula">
                    {words.toLocaleString("en-US")} words × 60 ÷ {wpm} +{" "}
                    {pause} s = {Math.round(totalSeconds).toLocaleString("en-US")}{" "}
                    s
                  </p>
                </div>
              </div>
              {timecodes.length > 1 && (
                <div className="wb-answer-side">
                  <div
                    className="wb-timecodes"
                    role="region"
                    aria-label="Section time points"
                    tabIndex={0}
                  >
                    <h3 className="wb-subheading">Section time points</h3>
                    <table className="wb-table" role="table">
                      <thead role="rowgroup">
                        <tr>
                          <th scope="col">Section</th>
                          <th scope="col">Words</th>
                          <th scope="col">Starts at</th>
                        </tr>
                      </thead>
                      <tbody>
                        {timecodes.map((p, i) => (
                          <tr key={i}>
                            <td>
                              {i + 1}. {p.text.slice(0, 64)}
                              {p.text.length > 64 ? "…" : ""}
                            </td>
                            <td>{p.words}</td>
                            <td>{formatClock(p.startSeconds)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : budget !== null ? (
            <div className="wb-answer">
              <div className="wb-answer-body">
                <div className="wb-answer-main">
                  <p className="wb-answer-label">Word budget for the slot</p>
                  <p className="wb-clock">{budget.toLocaleString("en-US")} words</p>
                  <p className="wb-formula">
                    floor(({slotSec} − {pause}) × {wpm} ÷ 60) ={" "}
                    {budget.toLocaleString("en-US")} words
                  </p>
                </div>
              </div>
            </div>
          ) : null}

          <div className="wb-controls" role="region" aria-label="Rehearsal stopwatch">
            <h3 className="wb-subheading">Rehearsal stopwatch</h3>
            <p className="wb-clock">
              {formatClock(elapsedMs / 1000)}
            </p>
            <div className="wb-actions">
              <button
                type="button"
                className="wb-secondary"
                aria-pressed={running}
                onClick={() => {
                  if (running) {
                    setRunning(false);
                  } else {
                    setRunning(true);
                  }
                }}
                disabled={!canDuration}
              >
                {running ? "Pause" : elapsedMs > 0 ? "Resume" : "Start"}
              </button>
              <button
                type="button"
                className="wb-quiet"
                onClick={resetStopwatch}
              >
                Reset stopwatch
              </button>
            </div>
            <p className="wb-hint" aria-live="polite">
              {measured !== null
                ? `Measured pace: ${measured.toLocaleString("en-US")} words per minute versus the entered ${wpm} — ${measured < wpmNum ? "slower" : measured > wpmNum ? "faster" : "matching"} than planned.`
                : "Start the stopwatch, read one section or the whole script, then pause to compare your measured pace with the planning rate."}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

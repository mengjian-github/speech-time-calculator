"use client";

import { useEffect, useMemo, useState } from "react";

import { formatClock } from "./SpeechTool";

type Fields = { words: string; wpm: string; pause: string };

/** The home calculator's own engine, preset for script timing: a required
 *  word count, a required speaking rate and required pause seconds in.
 *  Missing or invalid inputs yield no derived run time — the previous result
 *  is replaced by the field's own error, never left standing. */
export default function ScriptTimerTool() {
  const [fields, setFields] = useState<Fields>({ words: "480", wpm: "150", pause: "20" });

  // Any supported query string prefill: /script-timer/?words=300&wpm=150&pause=15
  // replaces the preset before first paint of results.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const next = { ...fields };
    let touched = false;
    for (const key of ["words", "wpm", "pause"] as const) {
      const value = params.get(key === "wpm" ? "wpm" : key);
      if (value !== null && /^\d+$/.test(value)) {
        next[key] = value;
        touched = true;
      }
    }
    if (touched) setFields(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const parsed = useMemo(() => {
    const words = fields.words.trim() === "" ? null : Number(fields.words);
    const wpm = fields.wpm.trim() === "" ? null : Number(fields.wpm);
    const pause = fields.pause.trim() === "" ? null : Number(fields.pause);
    const bad =
      fields.words.trim() === "" || words === null || !Number.isFinite(words) || words <= 0 ||
      fields.wpm.trim() === "" || wpm === null || !Number.isFinite(wpm) || wpm <= 0 ||
      fields.pause.trim() === "" || pause === null || !Number.isFinite(pause) || pause < 0;
    if (bad) return { ok: false as const };
    return { ok: true as const, seconds: (words! * 60) / wpm! + pause! };
  }, [fields]);

  const set = (key: keyof Fields) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setFields((current) => ({ ...current, [key]: event.target.value }));

  return (
    <div className="tool-panel stage-card" data-tool="script-timer">
      <div className="st-fields">
        <div className="st-field">
          <label htmlFor="st-words">Script word count</label>
          <input
            id="st-words"
            type="number"
            inputMode="numeric"
            min={1}
            value={fields.words}
            onChange={set("words")}
          />
        </div>
        <div className="st-field">
          <label htmlFor="st-wpm">Speaking rate (WPM)</label>
          <input
            id="st-wpm"
            type="number"
            inputMode="numeric"
            min={1}
            value={fields.wpm}
            onChange={set("wpm")}
            aria-invalid={parsed.ok ? undefined : "true"}
            aria-describedby={parsed.ok ? undefined : "st-wpm-error"}
          />
          {parsed.ok ? null : (
            <p className="st-error" id="st-wpm-error" role="status">
              Enter a positive words-per-minute rate — no run time is derived without one.
            </p>
          )}
        </div>
        <div className="st-field">
          <label htmlFor="st-pause">Pause seconds</label>
          <input
            id="st-pause"
            type="number"
            inputMode="numeric"
            min={0}
            value={fields.pause}
            onChange={set("pause")}
          />
        </div>
      </div>
      <p className="st-result-label">Estimated run time</p>
      {parsed.ok ? (
        <p className="st-result" data-tool-output aria-live="polite">
          {formatClock(parsed.seconds)}
        </p>
      ) : (
        <p className="st-result st-result-empty" data-tool-output aria-live="polite">
          No run time yet — check the fields above.
        </p>
      )}
      <p className="st-note">seconds = words × 60 ÷ WPM + pause seconds · rounding for display only</p>
    </div>
  );
}

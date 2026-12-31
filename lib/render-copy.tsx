import type { ReactNode } from "react";

/** Render a line of approved copy that may carry light markdown:
 *  [label](href) links and **bold**. Everything else passes through as text. */
export function renderCopy(text: string, keyPrefix = ""): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let i = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    if (match[1] !== undefined) {
      nodes.push(
        <a key={`${keyPrefix}l${i}`} href={match[2]}>
          {match[1]}
        </a>,
      );
    } else if (match[3] !== undefined) {
      nodes.push(<strong key={`${keyPrefix}b${i}`}>{match[3]}</strong>);
    }
    last = pattern.lastIndex;
    i += 1;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/** Render a body of copy split on blank lines into paragraphs. A block whose
 *  lines all start with "- " becomes a scannable bullet list. */
export function renderBody(text: string, keyPrefix = ""): ReactNode[] {
  return text.split("\n\n").map((para, i) => {
    const lines = para.split("\n").filter((line) => line.trim().length > 0);
    if (lines.length > 0 && lines.every((line) => line.startsWith("- "))) {
      return (
        <ul key={`${keyPrefix}p${i}`} className="copy-list">
          {lines.map((line, j) => (
            <li key={`${keyPrefix}p${i}l${j}`}>{renderCopy(line.slice(2), `${keyPrefix}p${i}l${j}.`)}</li>
          ))}
        </ul>
      );
    }
    return <p key={`${keyPrefix}p${i}`}>{renderCopy(para, `${keyPrefix}p${i}.`)}</p>;
  });
}

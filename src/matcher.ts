import type { EditorRange } from "obsidian";

export interface Query {
  text: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export interface Excerpt {
  before: string;
  match: string;
  after: string;
}

export type Hit = EditorRange & Excerpt;

export interface Matches {
  count: number;
  hits: Hit[];
}

function splitsPair(text: string, index: number): boolean {
  const value = text.charCodeAt(index);
  return value >= 0xdc00 && value <= 0xdfff && /[\ud800-\udbff]/.test(text.charAt(index - 1));
}

function wordChar(char: string): boolean {
  // Han text has no mandatory spaces, including around embedded identifiers.
  return /[\p{L}\p{M}\p{N}\p{Pc}]/u.test(char) && !/\p{Script=Han}/u.test(char);
}

function insideWord(text: string, index: number): boolean {
  if (index === 0 || index === text.length) return false;
  const left = index - (splitsPair(text, index - 1) ? 2 : 1);
  const right = index + (splitsPair(text, index + 1) ? 2 : 1);
  return wordChar(text.slice(left, index)) && wordChar(text.slice(index, right));
}

function excerpt(text: string, start: number, end: number): string {
  if (splitsPair(text, start)) start++;
  if (splitsPair(text, end)) end--;
  // Copy the short preview so a retained hit cannot pin the original file in memory.
  return Array.from(text.slice(start, end)).join("");
}

function normalize(text: string) {
  return text.replace(/\r\n?/g, "\n");
}

const RADIUS = 48;

export function selectionPreview(selected: string) {
  const text = normalize(selected);
  return preview(text, 0, text.length, 0, text.length, RADIUS).match;
}

function preview(
  text: string,
  start: number,
  end: number,
  left: number,
  right: number,
  radius: number,
): Excerpt {
  const maxMatch = 2 * radius;
  return {
    before:
      (start - left > radius ? "…" : "") + excerpt(text, Math.max(left, start - radius), start),
    match:
      excerpt(text, start, Math.min(end, start + maxMatch)) + (end - start > maxMatch ? "…" : ""),
    after: excerpt(text, end, Math.min(end + radius, right)) + (right - end > radius ? "…" : ""),
  };
}

export function context(text: string, { from, to }: Hit): Excerpt {
  text = normalize(text);
  const advance = (offset: number, lines: number) => {
    for (let i = 0; i < lines; i++) {
      const end = text.indexOf("\n", offset);
      if (end < 0) return text.length + 1;
      offset = end + 1;
    }
    return offset;
  };
  const above = Math.min(from.line, 2);
  const left = advance(0, from.line - above);
  const first = advance(left, above);
  const last = advance(first, to.line - from.line);
  return preview(text, first + from.ch, last + to.ch, left, advance(last, 3) - 1, 4096);
}

export function compile(query: Query): (text: string, limit: number, skip?: number) => Matches {
  const { caseSensitive, regex, wholeWord } = query;
  const needle = normalize(query.text);
  if (!needle) return () => ({ count: 0, hits: [] });
  const source = regex ? needle : needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Uncased literals (e.g. Han text) can use the engine's faster exact search.
  const fold = !caseSensitive && (regex || /\p{Cased}/u.test(needle));
  const flags = fold ? "gimu" : "gmu";
  let pattern = new RegExp(source, flags);
  let postFilter = wholeWord;
  if (wholeWord && regex) {
    // Constrain the end *inside* the regex so alternatives and lazy quantifiers
    // can backtrack to a word boundary. Older WebViews lack lookbehind.
    const word = String.raw`[\p{L}\p{M}\p{N}\p{Pc}]`;
    const boundary = String.raw`(?!(?<=${word})(?<!\p{Script=Han})(?!\p{Script=Han})${word})`;
    try {
      pattern = new RegExp(boundary + "(?:" + source + ")" + boundary, flags);
      postFilter = false;
    } catch {
      postFilter = true;
    }
  }

  return (text, limit, skip = 0) => {
    const hits: Hit[] = [];
    if (regex || needle.includes("\n")) text = normalize(text);
    pattern.lastIndex = 0;
    let count = 0;
    let line = 0;
    let lineStart = 0;
    const endings = /\r\n?|\n/g;
    let next: RegExpExecArray | null | undefined;
    const position = (offset: number) => {
      if (next === undefined) next = endings.exec(text);
      while (next && next.index < offset) {
        line++;
        lineStart = endings.lastIndex;
        next = endings.exec(text);
      }
      return { line, ch: offset - lineStart };
    };

    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text))) {
      const start = match.index;
      const end = pattern.lastIndex;
      if (start === end || (postFilter && (insideWord(text, start) || insideWord(text, end)))) {
        // Advance one code point so a rejected word cannot hide an overlapping match.
        pattern.lastIndex = start + (splitsPair(text, start + 1) ? 2 : 1);
        continue;
      }
      if (count >= skip && hits.length < limit) {
        const from = position(start);
        const to = position(end);
        hits.push({
          from,
          to,
          ...preview(text, start, end, start - from.ch, next?.index ?? text.length, RADIUS),
        });
      }
      count++;
    }
    return { count, hits };
  };
}

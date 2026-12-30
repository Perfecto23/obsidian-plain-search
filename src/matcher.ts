export interface Query {
  text: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export interface Hit {
  line: number;
  ch: number;
  length: number;
  before: string;
  match: string;
  after: string;
}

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

function preview(row: string, line: number, ch: number, length: number): Hit {
  const end = ch + length;
  const radius = 48;
  const maxMatch = 96;
  return {
    line,
    ch,
    length,
    before: (ch > radius ? "…" : "") + excerpt(row, Math.max(0, ch - radius), ch),
    match: excerpt(row, ch, Math.min(end, ch + maxMatch)) + (length > maxMatch ? "…" : ""),
    after: excerpt(row, end, end + radius) + (row.length > end + radius ? "…" : ""),
  };
}

export function compile(query: Query): (text: string, limit: number, skip?: number) => Matches {
  const { text: needle, caseSensitive, regex, wholeWord } = query;
  if (!needle || (!regex && /[\r\n]/.test(needle))) return () => ({ count: 0, hits: [] });
  const source = regex ? needle : needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Uncased literals (e.g. Han text) can use the engine's faster exact search.
  const fold = !caseSensitive && (regex || /\p{Cased}/u.test(needle));
  const flags = fold ? "giu" : "gu";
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
    // Most files have no matches. Avoid allocating any lines for literal misses.
    if (!regex && !pattern.test(text)) return { count: 0, hits };
    pattern.lastIndex = 0;

    let count = 0;
    let start = 0;
    const endings = /\r\n?|\n/g;
    for (let line = 0; ; line++) {
      const newline = endings.exec(text);
      const row = text.slice(start, newline?.index);
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(row))) {
        const ch = match.index;
        const length = match[0].length;
        if (!length || (postFilter && (insideWord(row, ch) || insideWord(row, ch + length)))) {
          // Advance one code point, preserving a later match that overlaps a rejected one.
          pattern.lastIndex = ch + (splitsPair(row, ch + 1) ? 2 : 1);
          continue;
        }
        if (count >= skip && hits.length < limit) hits.push(preview(row, line, ch, length));
        count++;
      }
      if (!newline) break;
      start = endings.lastIndex;
    }
    return { count, hits };
  };
}

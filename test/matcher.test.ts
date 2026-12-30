import assert from "node:assert/strict";
import { test } from "node:test";
import { compile, type Query } from "../src/matcher.ts";

function search(text: string, options: Partial<Query> = {}) {
  return compile({ text, caseSensitive: false, regex: false, wholeWord: false, ...options });
}

test("spaces, punctuation and regex operators are literal by default", () => {
  const find = search("模型 A+B.*");
  assert.equal(find("模型\nA+B.*\n模型  A+B.*\n模型 AAB\n模型 a+b.*", 4).count, 1);
  assert.equal(search("  ")("x  y", 1).hits[0]?.from.ch, 1);
  assert.equal(search("[")("values[0]", 1).count, 1);
  assert.equal(search("")("some text", 10).count, 0);
});

test("a compiled query is reusable across files and preserves the original spelling", () => {
  const find = search("café");
  assert.equal(find("cafeteria", 2).count, 0);
  assert.equal(find("CAFÉ", 2).hits[0]?.match, "CAFÉ");
  assert.equal(find("café", 2).hits[0]?.from.ch, 0);
  assert.equal(search("café", { caseSensitive: true })("CAFÉ café", 2).count, 1);
});

test("editor positions use UTF-16 offsets and count CRLF, CR and LF once", () => {
  const result = search("📖")("first\r\n\r\n🌱📖书\r📖!\n📖", 3);
  assert.deepEqual(result.hits, [
    { from: { line: 2, ch: 2 }, to: { line: 2, ch: 4 }, before: "🌱", match: "📖", after: "书" },
    { from: { line: 3, ch: 0 }, to: { line: 3, ch: 2 }, before: "", match: "📖", after: "!" },
    { from: { line: 4, ch: 0 }, to: { line: 4, ch: 2 }, before: "", match: "📖", after: "" },
  ]);
});

test("whole words respect Unicode letters, digits and marks without requiring spaces in Chinese", () => {
  const find = search("API", { wholeWord: true });
  const text = "接口API文档 (API) myAPI APIs API_v2 API9 βAPI API\u0301";
  assert.deepEqual(
    find(text, 8).hits.map((h) => h.from.ch),
    [2, 9],
  );
  assert.equal(search("文档", { wholeWord: true })("有文档可读", 1).count, 1);
  assert.equal(search("é", { wholeWord: true })("été É", 1).count, 1);
});

test("discarding a partial word does not hide the next overlapping complete phrase", () => {
  const result = search("ab ab", { wholeWord: true })("xab ab ab", 2);
  assert.equal(result.hits[0]?.from.ch, 4);
});

test("regex keeps line anchors, rejects invalid syntax and skips empty matches even beside emoji", () => {
  const find = search("^item [0-9]+$", { regex: true });
  assert.equal(find("a\r\nITEM 42\nitem 3b\rItem 4", 5).count, 2);
  assert.equal(search("a[\\s\\S]b", { regex: true })("a\nb", 1).count, 1);
  assert.equal(search("(?=.)|$", { regex: true })("🌱abc", 5).count, 0);
  assert.equal(search("a*", { regex: true })("🌱aa🌱a", 3).count, 2);
  assert.throws(() => search("[", { regex: true }), SyntaxError);
});

test("pages count all non-overlapping occurrences, including repeated hits on one line", () => {
  const find = search("aa");
  const source = "aaaaa\naaaa\naaa";
  const page = find(source, 2, 1);
  assert.equal(page.count, 5);
  assert.deepEqual(
    page.hits.map(({ from }) => [from.line, from.ch]),
    [
      [0, 2],
      [1, 0],
    ],
  );
  assert.deepEqual(find(source, 0), { count: 5, hits: [] });
  assert.deepEqual(find(source, 3, 5), { count: 5, hits: [] });
});

test("long previews are bounded and do not split surrogate pairs or alter selection length", () => {
  const padding = "📖".repeat(200);
  const result = search("X📖+Y", { regex: true })(padding + "aX" + padding + "Yb" + padding, 1);
  const hit = result.hits[0];
  assert.ok(hit);
  assert.equal(hit.from.ch, 401);
  assert.equal(hit.to.ch, 803);
  assert.ok(hit.before.startsWith("…") && hit.after.endsWith("…") && hit.match.endsWith("…"));
  const preview = hit.before + hit.match + hit.after;
  assert.ok(preview.length < 200);
  assert.doesNotThrow(() => encodeURIComponent(preview));
});

test("mixed case folding preserves offsets after a letter with a longer lowercase form", () => {
  const find = search("第A章");
  const first = find("İ第a章", 1).hits[0];
  assert.equal(first?.from.ch, 1);
  assert.equal(first?.match, "第a章");
});

test("whole-word filtering and regex compose without treating punctuation as a word", () => {
  const find = search("v[0-9]+", { regex: true, wholeWord: true });
  assert.deepEqual(
    find("项目V3. v5beta xv6 (v21)", 3).hits.map((hit) => hit.match),
    ["V3", "v21"],
  );
});

test("whole word regexes can backtrack to a complete alternative", () => {
  for (const pattern of ["a|ab", "a.+?"]) {
    const found = search(pattern, { regex: true, wholeWord: true })("ab!", 2);
    assert.equal(found.hits[0]?.match, "ab");
  }
  assert.equal(search("a+?", { regex: true, wholeWord: true })("aaa", 1).hits[0]?.match, "aaa");
});

test("literal and regex pages map pasted lines to exact editor ranges", () => {
  const source = "x📖 foo \r\n🌱 b\ry\n📖 foo \n🌱 b!";
  for (const find of [search(" foo \r\n🌱 b"), search(" foo \\n🌱 b", { regex: true })]) {
    const first = find(source, 1);
    assert.equal(first.count, 2);
    assert.deepEqual(first.hits, [
      {
        from: { line: 0, ch: 3 },
        to: { line: 1, ch: 4 },
        before: "x📖",
        match: " foo \n🌱 b",
        after: "",
      },
    ]);
    assert.deepEqual(find(source, 1, 1).hits, [
      {
        from: { line: 3, ch: 2 },
        to: { line: 4, ch: 4 },
        before: "📖",
        match: " foo \n🌱 b",
        after: "!",
      },
    ]);
  }
  assert.deepEqual(search("\n")("🌱\r\n", 1).hits[0]?.to, { line: 1, ch: 0 });
  assert.equal(search("a\nb", { wholeWord: true })("xa\nb\na\nbc\na\nb", 2).count, 1);
});

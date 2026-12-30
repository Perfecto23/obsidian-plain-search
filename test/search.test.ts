import { test } from "node:test";
import assert from "node:assert/strict";
import { pathFilter } from "../src/paths.ts";
import { createRunner, PatternError, WorkerError } from "../src/runner.ts";
import { scan, TextCache, type Note, type Progress } from "../src/search.ts";

function note(path: string) {
  return { path, stat: { mtime: 1, size: 100 } };
}
const literal = { text: "hello world", caseSensitive: false, wholeWord: false, regex: false };

test("plain paths are fragments, exclusions win and wildcards match nested folders", () => {
  const allows = pathFilter("Notes/, reading/*.md，*.work.md", "archive/, draft");
  assert.ok(allows("2025/Notes/hello.md"));
  assert.ok(allows("READING/summer/log.md"));
  assert.ok(allows("a.work.md"));
  assert.ok(!allows("Notes/Archive/entry.md"));
  assert.ok(!allows("Reading/draft.md"));
  assert.ok(!allows("MyReading/log.md"));
  assert.ok(!pathFilter("abc*abc", "")("abc"));
  assert.ok(pathFilter("", "")("新建笔记.md"));
});

test("all files are scanned in order, failed reads are visible, only previews are capped", async () => {
  const controller = new AbortController();
  const files = [note("b"), note("unavailable"), note("a"), note("empty")];
  const cache = new TextCache(async (file) => {
    if (file.path === "unavailable") throw Error("offline");
    if (file.path === "empty") return "hello | world";
    if (file.path === "b") await new Promise((resolve) => setTimeout(resolve, 10));
    return "Hello world!".repeat(300);
  }, 0);
  const reports: Progress<Note>[] = [];
  await scan(
    files,
    cache,
    () => createRunner(literal, controller.signal),
    controller.signal,
    (r) => reports.push(r),
    3,
  );
  const groups = reports.flatMap((r) => r.groups);
  assert.deepEqual(
    groups.filter((g) => g.count).map((g) => [g.source.file.path, g.count, g.hits.length]),
    [
      ["b", 300, 3],
      ["a", 300, 3],
    ],
  );
  assert.deepEqual(
    reports.flatMap((r) => r.failed),
    ["unavailable"],
  );
  assert.equal(reports.at(-1)?.scanned, 4);
});

test("late reads cannot overwrite new results or refill a cleared cache", async () => {
  const old = new AbortController(),
    fresh = new AbortController();
  const file = note("page");
  let reads = 0;
  let finish!: (text: string) => void;
  const cache = new TextCache(async () => {
    if (++reads === 1)
      return new Promise<string>((resolve) => {
        finish = resolve;
      });
    return "new";
  }, 100);
  const stale = scan(
    [file],
    cache,
    () => createRunner(literal, old.signal),
    old.signal,
    () => assert.fail("stale results"),
  );
  old.abort();
  assert.equal(await cache.get(file, fresh.signal), "new");
  finish("hello world");
  await stale;
  assert.equal(await cache.get(file, fresh.signal), "new");
  assert.equal(reads, 2);
});

test("cancelling during a running batch suppresses emission and subsequent reads", async () => {
  const source = new AbortController();
  let reads = 0;
  const cache = new TextCache(async () => {
    reads++;
    return "value";
  }, 100);
  await scan(
    [note("1"), note("2")],
    cache,
    () => async () => {
      source.abort();
      return [];
    },
    source.signal,
    () => assert.fail("cancelled"),
    1,
  );
  assert.equal(reads, 1);
});

test("text cache honors its budget, modifications, explicit invalidation and release", async () => {
  const signal = new AbortController().signal;
  let reads = 0;
  const cache = new TextCache(async () => String(++reads), 2);
  const a = note("1"),
    b = note("2");
  assert.equal(await cache.get(a, signal), "1");
  assert.equal(await cache.get(b, signal), "2");
  assert.equal(await cache.get(b, signal), "3");
  assert.equal(await cache.get(a, signal), "1");
  a.stat.mtime++;
  assert.equal(await cache.get(a, signal), "4");
  cache.forget(a.path);
  assert.equal(await cache.get(a, signal), "5");
  cache.clear();
  assert.equal(await cache.get(a, signal), "6");
});

test("invalid regexes fail before reading files", () => {
  assert.throws(
    () => createRunner({ ...literal, regex: true, text: "[" }, new AbortController().signal),
    PatternError,
  );
});

test("a file moved out of scope during scanning is neither read later nor emitted", async () => {
  const source = new AbortController();
  const a = note("Inbox/a"),
    b = note("Inbox/b");
  const cache = new TextCache(async (file) => {
    assert.equal(file, a);
    a.path = "Moved/a";
    b.path = "Moved/b";
    return "hello world";
  }, 50);
  await scan(
    [a, b],
    cache,
    () => createRunner(literal, source.signal),
    source.signal,
    ({ groups }) => assert.deepEqual(groups, []),
    1,
  );
});

test("invalidating the same path rejects pending reads even when file stats are unchanged", async () => {
  const file = note("same.md");
  const signal = new AbortController().signal;
  let release!: (text: string) => void;
  let first = true;
  const cache = new TextCache(async () => {
    if (!first) return "new";
    first = false;
    return new Promise<string>((resolve) => {
      release = resolve;
    });
  }, 100);
  const groups: string[] = [];
  const pending = scan(
    [file],
    cache,
    () => createRunner(literal, signal),
    signal,
    (report) => {
      groups.push(...report.groups.map((group) => group.source.path));
    },
  );
  cache.forget(file.path);
  assert.equal(await cache.get(file, signal), "new");
  release("hello world");
  await pending;
  assert.deepEqual(groups, []);
  assert.equal(await cache.get(file, signal), "new");
});

test("a failed stale batch leaves current matches intact and scans remaining notes", async () => {
  const stale = note("old"),
    other = note("other"),
    last = note("last");
  const signal = new AbortController().signal;
  const cache = new TextCache(async (f) => (f === stale ? "old draft" : "hello world"), 500);
  const matches: string[] = [];
  const find = createRunner(literal, signal);
  const running = async (texts: string[], limit: number) => {
    if (texts.includes("old draft")) {
      cache.forget(stale.path);
      throw new WorkerError();
    }
    return find(texts, limit);
  };
  await scan(
    [stale, other, last],
    cache,
    () => running,
    signal,
    ({ groups }) => matches.push(...groups.map((g) => g.source.path)),
    2,
  );
  assert.deepEqual(matches, ["other", "last"]);
  await assert.rejects(
    scan(
      [other],
      cache,
      () => async () => {
        throw new WorkerError();
      },
      signal,
      () => {},
    ),
    WorkerError,
  );
});

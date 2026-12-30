import type { Batch } from "./runner.ts";
import type { Matches } from "./matcher.ts";

export interface Note {
  path: string;
  stat: { mtime: number; size: number };
}
export type Group<T extends Note> = Matches & { file: T; path: string; mtime: number };
export type Read<T extends Note> = (file: T) => Promise<string>;

// A scan touches every file. LRU would evict the entire previous scan on small
// devices, so keep the first (most recent) texts that fit and stream the rest.
export class TextCache<T extends Note> {
  private entries = new Map<string, { mtime: number; size: number; text: string }>();
  private used = 0;
  private budget: number;
  private read: Read<T>;

  constructor(read: Read<T>, bytes: number) {
    this.budget = bytes;
    this.read = read;
  }

  forget(path: string) {
    const entry = this.entries.get(path);
    if (entry) this.used -= entry.text.length * 2;
    this.entries.delete(path);
  }

  async get(file: T, signal: AbortSignal) {
    const {
      path,
      stat: { mtime, size },
    } = file;
    const entry = this.entries.get(path);
    if (entry?.mtime === mtime && entry.size === size) return entry.text;
    const text = await this.read(file);
    if (!signal.aborted && file.path === path && file.stat.mtime === mtime) {
      this.forget(path);
      if (this.used + text.length * 2 <= this.budget) {
        this.entries.set(path, { mtime, size, text });
        this.used += text.length * 2;
      }
    }
    return text;
  }

  clear() {
    this.entries.clear();
    this.used = 0;
  }
}

export interface Progress<T extends Note> {
  groups: Group<T>[];
  scanned: number;
  failed: number;
}

export async function scan<T extends Note>(
  files: T[],
  cache: TextCache<T>,
  run: Batch,
  signal: AbortSignal,
  emit: (progress: Progress<T>) => void,
  width = 12,
) {
  // A rename mutates the existing TFile, including while a read is pending.
  const paths = files.map((file) => file.path);
  let lastYield = performance.now();
  let failed = 0;
  for (let i = 0; i < files.length && !signal.aborted;) {
    let bytes = 0;
    const start = i;
    const batch: T[] = [];
    while (batch.length < width && i < files.length) {
      const file = files[i]!;
      if (batch.length && bytes + file.stat.size > 512 * 1024) break;
      batch.push(file);
      bytes += file.stat.size;
      i++;
    }
    const ready = await Promise.all(
      batch.map(async (file, index) => {
        const path = paths[start + index]!;
        if (file.path !== path) return null;
        const mtime = file.stat.mtime;
        try {
          return { file, path, mtime, text: await cache.get(file, signal) };
        } catch {
          failed++;
          return null;
        }
      }),
    );
    if (signal.aborted) return;
    const sources = ready.filter((item) => item !== null);
    const results = await run(
      sources.map((s) => s.text),
      3,
    );
    if (signal.aborted) return;
    const groups: Group<T>[] = [];
    for (const [index, { file, path, mtime }] of sources.entries()) {
      const found = results[index]!;
      if (found.count && file.path === path && file.stat.mtime === mtime)
        groups.push({ file, path, mtime, ...found });
    }
    emit({ groups, scanned: i, failed });
    if (performance.now() - lastYield >= 10) {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }
}

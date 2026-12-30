import { WorkerError, type Batch } from "./runner.ts";
import type { Matches } from "./matcher.ts";

export interface Note {
  path: string;
  stat: { mtime: number; size: number };
}
interface Source<T extends Note> {
  file: T;
  path: string;
  mtime: number;
  size: number;
}
export type Group<T extends Note> = Matches & { source: Source<T> };
export type Read<T extends Note> = (file: T) => Promise<string>;

// A scan touches every file. LRU would evict the entire previous scan on small
// devices, so keep the first (most recent) texts that fit and stream the rest.
export class TextCache<T extends Note> {
  private entries = new Map<string, { source: Source<T>; text?: string }>();
  private used = 0;
  private budget: number;
  private read: Read<T>;
  private openText?: (file: T) => string | undefined;

  constructor(read: Read<T>, bytes: number, openText?: (file: T) => string | undefined) {
    this.budget = bytes;
    this.read = read;
    this.openText = openText;
  }

  forget(path: string) {
    const entry = this.entries.get(path);
    if (entry?.text) this.used -= entry.text.length * 2;
    this.entries.delete(path);
  }

  // A file can be edited in memory or replaced without changing either stat.
  snapshot(file: T): Source<T> {
    const {
      path,
      stat: { mtime, size },
    } = file;
    const entry = this.entries.get(path);
    if (entry && entry.source.file === file && this.current(entry.source)) return entry.source;
    this.forget(path);
    const source = { file, path, mtime, size };
    this.entries.set(path, { source });
    return source;
  }

  current(source: Source<T>) {
    const { file, path, mtime, size } = source;
    return (
      this.entries.get(path)?.source === source &&
      file.path === path &&
      file.stat.mtime === mtime &&
      file.stat.size === size
    );
  }

  async get(file: T, signal: AbortSignal) {
    const source = this.snapshot(file);
    const open = this.openText?.(file);
    if (open !== undefined) return open;
    const entry = this.entries.get(source.path)!;
    if (entry.text !== undefined) return entry.text;
    const text = await this.read(file);
    if (
      !signal.aborted &&
      this.current(source) &&
      entry.text === undefined &&
      this.used + text.length * 2 <= this.budget
    ) {
      entry.text = text;
      this.used += text.length * 2;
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
  failed: string[];
}

export async function scan<T extends Note>(
  files: T[],
  cache: TextCache<T>,
  startRunner: () => Batch & { dispose?: () => void },
  signal: AbortSignal,
  emit: (progress: Progress<T>) => void,
  width = 12,
) {
  // A rename mutates the existing TFile, including while a read is pending.
  const sources = files.map((file) => cache.snapshot(file));
  let lastYield = performance.now();
  let run = startRunner();
  try {
    for (let i = 0; i < files.length && !signal.aborted;) {
      const start = i;
      let bytes = 0;
      const batch: Source<T>[] = [];
      while (batch.length < width && i < files.length) {
        const source = sources[i++]!;
        if (!cache.current(source)) continue;
        if (batch.length && bytes + source.size > 512 * 1024) {
          i--;
          break;
        }
        batch.push(source);
        bytes += source.size;
      }
      const reads = await Promise.allSettled(batch.map(({ file }) => cache.get(file, signal)));
      if (signal.aborted) return;
      const ready: Source<T>[] = [];
      const texts: string[] = [];
      const failed: Source<T>[] = [];
      for (const [index, read] of reads.entries()) {
        const source = batch[index]!;
        if (!cache.current(source)) continue;
        if (read.status === "rejected") failed.push(source);
        else {
          ready.push(source);
          texts.push(read.value);
        }
      }
      let results: Matches[];
      try {
        results = texts.length ? await run(texts, 3) : [];
      } catch (error) {
        if (signal.aborted) return;
        if (!(error instanceof WorkerError) || ready.every((source) => cache.current(source)))
          throw error;
        // A timed-out worker cannot be reused. Retry only surviving snapshots.
        run.dispose?.();
        run = startRunner();
        i = start;
        continue;
      }
      if (signal.aborted) return;
      const groups: Group<T>[] = [];
      for (const [index, source] of ready.entries()) {
        if (cache.current(source)) groups.push({ source, ...results[index]! });
      }
      emit({
        groups,
        scanned: i,
        failed: failed.filter((s) => cache.current(s)).map((s) => s.path),
      });
      if (performance.now() - lastYield >= 10) {
        await new Promise((resolve) => globalThis.setTimeout(resolve, 0));
        lastYield = performance.now();
      }
    }
  } finally {
    run.dispose?.();
  }
}

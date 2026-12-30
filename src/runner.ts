import { compile, type Matches, type Query } from "./matcher.ts";

declare const WORKER_SOURCE: string;

export interface Work {
  query?: Query;
  texts: string[];
  limit: number;
  skip: number;
}

export type Batch = (texts: string[], limit: number, skip?: number) => Promise<Matches[]>;

export class PatternError extends Error {}
export class WorkerError extends Error {}

// Regex evaluation is isolated. A cancelled or pathological expression must never
// tie up the app's UI thread. Each runner accepts one batch at a time.
export function createRunner(query: Query, signal: AbortSignal): Batch & { dispose?: () => void } {
  let match: ReturnType<typeof compile>;
  try {
    match = compile(query);
  } catch {
    throw new PatternError();
  }
  const literal: Batch = async (texts, limit, skip) =>
    texts.map((text) => match(text, limit, skip));
  if (!query.regex && (!query.wholeWord || typeof Worker === "undefined")) return literal;

  let worker: Worker;
  try {
    const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
    try {
      worker = new Worker(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    if (!query.regex) return literal;
    throw new WorkerError();
  }
  let fallback = false;
  let first = true;
  const terminate = () => worker.terminate();
  signal.addEventListener("abort", terminate, { once: true });
  const batch: Batch = (texts, limit, skip = 0) =>
    new Promise<Matches[]>((resolve, reject) => {
      if (signal.aborted) {
        terminate();
        reject(new Error("Aborted"));
        return;
      }
      if (fallback) {
        resolve(literal(texts, limit, skip));
        return;
      }
      const finish = () => {
        window.clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        worker.onmessage = worker.onerror = null;
      };
      const stop = () => {
        finish();
        terminate();
        if (!signal.aborted && !query.regex) {
          fallback = true;
          resolve(literal(texts, limit, skip));
        } else reject(new WorkerError());
      };
      const timer = window.setTimeout(stop, 2000);
      signal.addEventListener("abort", stop, { once: true });
      worker.onerror = stop;
      worker.onmessage = ({ data }: MessageEvent<Matches[]>) => {
        finish();
        resolve(data);
      };
      const request: Work = { texts, limit, skip };
      if (first) request.query = query;
      first = false;
      try {
        worker.postMessage(request);
      } catch {
        stop();
      }
    });
  return Object.assign(batch, {
    dispose() {
      signal.removeEventListener("abort", terminate);
      terminate();
    },
  });
}

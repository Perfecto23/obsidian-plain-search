import { compile } from "./matcher.ts";
import type { Work } from "./runner.ts";

let match: ReturnType<typeof compile>;
self.onmessage = ({ data }: MessageEvent<Work>) => {
  if (data.query) match = compile(data.query);
  self.postMessage(data.texts.map((text) => match(text, data.limit, data.skip)));
};

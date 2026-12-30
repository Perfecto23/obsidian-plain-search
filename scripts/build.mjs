import { build } from "esbuild";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const json = async (name) => JSON.parse(await readFile(name, "utf8"));
const manifest = await json("manifest.json");
assert.equal(manifest.version, (await json("package.json")).version);
assert.equal(manifest.minAppVersion, (await json("versions.json"))[manifest.version]);
assert.equal(manifest.isDesktopOnly, false);

const common = {
  bundle: true,
  platform: "browser",
  target: ["es2020", "safari15"],
  legalComments: "none",
  charset: "utf8",
};
const worker = await build({
  ...common,
  entryPoints: ["src/worker.ts"],
  format: "iife",
  write: false,
  minify: true,
});
await mkdir("dist", { recursive: true });
await build({
  ...common,
  entryPoints: ["src/main.ts"],
  format: "cjs",
  external: ["obsidian"],
  define: { WORKER_SOURCE: JSON.stringify(worker.outputFiles[0].text) },
  outfile: "dist/main.js",
});
await Promise.all(["styles.css", "manifest.json"].map((name) => copyFile(name, "dist/" + name)));

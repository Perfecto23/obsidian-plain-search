import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, webkit } from "playwright";

// Only the app boundary is fake. Both engines run the packaged plugin, including workers.
function installHost(mobile) {
  Object.defineProperty(Node.prototype, "win", {
    get() {
      return this.ownerDocument.defaultView;
    },
  });
  Node.prototype.createEl = function (tag, { cls, text }) {
    const el = this.ownerDocument.createElement(tag);
    if (cls) el.classList.add(...cls);
    if (text !== undefined) el.textContent = text;
    this.appendChild(el);
    return el;
  };
  class TFile {
    constructor(path, text) {
      this.path = path;
      this.basename = path.split("/").pop().slice(0, -3);
      this.stat = { mtime: 1, size: text.length };
      this.text = text;
    }
  }
  const files = [
    new TFile(
      "Fieldwork/Light.md",
      "# Alpine trail\n🪁 Blue sky above the ridge.\nAt noon the lake reflected a blue sky.",
    ),
    new TFile("Design/Light.md", "# Studio\nA blue skylight illuminates the hall."),
    new TFile("Drafts/Weather.md", "The sky is blue.\nblue\nsky\n检索 示例 · C++"),
    new TFile("Ignored.md", "Blue sky"),
    ...Array.from(
      { length: 41 },
      (_, i) => new TFile("Archive/page" + i + ".md", "seaside ".repeat(i === 0 ? 300 : 1)),
    ),
  ];
  class Plugin {
    registerView(_, factory) {
      window.makeView = factory;
    }
    addCommand() {}
    addRibbonIcon() {}
  }
  class ItemView {
    constructor(leaf) {
      this.app = leaf.app;
      this.leaf = leaf;
      this.contentEl = document.querySelector("main");
    }
    registerEvent() {}
  }
  class MarkdownView {
    getMode() {
      return "source";
    }
    editor = {
      setSelection: (from, to) => {
        window.selectionRange = [from, to];
      },
      scrollIntoView() {},
      getValue: () => this.draft ?? this.file.text,
      getRange: (from, to) => {
        const lines = this.editor.getValue().split(/\r\n?|\n/);
        const offset = ({ line, ch }) =>
          lines.slice(0, line).reduce((n, row) => n + row.length + 1, ch);
        return lines.join("\n").slice(offset(from), offset(to));
      },
    };
  }
  window.module = { exports: {} };
  window.require = (id) => {
    if (id !== "obsidian") throw Error("Unexpected runtime dependency: " + id);
    return {
      Plugin,
      ItemView,
      MarkdownView,
      TFile,
      Platform: { isMobile: mobile },
      getLanguage: () => "en",
      setIcon(el) {
        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        icon.setAttribute("width", "18");
        icon.setAttribute("height", "18");
        el.replaceChildren(icon);
      },
      Notice: class {},
    };
  };
  const editorLeaf = {
    view: new MarkdownView(),
    async openFile(file) {
      if (this.view.file !== file) delete this.view.draft;
      this.view.file = file;
      window.opened = file.path;
    },
  };
  const listeners = {};
  window.app = {
    metadataCache: { isUserIgnored: (path) => path === "Ignored.md" },
    vault: {
      on(name, cb) {
        listeners[name] = cb;
      },
      create(path, text) {
        const file = new TFile(path, text);
        files.push(file);
        listeners.create(file);
      },
      modify(file, text) {
        file.text = text;
        listeners.modify(file);
      },
      remove(file) {
        files.splice(files.indexOf(file), 1);
        listeners.delete(file);
      },
      rename(file, path) {
        const prev = file.path;
        file.path = path;
        listeners.rename(file, prev);
      },
      getMarkdownFiles: () => files,
      getFileByPath: (path) => files.find((file) => file.path === path),
      async cachedRead(file) {
        if (file.path === "Ignored.md") window.readIgnored = true;
        return file.text;
      },
    },
    workspace: {
      on(name, cb) {
        listeners[name] = cb;
      },
      getLeavesOfType() {
        if (!editorLeaf.view.file) return [];
        const preview = new MarkdownView();
        preview.file = editorLeaf.view.file;
        preview.getMode = () => "preview";
        return [editorLeaf, { view: preview }];
      },
      edit(text) {
        editorLeaf.view.draft = text;
        listeners["editor-change"](editorLeaf.view.editor, editorLeaf.view);
      },
      getLeaf: () => editorLeaf,
      leftSplit: { collapse() {} },
    },
  };
}

async function verify(engine, mobile) {
  const useChrome = engine === chromium && !existsSync(chromium.executablePath());
  const browser = await engine.launch(useChrome ? { channel: "chrome" } : {});
  try {
    const page = await browser.newPage({
      viewport: { width: mobile ? 390 : 320, height: 800 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(5000);
    await page.setContent(`
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>
        * {box-sizing:border-box}
        body {margin:0;font:14px system-ui}
        main {height:100vh}
        body.is-mobile button:not(.clickable-icon) {padding:4px 20px}
      </style>
      <body class="${mobile ? "is-mobile" : ""}"><main class="view-content"></main></body>
    `);
    await page.evaluate(installHost, mobile);
    await page.addStyleTag({ path: "dist/styles.css" });
    await page.addScriptTag({ path: "dist/main.js" });
    await page.evaluate(async () => {
      const plugin = new window.module.exports.default();
      plugin.app = window.app;
      await plugin.onload();
      window.view = window.makeView({ app: window.app });
      await window.view.onOpen();
    });

    const press = (target) => (mobile ? target.tap() : target.click());
    const toggle = (selector) => press(page.locator(selector));
    const query = page.locator(".ps-query");
    const hits = page.locator(".ps-hit");
    const expectHits = (count) =>
      page.waitForFunction(
        (wanted) => document.querySelectorAll(".ps-hit").length === wanted,
        count,
      );
    const expectStatus = (text) => page.locator(".ps-status").filter({ hasText: text }).waitFor();

    // Debounce can start in a popout and be cancelled after the view moves back.
    if (!mobile) {
      const cancelled = await page.evaluate(() => {
        const frame = document.body.appendChild(document.createElement("iframe"));
        const popup = frame.contentWindow;
        const root = window.view.contentEl;
        const input = root.querySelector(".ps-query");
        let handle, cleared;
        const start = popup.setTimeout.bind(popup),
          stop = popup.clearTimeout.bind(popup);
        popup.setTimeout = (fn, ms) => (handle = start(fn, ms));
        popup.clearTimeout = (id) => {
          cleared = id;
          stop(id);
        };
        popup.document.body.append(root);
        input.value = "old";
        input.dispatchEvent(new Event("input"));
        document.body.append(root);
        input.value = "";
        input.dispatchEvent(new Event("input"));
        frame.remove();
        return handle !== undefined && handle === cleared;
      });
      assert.equal(cancelled, true, "Cancel the pending search in the window that scheduled it");
    }
    const startingWidth = page.viewportSize().width;
    for (const width of [200, 275, 277, 278, 320, 390, 500]) {
      await page.setViewportSize({ width, height: 800 });
      const boxes = await page.evaluate(() =>
        Array.from(document.querySelectorAll(".ps-entry,.ps-option,.ps-status"), (el) =>
          el.getBoundingClientRect().toJSON(),
        ),
      );
      assert.equal(boxes.length, 8);
      for (const [i, box] of boxes.entries()) {
        assert.ok(
          box.width > 0 && box.left >= 0 && box.right <= width,
          "Toolbar must stay within the sidebar",
        );
        for (const other of boxes.slice(i + 1)) {
          assert.ok(
            box.right <= other.left ||
              box.left >= other.right ||
              box.bottom <= other.top ||
              box.top >= other.bottom,
            "Search controls must not overlap",
          );
        }
      }
    }
    await page.setViewportSize({ width: startingWidth, height: 800 });
    await page.evaluate(() => {
      const vault = window.app.vault;
      const read = vault.cachedRead;
      vault.cachedRead = async (file) => {
        if (file.path === "archive-busy.md") throw Error("Offline");
        if (file.path === "Archive/page0.md")
          await new Promise((resolve) => {
            window.finishInitial = () => {
              vault.cachedRead = read;
              resolve();
            };
          });
        return read(file);
      };
    });
    await query.fill("Blue sky");
    await page.waitForFunction(() => !!window.finishInitial);
    await page.evaluate(() => window.app.vault.create("archive-busy.md", "pending"));
    await page.getByRole("button", { name: "1 unreadable. Retry" }).waitFor();
    assert.match(await page.locator(".ps-status").innerText(), /Searching/);
    await page.evaluate(() => {
      const vault = window.app.vault;
      vault.remove(vault.getFileByPath("archive-busy.md"));
      window.finishInitial();
    });
    await expectHits(3);
    await expectStatus("3 matches in 2 files");
    assert.equal(await page.locator(".ps-group").count(), 2);
    assert.deepEqual((await hits.locator("mark").allTextContents()).sort(), [
      "Blue sky",
      "blue sky",
      "blue sky",
    ]);
    assert.equal(await page.evaluate(() => Boolean(window.readIgnored)), false);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    assert.equal(
      await page.locator(".ps-refresh svg").evaluate((el) => el.getBoundingClientRect().width),
      18,
    );
    if (mobile)
      assert.equal(
        await page.locator(".ps-refresh").evaluate((el) => getComputedStyle(el).paddingLeft),
        "0px",
      );

    if (process.env.PS_SCREENSHOTS) {
      await mkdir(process.env.PS_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: join(process.env.PS_SCREENSHOTS, engine.name() + ".png") });
    }

    await query.fill("seaside");
    await expectStatus("340 matches in 41 files");
    assert.equal(await page.locator(".ps-group").count(), 40);
    await press(page.locator(".ps-list > .ps-more"));
    assert.equal(await page.locator(".ps-group").count(), 41);
    const large = page.locator(".ps-group").filter({ hasText: "page0" });
    assert.equal(await large.locator(".ps-hit").count(), 3);
    await press(large.locator(".ps-more"));
    await large.locator(".ps-hit").nth(32).waitFor();
    await press(page.getByRole("button", { name: "Archive/page1.md", exact: true }));
    const list = page.locator(".ps-list");
    await list.evaluate((el) => {
      el.scrollTop = 100;
    });
    await page.evaluate(() => {
      const { vault } = window.app;
      vault.modify(vault.getFileByPath("Archive/page9.md"), "seaside seaside");
    });
    await expectStatus("341 matches in 41 files");
    assert.equal(await large.locator(".ps-hit").count(), 33);
    assert.equal(await page.locator(".ps-group").count(), 41);
    assert.equal(await page.locator(".ps-hit:visible").count(), 73);
    assert.equal(await list.evaluate((el) => el.scrollTop), 100);
    await toggle(".ps-collapse");
    assert.equal(await page.locator(".ps-hit:visible").count(), 0);
    await toggle(".ps-collapse");
    assert.equal(await page.locator(".ps-hit:visible").count(), 74);
    await query.fill("Blue sky");
    await expectHits(3);

    const field = page.getByRole("button", { name: "Fieldwork/Light.md" });
    await press(field);
    assert.equal(await page.locator(".ps-hit:visible").count(), 1);
    await press(field);
    assert.equal(await page.locator(".ps-hit:visible").count(), 3);

    await toggle(".ps-case");
    await expectHits(1);
    await toggle(".ps-case");
    await expectHits(3);
    await toggle(".ps-word");
    await expectHits(2);
    await toggle(".ps-word");
    await expectHits(3);
    await toggle(".ps-filter");
    await page.fill(".ps-include", "Fieldwork/");
    await expectHits(2);
    await page.fill(".ps-include", "");
    await expectHits(3);
    await page.fill(".ps-exclude", "Design/");
    await expectHits(2);
    await page.fill(".ps-exclude", "");
    await expectHits(3);
    await toggle(".ps-filter");

    await query.fill("Blue\\s+sky above");
    await expectStatus("No matches");
    await expectHits(0);
    await toggle(".ps-regex");
    await expectHits(1);
    await query.fill("[");
    await expectStatus("Invalid regular expression");
    await expectHits(0);
    await toggle(".ps-regex");
    await query.fill("Blue sky");
    await expectHits(3);

    // Browsers send intermediate input events before a Chinese IME commits.
    await query.evaluate((input) => {
      input.dispatchEvent(new CompositionEvent("compositionstart"));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      input.value = "jian";
      input.dispatchEvent(new InputEvent("input", { isComposing: true }));
    });
    assert.equal(await hits.count(), 3, "Keep the previous results during composition");
    assert.equal(
      await page.evaluate(() => window.opened),
      undefined,
      "IME Enter must not navigate",
    );
    await query.evaluate((input) => {
      input.value = "检索 示例 · C++";
      input.dispatchEvent(new CompositionEvent("compositionend"));
    });
    // Some IMEs end composition before dispatching their final keydown.
    const finalKeys = await query.evaluate((input) => {
      input.focus();
      return ["Enter", "Escape"].map((key) => {
        const event = new KeyboardEvent("keydown", {
          key,
          keyCode: 229,
          bubbles: true,
          cancelable: true,
        });
        input.dispatchEvent(event);
        return [
          event.keyCode,
          event.defaultPrevented,
          document.activeElement === input,
          input.value,
        ];
      });
    });
    assert.deepEqual(finalKeys, Array(2).fill([229, false, true, "检索 示例 · C++"]));
    await hits.filter({ hasText: "C++" }).waitFor();
    await query.fill("Blue sky");
    await expectHits(3);

    const hit = hits.filter({ hasText: "above the ridge" });
    if (mobile) {
      await hit.tap();
    } else {
      await query.press("ArrowDown");
      assert.equal(await page.locator(".ps-file:focus").count(), 1);
      await hit.press("Enter");
    }
    await page.waitForFunction(() => window.selectionRange);
    assert.equal(await page.evaluate(() => window.opened), "Fieldwork/Light.md");
    assert.deepEqual(await page.evaluate(() => window.selectionRange), [
      { line: 1, ch: 3 },
      { line: 1, ch: 11 },
    ]);
    await page.evaluate(() => {
      window.app.workspace.getLeaf().view.draft =
        "Before\n<img>\n🪁 Hi \nsky!\nAfter\n*raw*\nOutside";
      window.opened = null;
    });
    await query.fill(" Hi ");
    await query.press("Shift+Enter");
    await page.keyboard.insertText("sky");
    assert.equal(await query.inputValue(), " Hi \nsky");
    await expectHits(1);
    await query.press("ArrowUp");
    await query.press("ArrowDown");
    assert.equal(await query.evaluate((el) => el.ownerDocument.activeElement === el), true);
    await query.press("ArrowDown");
    assert.equal(await page.locator(".ps-file:focus").count(), 1);
    const expand = page.getByRole("button", { name: "Show context" });
    if (mobile) await expand.tap();
    else await expand.press("Enter");
    assert.equal(await hits.locator(".ps-line").textContent(), "3–4");
    assert.equal(
      await page.locator(".ps-group mark").count(),
      1,
      "Expanding text shows the match once",
    );
    const context = page.locator(".ps-context");
    await context.waitFor();
    await page.setViewportSize({ width: 200, height: 650 });
    const available = await context.evaluate((body) => {
      const line = body.parentElement.querySelector(".ps-line");
      const old = line.textContent;
      line.textContent = "12001–12002";
      const width = body.clientWidth;
      line.textContent = old;
      return width;
    });
    assert.ok(available >= 90, "Context must remain readable beside long line numbers");
    await page.setViewportSize({ width: startingWidth, height: 800 });
    assert.equal(await context.textContent(), "Before\n<img>\n🪁 Hi \nsky!\nAfter\n*raw*");
    assert.equal(await context.locator("mark").textContent(), " Hi \nsky");
    assert.equal(await context.locator("img").count(), 0);
    assert.equal(await page.evaluate(() => window.opened), null);
    await page.evaluate(() => {
      const { vault } = window.app;
      window.reads = [];
      const read = vault.cachedRead;
      vault.cachedRead = async (file) => {
        window.reads.push(file.path);
        if (file.path === "Live.md" && file.text === "pending")
          return new Promise((resolve) => {
            window.finishRead = resolve;
          });
        if (file.text === "offline") throw Error("offline");
        return read(file);
      };
      vault.create("Live.md", "pending");
    });
    await page.waitForFunction(() => window.finishRead);
    await page.evaluate(() => {
      const { vault } = window.app;
      vault.modify(vault.getFileByPath("Live.md"), " Hi \r\nsky");
    });
    await expectStatus("2 matches in 2 files");
    await page.evaluate(() => {
      window.finishRead("no matches");
      const { vault } = window.app;
      vault.modify(vault.getFileByPath("Drafts/Weather.md"), " Hi \r\nsky");
    });
    await expectStatus("3 matches in 3 files");
    assert.deepEqual(await page.evaluate(() => window.reads), [
      "Live.md",
      "Live.md",
      "Drafts/Weather.md",
    ]);
    assert.equal(await context.isVisible(), true);
    await press(page.getByRole("button", { name: "Hide context" }));
    await context.waitFor({ state: "hidden" });
    await press(hits.filter({ hasText: "🪁" }));
    await page.waitForFunction(() => window.selectionRange[1].line === 3);
    assert.deepEqual(await page.evaluate(() => window.selectionRange), [
      { line: 2, ch: 2 },
      { line: 3, ch: 3 },
    ]);
    const stalePanel = await page.evaluate(async () => {
      const { workspace, vault } = window.app;
      document.querySelector(".ps-show-context").click();
      workspace.edit("other");
      vault.remove(vault.getFileByPath("Live.md"));
      vault.modify(vault.getFileByPath("Drafts/Weather.md"), "offline");
      await new Promise((resolve) => setTimeout(resolve, 0));
      return !!document.querySelector(".ps-context");
    });
    assert.equal(stalePanel, false, "Do not display text fetched before an editor change");
    await expectStatus("No matches");
    await page.evaluate(() => {
      window.app.vault.getFileByPath("Drafts/Weather.md").text = " Hi \nsky";
    });
    await press(page.getByRole("button", { name: "1 unreadable. Retry" }));
    await expectStatus("1 match in 1 file");
    await toggle(".ps-regex");
    await query.fill(" Hi \\nsky$");
    await expectHits(1);
    await page.evaluate(() => window.app.workspace.edit(" Hi \nsky"));
    await expectStatus("2 matches in 2 files");
    await toggle(".ps-regex");
    await page.evaluate(() => {
      const { workspace, vault } = window.app;
      workspace.edit(vault.getFileByPath("Fieldwork/Light.md").text);
    });
    await query.fill("Blue sky");
    await toggle(".ps-filter");
    await page.fill(".ps-include", "Fieldwork/");
    await expectHits(2);
    await page.evaluate(() => {
      window.opened = null;
      const vault = window.app.vault;
      const oldHit = document.querySelector(".ps-hit");
      vault.rename(vault.getFileByPath("Fieldwork/Light.md"), "Design/Outside.md");
      oldHit.click();
    });
    await expectStatus("No notes in this scope");
    assert.equal(await page.evaluate(() => window.opened), null);
    await page.evaluate(() => {
      const { vault } = window.app;
      vault.rename(vault.getFileByPath("Design/Outside.md"), "Fieldwork/Back.md");
    });
    await expectStatus("2 matches in 1 file");
    await page.getByRole("button", { name: "Fieldwork/Back.md" }).waitFor();
    await toggle(".ps-clear");
    assert.equal(await query.inputValue(), "");
    await page.evaluate(() => {
      window.Worker = class {
        postMessage() {
          queueMicrotask(() => this.onerror(new Event("error")));
        }
        terminate() {}
      };
    });
    await page.fill(".ps-include", "");
    await toggle(".ps-filter");
    await query.fill("Blue sky");
    await expectHits(3);
    await toggle(".ps-word");
    await expectHits(2);
    await toggle(".ps-regex");
    await expectStatus(/Regex timed out/);
    await toggle(".ps-regex");
    await expectHits(2);
    // Closing the sidebar while a note opens must invalidate its pending navigation.
    await page.evaluate(async () => {
      const leaf = window.app.workspace.getLeaf();
      let release;
      leaf.openFile = (file) => {
        leaf.view.file = file;
        leaf.view.editor.getRange = () => "changed";
        return new Promise((resolve) => {
          release = resolve;
        });
      };
      document.querySelector(".ps-hit").click();
      await window.view.onClose();
      window.app.vault.getMarkdownFiles = () => {
        window.scannedAfterClose = true;
        return [];
      };
      release();
      await new Promise((r) => setTimeout(r, 60));
    });
    assert.equal(await page.evaluate(() => !!window.scannedAfterClose), false);
    assert.deepEqual(errors, []);
    console.log(`${engine.name()} ${mobile ? "touch" : "desktop"} passed`);
  } finally {
    await browser.close();
  }
}

await verify(chromium, false);
await verify(webkit, true);

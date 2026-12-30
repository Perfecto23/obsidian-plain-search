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
      getLine: (line) => this.file.text.split("\n")[line],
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
    workspace: { getLeaf: () => editorLeaf, leftSplit: { collapse() {} } },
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
    await query.fill("Blue sky");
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
    await toggle(".ps-collapse");
    assert.equal(await page.locator(".ps-hit:visible").count(), 0);
    await toggle(".ps-collapse");
    assert.equal(await page.locator(".ps-hit:visible").count(), 73);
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
    await toggle(".ps-filter");
    await page.fill(".ps-include", "Fieldwork/");
    await expectHits(2);
    await page.evaluate(() => {
      window.opened = null;
      const vault = window.app.vault;
      vault.rename(vault.getFileByPath("Fieldwork/Light.md"), "Design/Outside.md");
    });
    await press(hit);
    await expectStatus("No notes in this scope");
    assert.equal(await page.evaluate(() => window.opened), null);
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
        leaf.view.editor.getLine = () => "changed";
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

import { ItemView, MarkdownView, Notice, Platform, Plugin, setIcon, type TFile } from "obsidian";
import { controls } from "./dom.ts";
import { t } from "./labels.ts";
import { context, selectionPreview, type Hit, type Query } from "./matcher.ts";
import { pathFilter } from "./paths.ts";
import { Results } from "./results.ts";
import { createRunner, PatternError, WorkerError } from "./runner.ts";
import { type Group, scan, TextCache } from "./search.ts";

const VIEW = "plain-search";

export default class PlainSearch extends Plugin {
  override onload() {
    this.registerView(VIEW, (leaf) => new SearchView(leaf));
    this.addCommand({ id: "open", name: t.open, callback: () => void this.show() });
    this.addRibbonIcon("text-search", t.title, () => void this.show());
  }

  private async show() {
    const ws = this.app.workspace;
    let leaf = ws.getLeavesOfType(VIEW)[0];
    if (!leaf) {
      leaf = ws.getLeftLeaf(false) ?? ws.getLeaf("tab");
      await leaf.setViewState({ type: VIEW, active: true });
    }
    await ws.revealLeaf(leaf);
    if (leaf.view instanceof SearchView) leaf.view.focus();
  }
}

class SearchView extends ItemView {
  private ui!: ReturnType<typeof controls>;
  private cache!: TextCache<TFile>;
  private job?: AbortController;
  private cancelTimer?: () => void;
  private composing = false;
  private folded = false;
  private editors = new Map<TFile, () => string | undefined>();
  private update?: (path: string) => void;
  private query: Query = { text: "", caseSensitive: false, wholeWord: false, regex: false };

  override getViewType() {
    return VIEW;
  }
  override getDisplayText() {
    return t.title;
  }
  override getIcon() {
    return "text-search";
  }

  focus() {
    this.ui.query.focus();
    this.ui.query.select();
  }

  override async onOpen() {
    const ui = (this.ui = controls(this.contentEl));
    const { vault, workspace } = this.app;
    this.cache = new TextCache(
      (f) => vault.cachedRead(f),
      (Platform.isMobile ? 18 : 128) * 1024 * 1024,
      (file) => this.editors.get(file)?.(),
    );
    for (const el of [ui.query, ui.include, ui.exclude]) {
      el.addEventListener("compositionstart", () => {
        this.composing = true;
      });
      el.addEventListener("compositionend", () => {
        this.composing = false;
        this.schedule();
      });
      el.oninput = () => {
        if (!this.composing) this.schedule();
      };
    }
    this.contentEl.onkeydown = (event) => this.key(event);
    const keys = ["caseSensitive", "wholeWord", "regex"] as const;
    ui.options.forEach((el, i) => {
      const key = keys[i]!;
      el.onclick = () => {
        this.query[key] = !this.query[key];
        el.setAttribute("aria-pressed", String(this.query[key]));
        this.schedule(0);
      };
    });
    ui.clear.onclick = () => {
      ui.query.value = "";
      this.schedule();
      ui.query.focus();
    };
    ui.filter.onclick = () => {
      ui.paths.hidden = !ui.paths.hidden;
      ui.filter.setAttribute("aria-expanded", String(!ui.paths.hidden));
      if (!ui.paths.hidden) ui.include.focus();
    };
    ui.collapse.onclick = () => {
      this.folded = !this.folded;
      this.results?.fold(this.folded);
      setIcon(ui.collapse, this.folded ? "chevrons-up-down" : "chevrons-down-up");
      ui.collapse.title = this.folded ? t.expand : t.collapse;
      ui.collapse.setAttribute("aria-label", ui.collapse.title);
    };
    ui.refresh.onclick = () => {
      this.cache.clear();
      this.schedule(0);
    };
    this.registerEvent(workspace.on("layout-change", () => this.openEditors()));
    this.registerEvent(
      workspace.on("editor-change", (editor, info) => {
        const file = info.file;
        if (!file) return;
        this.editors.set(file, () => (info.file === file ? editor.getValue() : undefined));
        this.changed(file.path);
      }),
    );
    this.registerEvent(vault.on("create", (file) => this.changed(file.path)));
    this.registerEvent(vault.on("delete", (file) => this.changed(file.path)));
    this.registerEvent(vault.on("modify", (file) => this.changed(file.path)));
    this.registerEvent(
      vault.on("rename", (file, previous) => {
        this.changed(previous);
        this.changed(file.path);
      }),
    );
  }

  private results?: Results;

  private key(event: KeyboardEvent) {
    // Some IMEs dispatch a final keydown with 229 after compositionend clears isComposing.
    if (event.isComposing || this.composing || event.keyCode === 229) return;
    const { query, list } = this.ui;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (event.target !== query) this.focus();
      else if (query.value) {
        query.value = "";
        this.schedule();
      } else query.blur();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && event.target === query) {
      event.preventDefault();
      if (Platform.isMobile) query.blur();
      if (this.cancelTimer) this.schedule(0);
      else if (Platform.isMobile) return;
      else list.querySelector<HTMLButtonElement>(".ps-rows:not([hidden]) .ps-hit")?.click();
      return;
    }
    if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
    if (event.target === query) {
      if (event.shiftKey) return;
      if (event.key === "ArrowUp" && query.value.slice(0, query.selectionStart).includes("\n"))
        return;
      if (event.key === "ArrowDown" && query.value.slice(query.selectionEnd).includes("\n")) return;
    }
    const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>("button")).filter(
      (b) => !b.hidden && !b.closest("[hidden]"),
    );
    const index = buttons.findIndex((b) => b === event.target);
    if (index < 0 && event.target !== query) return;
    event.preventDefault();
    const next = index + (event.key === "ArrowDown" ? 1 : -1);
    if (next < 0) query.focus();
    else buttons[next]?.focus();
  }

  private openEditors() {
    this.editors.clear();
    const ws = this.app.workspace;
    for (const { view } of ws.getLeavesOfType("markdown")) {
      if (!(view instanceof MarkdownView) || !view.file || view.getMode() === "preview") continue;
      const file = view.file;
      this.editors.set(file, () =>
        view.file === file && view.getMode() !== "preview" ? view.editor.getValue() : undefined,
      );
    }
    const active = ws.activeEditor;
    if (
      active?.file &&
      active.editor &&
      !(active instanceof MarkdownView && active.getMode() === "preview")
    ) {
      const file = active.file;
      this.editors.set(file, () => (active.file === file ? active.editor?.getValue() : undefined));
    }
  }

  private changed(path: string) {
    this.cache.forget(path);
    if (path.toLowerCase().endsWith(".md")) this.update?.(path);
  }

  private schedule(wait = Platform.isMobile ? 260 : 150) {
    this.stop();
    const ui = this.ui;
    ui.warning.hidden = true;
    this.query.text = ui.query.value;
    ui.query.rows = Math.min(4, this.query.text.split("\n", 4).length);
    ui.clear.hidden = !this.query.text;
    ui.list.replaceChildren();
    ui.list.scrollTop = 0;
    ui.filter.classList.toggle(
      "ps-active",
      Boolean(ui.include.value.trim() || ui.exclude.value.trim()),
    );
    ui.status.textContent = this.query.text ? t.searching : t.empty;
    ui.status.classList.remove("ps-error");
    if (!this.query.text) {
      this.cache.clear();
      return;
    }
    const job = (this.job = new AbortController());
    // A sidebar can move to another window before the debounce expires.
    const win = this.contentEl.win;
    const timer = win.setTimeout(() => {
      this.cancelTimer = undefined;
      this.search(job.signal);
    }, wait);
    this.cancelTimer = () => win.clearTimeout(timer);
  }

  private renderResults(query: Query, signal: AbortSignal) {
    const read = async (group: Group<TFile>) => {
      if (signal.aborted || !this.current(group)) return;
      try {
        const text = await this.cache.get(group.source.file, signal);
        if (!signal.aborted && this.current(group)) return text;
      } catch {
        if (!signal.aborted && this.current(group)) this.changed(group.source.path);
      }
    };
    return new Results(this.ui.list, {
      open: (group, hit, tab) =>
        void this.openHit(group, hit, tab, signal).catch(() => {
          if (!signal.aborted) new Notice(t.unavailable);
        }),
      context: async (group, hit) => {
        const text = await read(group);
        if (text !== undefined) return context(text, hit);
      },
      more: async (group, n) => {
        const text = await read(group);
        if (text === undefined || signal.aborted) return [];
        let run: ReturnType<typeof createRunner> | undefined;
        try {
          run = createRunner(query, signal);
          const [page] = await run([text], n, group.hits.length);
          return !signal.aborted && this.current(group) ? page!.hits : [];
        } catch (error) {
          if (!signal.aborted) new Notice(error instanceof WorkerError ? t.stopped : t.error);
          return [];
        } finally {
          run?.dispose?.();
        }
      },
    });
  }

  private search(signal: AbortSignal) {
    const { list, status, include, exclude, warning } = this.ui;
    const query = { ...this.query };
    const within = pathFilter(include.value, exclude.value);
    // Obsidian exposes its exclusion check at runtime but not in its public typings.
    const metadata = this.app.metadataCache as { isUserIgnored?: (path: string) => boolean };
    const allowed = (file: TFile) => within(file.path) && !metadata.isUserIgnored?.(file.path);
    this.openEditors();
    const vault = this.app.vault;
    const files = vault
      .getMarkdownFiles()
      .filter(allowed)
      .sort((a, b) => b.stat.mtime - a.stat.mtime || a.path.localeCompare(b.path));
    const scope = new Set(files.map((f) => f.path));
    const failures = new Set<string>();
    const results = (this.results = this.renderResults(query, signal));
    results.fold(this.folded);

    let progress: number | undefined = 0;
    const report = () => {
      const label = results.count ? t.counts(results.count, results.total) : t.searching;
      if (progress !== undefined) status.textContent = label + " · " + progress + "%";
      else if (results.count) status.textContent = label;
      else status.textContent = scope.size ? t.notFound : t.noFiles;
      warning.hidden = !failures.size;
      warning.textContent = t.failed(failures.size);
      warning.setAttribute("aria-label", warning.textContent);
    };
    const scanFiles = async (batch: TFile[]) => {
      let last = 0;
      try {
        await scan(
          batch,
          this.cache,
          () => createRunner(query, signal),
          signal,
          ({ groups, scanned, failed }) => {
            results.update(groups, failed);
            for (const path of failed) failures.add(path);
            for (const group of groups) failures.delete(group.source.path);
            if (batch === files && performance.now() - last > 100) {
              progress = Math.floor((100 * scanned) / files.length);
              report();
              last = performance.now();
            }
          },
          Platform.isMobile ? 6 : 20,
        );
        if (batch === files) progress = undefined;
        if (!signal.aborted) report();
      } catch (error) {
        if (signal.aborted) return;
        this.stop();
        list.replaceChildren();
        warning.hidden = true;
        status.classList.add("ps-error");
        status.textContent =
          error instanceof PatternError
            ? t.badPattern
            : error instanceof WorkerError
              ? t.stopped
              : t.error;
      }
    };
    const pending = new Set<string>();
    let cancel: (() => void) | undefined;
    signal.addEventListener("abort", () => cancel?.(), { once: true });
    this.update = (path) => {
      pending.add(path);
      cancel?.();
      const win = this.contentEl.win;
      const timer = win.setTimeout(() => {
        const changed: TFile[] = [],
          removed: string[] = [];
        for (const path of pending) {
          const file = vault.getFileByPath(path);
          if (file && allowed(file)) {
            scope.add(path);
            changed.push(file);
          } else {
            scope.delete(path);
            failures.delete(path);
            removed.push(path);
          }
        }
        pending.clear();
        if (removed.length) results.update([], removed);
        if (changed.length) void scanFiles(changed);
        else report();
      }, 120);
      cancel = () => win.clearTimeout(timer);
    };
    warning.onclick = () => {
      for (const path of failures) this.changed(path);
    };
    void scanFiles(files);
  }

  private current({ source }: Group<TFile>) {
    return this.cache.current(source) && this.app.vault.getFileByPath(source.path) === source.file;
  }

  private async openHit(group: Group<TFile>, hit: Hit, tab: boolean, signal: AbortSignal) {
    if (signal.aborted || !this.current(group)) return;
    const { workspace } = this.app;
    const target = workspace.getLeaf(tab ? "tab" : false);
    const { from, to } = hit;
    if (Platform.isMobile) {
      this.ui.query.blur();
      workspace.leftSplit.collapse();
    }
    await target.openFile(group.source.file, { active: true, eState: { line: from.line } });
    if (signal.aborted || !this.current(group)) return;
    const view = target.view;
    if (!(view instanceof MarkdownView) || view.file !== group.source.file) return;
    if (view.getMode() === "preview") return;
    const editor = view.editor;
    if (selectionPreview(editor.getRange(from, to)) !== hit.match) {
      new Notice(t.moved);
      this.changed(group.source.path);
      return;
    }
    editor.setSelection(from, to);
    editor.scrollIntoView({ from, to }, true);
  }

  private stop() {
    this.cancelTimer?.();
    this.cancelTimer = undefined;
    this.job?.abort();
    this.job = undefined;
    this.results = undefined;
    this.ui.warning.onclick = null;
    this.update = undefined;
  }

  override async onClose() {
    this.stop();
    this.cache.clear();
    this.editors.clear();
    this.contentEl.onkeydown = null;
    this.contentEl.replaceChildren();
  }
}

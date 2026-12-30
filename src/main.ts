import { ItemView, MarkdownView, Notice, Platform, Plugin, setIcon, type TFile } from "obsidian";
import { controls } from "./dom.ts";
import { t } from "./labels.ts";
import { type Hit, type Query } from "./matcher.ts";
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
  private dirty = false;
  private failures = 0;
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
    const vault = this.app.vault;
    this.cache = new TextCache(
      (f) => vault.cachedRead(f),
      (Platform.isMobile ? 18 : 128) * 1024 * 1024,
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
    ui.refresh.onclick = ui.warning.onclick = () => this.schedule(0);
    this.registerEvent(vault.on("create", (file) => this.changed(file.path)));
    this.registerEvent(vault.on("delete", (file) => this.changed(file.path)));
    this.registerEvent(vault.on("modify", (file) => this.changed(file.path)));
    this.registerEvent(
      vault.on("rename", (file, previous) => {
        this.cache.forget(previous);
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
    if (event.key === "Enter" && event.target === query) {
      event.preventDefault();
      if (Platform.isMobile) query.blur();
      if (this.cancelTimer) this.schedule(0);
      else if (Platform.isMobile) return;
      else list.querySelector<HTMLButtonElement>(".ps-rows:not([hidden]) .ps-hit")?.click();
      return;
    }
    if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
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

  private changed(path: string) {
    this.cache.forget(path);
    if (!this.job || !path.toLowerCase().endsWith(".md")) return;
    this.dirty = true;
    this.warning();
  }

  private warning() {
    const { warning } = this.ui;
    warning.hidden = !this.failures && !this.dirty;
    warning.textContent = this.failures ? t.failed(this.failures) : t.stale;
    warning.setAttribute("aria-label", warning.textContent);
  }

  private schedule(wait = Platform.isMobile ? 260 : 150) {
    this.stop();
    const ui = this.ui;
    this.dirty = false;
    this.failures = 0;
    this.warning();
    this.query.text = ui.query.value;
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
      void this.search(job.signal).catch((error) => {
        if (job.signal.aborted) return;
        this.stop();
        ui.list.replaceChildren();
        ui.status.classList.add("ps-error");
        ui.status.textContent =
          error instanceof PatternError
            ? t.badPattern
            : error instanceof WorkerError
              ? t.stopped
              : t.error;
      });
    }, wait);
    this.cancelTimer = () => win.clearTimeout(timer);
  }

  private async search(signal: AbortSignal) {
    const { list, status, include, exclude } = this.ui;
    const query = { ...this.query };

    const within = pathFilter(include.value, exclude.value);
    // Obsidian exposes its exclusion check at runtime but not in its public typings.
    const metadata = this.app.metadataCache as { isUserIgnored?: (path: string) => boolean };
    const files = this.app.vault
      .getMarkdownFiles()
      .filter((f) => within(f.path) && !metadata.isUserIgnored?.(f.path))
      .sort((a, b) => b.stat.mtime - a.stat.mtime || a.path.localeCompare(b.path));
    const results = (this.results = new Results(list, {
      open: (group, hit, tab) =>
        void this.openHit(group, hit, tab, signal).catch(() => {
          if (!signal.aborted) new Notice(t.unavailable);
        }),
      more: async (group, n) => {
        if (!this.current(group)) return [];
        const child = new AbortController();
        const cancel = () => child.abort();
        signal.addEventListener("abort", cancel, { once: true });
        try {
          const text = await this.cache.get(group.file, signal);
          if (signal.aborted) return [];
          const [page] = await createRunner(query, child.signal)([text], n, group.hits.length);
          return !signal.aborted && this.current(group) ? page!.hits : [];
        } catch (error) {
          if (!signal.aborted) new Notice(error instanceof WorkerError ? t.stopped : t.error);
          return [];
        } finally {
          signal.removeEventListener("abort", cancel);
          cancel();
        }
      },
    }));
    results.fold(this.folded);
    let last = 0;
    const run = createRunner(query, signal);
    try {
      await scan(
        files,
        this.cache,
        run,
        signal,
        ({ groups, scanned, failed }) => {
          results.append(groups);
          this.failures = failed;
          if (performance.now() - last > 100) {
            status.textContent =
              (results.count ? t.counts(results.count, results.total) : t.searching) +
              " · " +
              Math.floor((100 * scanned) / files.length) +
              "%";
            last = performance.now();
          }
        },
        Platform.isMobile ? 6 : 20,
      );
    } finally {
      run.dispose?.();
    }
    if (signal.aborted) return;
    status.textContent = results.count
      ? t.counts(results.count, results.total)
      : files.length
        ? t.notFound
        : t.noFiles;
    this.warning();
  }

  private current({ file, path, mtime }: Group<TFile>) {
    if (
      file.path === path &&
      file.stat.mtime === mtime &&
      this.app.vault.getFileByPath(path) === file
    )
      return true;
    new Notice(t.moved);
    this.schedule(0);
    return false;
  }

  private async openHit(group: Group<TFile>, hit: Hit, tab: boolean, signal: AbortSignal) {
    if (!this.current(group)) return;
    const { workspace } = this.app;
    const target = workspace.getLeaf(tab ? "tab" : false);
    const from = { line: hit.line, ch: hit.ch };
    const to = { line: hit.line, ch: hit.ch + hit.length };
    if (Platform.isMobile) {
      this.ui.query.blur();
      workspace.leftSplit.collapse();
    }
    await target.openFile(group.file, { active: true, eState: { line: hit.line } });
    if (signal.aborted || !this.current(group)) return;
    const view = target.view;
    if (!(view instanceof MarkdownView) || view.file !== group.file) return;
    if (view.getMode() === "preview") return;
    const editor = view.editor;
    const row = editor.getLine(hit.line);
    if (
      !row ||
      !row.slice(from.ch, to.ch).startsWith(hit.match.slice(0, Math.min(90, hit.length)))
    ) {
      this.cache.forget(group.file.path);
      new Notice(t.moved);
      this.schedule(0);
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
  }

  override async onClose() {
    this.stop();
    this.cache.clear();
    this.contentEl.onkeydown = null;
    this.contentEl.replaceChildren();
  }
}

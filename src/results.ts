import { setIcon, type TFile } from "obsidian";
import type { Excerpt, Hit } from "./matcher.ts";
import type { Group } from "./search.ts";
import { t } from "./labels.ts";
import { add, button } from "./dom.ts";

const PAGE = 40;
const STEP = 30;
type Result = Group<TFile>;
interface Events {
  open: (group: Result, hit: Hit, newTab: boolean) => void;
  more: (group: Result, n: number) => Promise<Hit[]>;
  context: (group: Result, hit: Hit) => Promise<Excerpt | undefined>;
}

export class Results {
  private list: HTMLElement;
  private events: Events;
  private groups = new Map<
    string,
    { group: Result; row?: { wrap: HTMLElement; toggle: (open: boolean) => void } }
  >();
  private max = PAGE;
  private next: HTMLButtonElement;
  private folded = false;
  count = 0;

  constructor(list: HTMLElement, events: Events) {
    this.list = list;
    this.events = events;
    this.next = button(list, "ps-more", "");
    this.next.hidden = true;
    this.next.onclick = () => {
      const start = this.max;
      this.max += PAGE;
      this.draw();
      list.querySelectorAll<HTMLButtonElement>(".ps-file")[start]?.focus();
    };
  }
  get total() {
    return this.groups.size;
  }

  update(groups: Result[], removed: string[] = []) {
    const remove = (path: string) => {
      const old = this.groups.get(path);
      if (!old) return;
      this.count -= old.group.count;
      old.row?.wrap.remove();
      this.groups.delete(path);
    };
    for (const path of removed) remove(path);
    for (const group of groups) {
      const path = group.source.path;
      if (!group.count) {
        remove(path);
        continue;
      }
      const old = this.groups.get(path);
      this.count += group.count - (old?.group.count ?? 0);
      if (old?.row) {
        const row = this.render(group);
        old.row.wrap.replaceWith(row.wrap);
        this.groups.set(path, { group, row });
      } else this.groups.set(path, { group });
    }
    this.draw();
  }

  fold(folded: boolean) {
    this.folded = folded;
    for (const { row } of this.groups.values()) row?.toggle(!folded);
  }

  private draw() {
    let shown = 0;
    for (const item of this.groups.values()) {
      if (shown === this.max) break;
      if (!item.row) {
        item.row = this.render(item.group);
        this.list.insertBefore(item.row.wrap, this.next);
      }
      shown++;
    }
    this.next.hidden = shown === this.total;
    this.next.textContent = t.moreFiles(Math.min(PAGE, this.total - shown));
    this.next.setAttribute("aria-label", this.next.textContent);
  }

  private addHit(parent: HTMLElement, group: Result, hit: Hit) {
    const actions = add(parent, "div", "ps-hit-actions");
    const row = add(actions, "button", "ps-hit");
    row.type = "button";
    row.title = hit.before + hit.match + hit.after;
    const first = hit.from.line + 1;
    const last = hit.to.line + 1;
    add(row, "span", "ps-line", first === last ? String(first) : first + "–" + last);
    const body = add(row, "span", "ps-text");
    row.onclick = (event) => this.events.open(group, hit, event.metaKey || event.ctrlKey);

    const toggle = button(actions, "ps-option ps-show-context", t.showContext);
    const show = (expanded?: Excerpt) => {
      const { before, match, after } = expanded ?? hit;
      const prefix = Array.from(before);
      body.replaceChildren(
        !expanded && prefix.length > 10 ? "…" + prefix.slice(-9).join("") : before,
      );
      add(body, "mark", "", match);
      body.append(after);
      body.classList.toggle("ps-context", !!expanded);
      toggle.title = expanded ? t.hideContext : t.showContext;
      toggle.setAttribute("aria-label", toggle.title);
      toggle.setAttribute("aria-expanded", String(!!expanded));
      setIcon(toggle, expanded ? "chevrons-down-up" : "chevrons-up-down");
    };
    show();
    toggle.onclick = async () => {
      if (body.classList.contains("ps-context")) return show();
      if (toggle.hasAttribute("aria-busy")) return;
      toggle.setAttribute("aria-busy", "true");
      try {
        const part = await this.events.context(group, hit);
        if (part && actions.isConnected) show(part);
      } finally {
        toggle.removeAttribute("aria-busy");
      }
    };
  }

  private render(group: Result) {
    const {
      source: { path },
      count,
      hits,
    } = group;
    const wrap = add(this.list, "div", "ps-group");
    const header = button(wrap, "ps-file", path);
    const arrow = add(header, "span", "ps-arrow");
    const name = add(header, "span", "ps-label");
    add(name, "span", "ps-name", path.slice(path.lastIndexOf("/") + 1, -3));
    const parent = path.slice(0, path.lastIndexOf("/") + 1);
    if (parent) add(name, "span", "ps-folder", parent.slice(0, -1));
    add(header, "span", "ps-count", String(count));
    const body = add(wrap, "div", "ps-rows");
    const toggle = (open: boolean) => {
      body.hidden = !open;
      header.setAttribute("aria-expanded", String(open));
      setIcon(arrow, open ? "chevron-down" : "chevron-right");
    };
    header.onclick = () => toggle(body.hidden);
    toggle(!this.folded);

    const more = button(body, "ps-more", "");
    const addRows = (rows: Hit[]) => {
      for (const hit of rows) this.addHit(body, group, hit);
      more.hidden = hits.length >= count;
      more.textContent = t.moreHits(Math.min(STEP, count - hits.length));
      more.setAttribute("aria-label", more.textContent);
      body.append(more);
    };
    more.onclick = async () => {
      more.disabled = true;
      try {
        const start = hits.length;
        const rows = await this.events.more(group, STEP);
        if (!rows.length || !wrap.isConnected) return;
        hits.push(...rows);
        addRows(rows);
        body.querySelectorAll<HTMLButtonElement>(".ps-hit")[start]?.focus();
      } finally {
        more.disabled = false;
      }
    };
    addRows(hits);
    return { wrap, toggle };
  }
}

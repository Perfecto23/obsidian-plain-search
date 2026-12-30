import { setIcon, type TFile } from "obsidian";
import { type Hit } from "./matcher.ts";
import type { Group } from "./search.ts";
import { t } from "./labels.ts";
import { add, button } from "./dom.ts";

const PAGE = 40;
const STEP = 30;
type Result = Group<TFile>;
interface Events {
  open: (group: Result, hit: Hit, newTab: boolean) => void;
  more: (group: Result, n: number) => Promise<Hit[]>;
}

function line(el: HTMLElement, hit: Hit) {
  const before = Array.from(hit.before);
  add(el, "span", "ps-line", String(hit.line + 1));
  const body = add(el, "span", "ps-text");
  body.append(before.length > 10 ? "…" + before.slice(-9).join("") : hit.before);
  add(body, "mark", "", hit.match);
  body.append(hit.after);
}

export class Results {
  private list: HTMLElement;
  private events: Events;
  private groups: Result[] = [];
  private drawn = 0;
  private max = PAGE;
  private next: HTMLButtonElement;
  private folded = false;
  private rows: Array<(open: boolean) => void> = [];
  count = 0;

  constructor(list: HTMLElement, events: Events) {
    this.list = list;
    this.events = events;
    this.next = button(list, "ps-more", "");
    this.next.hidden = true;
    this.next.onclick = () => {
      const start = this.drawn;
      this.max += PAGE;
      this.draw();
      list.querySelectorAll<HTMLButtonElement>(".ps-file")[start]?.focus();
    };
  }
  get total() {
    return this.groups.length;
  }

  append(groups: Result[]) {
    if (!groups.length) return;
    for (const group of groups) {
      this.count += group.count;
      this.groups.push(group);
    }
    this.draw();
  }

  fold(folded: boolean) {
    this.folded = folded;
    for (const change of this.rows) change(!folded);
  }

  private draw() {
    while (this.drawn < Math.min(this.max, this.groups.length)) {
      this.render(this.groups[this.drawn++]!);
    }
    this.next.hidden = this.drawn === this.groups.length;
    this.next.textContent = t.moreFiles(Math.min(PAGE, this.groups.length - this.drawn));
    this.next.setAttribute("aria-label", this.next.textContent);
  }

  private render(group: Result) {
    const { path, count, hits } = group;
    const wrap = this.list.ownerDocument.createElement("div");
    wrap.className = "ps-group";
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
    this.rows.push(toggle);
    toggle(!this.folded);

    const more = button(body, "ps-more", "");
    const addRows = (rows: Hit[]) => {
      for (const hit of rows) {
        const row = add(body, "button", "ps-hit");
        row.type = "button";
        row.title = hit.before + hit.match + hit.after;
        line(row, hit);
        row.onclick = (event) => this.events.open(group, hit, event.metaKey || event.ctrlKey);
      }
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
    this.list.insertBefore(wrap, this.next);
  }
}

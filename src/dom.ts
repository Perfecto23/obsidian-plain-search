import { setIcon } from "obsidian";
import { t } from "./labels.ts";

export function add<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  tag: K,
  cls: string,
  text?: string,
) {
  const el = parent.ownerDocument.createElement(tag);
  el.className = cls;
  if (text !== undefined) el.textContent = text;
  parent.appendChild(el);
  return el;
}

export function button(parent: HTMLElement, cls: string, label: string, icon?: string) {
  const el = add(parent, "button", cls);
  el.type = "button";
  el.title = label;
  el.setAttribute("aria-label", label);
  if (icon) setIcon(el, icon);
  return el;
}

function input(parent: HTMLElement, cls: string, label: string) {
  const el = add(parent, "input", cls);
  el.type = "search";
  el.placeholder = label;
  el.setAttribute("aria-label", label);
  el.autocomplete = "off";
  el.autocapitalize = "off";
  el.spellcheck = false;
  el.setAttribute("autocorrect", "off");
  el.enterKeyHint = "search";
  return el;
}

export function controls(root: HTMLElement) {
  root.replaceChildren();
  root.classList.add("plain-search");
  const head = add(root, "div", "ps-head");
  const field = add(head, "div", "ps-field");
  const entry = add(field, "div", "ps-entry");
  const query = input(entry, "ps-query", t.search);
  const clear = button(entry, "ps-clear", t.clear, "x");
  clear.hidden = true;
  const flags = add(field, "div", "ps-flags");
  const options = (["case", "word", "regex"] as const).map((name, i) => {
    const el = button(flags, "ps-option ps-" + name, t[name]);
    el.setAttribute("aria-pressed", "false");
    add(el, "span", "", ["Aa", "ab", ".*"][i]);
    return el;
  });
  const bar = add(head, "div", "ps-bar");
  const status = add(bar, "span", "ps-status", t.empty);
  status.setAttribute("role", "status");
  const actions = add(bar, "div", "ps-actions");
  const refresh = button(actions, "ps-option ps-refresh", t.refresh, "refresh-cw");
  const collapse = button(actions, "ps-option ps-collapse", t.collapse, "chevrons-down-up");
  const filter = button(actions, "ps-option ps-filter", t.filter, "list-filter");
  filter.setAttribute("aria-expanded", "false");
  const paths = add(head, "div", "ps-paths");
  paths.hidden = true;
  const include = input(paths, "ps-include", t.include);
  const exclude = input(paths, "ps-exclude", t.exclude);
  add(paths, "div", "ps-hint", t.hint);
  const warning = button(head, "ps-warning", t.refresh);
  warning.hidden = true;
  const list = add(root, "div", "ps-list");
  return {
    query,
    clear,
    options,
    refresh,
    collapse,
    filter,
    status,
    paths,
    include,
    exclude,
    warning,
    list,
  };
}

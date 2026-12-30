import { getLanguage } from "obsidian";

const zh = getLanguage().startsWith("zh");
export const t = {
  title: zh ? "原文搜索" : "Plain Search",
  open: zh ? "打开原文搜索" : "Open search",
  search: zh ? "搜索原文" : "Search text",
  clear: zh ? "清空搜索" : "Clear search",
  case: zh ? "区分大小写" : "Match case",
  word: zh ? "全词匹配" : "Match whole word",
  regex: zh ? "正则表达式" : "Use regular expression",
  filter: zh ? "筛选路径" : "Filter paths",
  include: zh ? "包含路径" : "Include paths",
  exclude: zh ? "排除路径" : "Exclude paths",
  hint: zh ? "用逗号分隔，* 匹配任意路径" : "Separate with commas. * matches any path.",
  refresh: zh ? "重新搜索" : "Refresh search",
  collapse: zh ? "全部折叠" : "Collapse all",
  expand: zh ? "全部展开" : "Expand all",
  empty: zh ? "输入原文，保留空格" : "Spaces match literally",
  searching: zh ? "搜索中…" : "Searching…",
  badPattern: zh ? "正则表达式无效" : "Invalid regular expression",
  stopped: zh
    ? "正则搜索超时或不可用，请简化表达式或关闭正则"
    : "Regex timed out or is unavailable. Simplify it or turn off regex.",
  error: zh ? "搜索失败，请重试" : "Search failed. Try again.",
  showContext: zh ? "展开上下文" : "Show context",
  hideContext: zh ? "收起上下文" : "Hide context",
  moved: zh ? "原文已更改，正在重新搜索" : "Text changed. Updating results.",
  unavailable: zh ? "无法打开笔记" : "Could not open note",
  notFound: zh ? "未找到匹配项" : "No matches",
  noFiles: zh ? "范围内没有笔记" : "No notes in this scope",
  moreFiles: (n: number) => (zh ? `再显示 ${n} 篇笔记` : `Show ${n} more files`),
  moreHits: (n: number) => (zh ? `再显示 ${n} 处匹配` : `Show ${n} more matches`),
  failed: (n: number) => (zh ? `${n} 篇未能读取，点此重试` : `${n} unreadable. Retry`),
  counts: (hits: number, files: number) =>
    zh
      ? `${files} 篇笔记，${hits} 处匹配`
      : `${hits} ${hits === 1 ? "match" : "matches"} in ${files} ${files === 1 ? "file" : "files"}`,
};

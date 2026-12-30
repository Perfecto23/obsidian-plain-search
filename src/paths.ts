// Plain text narrows by path fragment. With '*' the entire path must match.
// Consume literal pieces left to right to avoid backtracking in user-supplied filters.
function pattern(value: string) {
  if (!value.includes("*")) return (path: string) => path.includes(value);
  const parts = value.split("*");
  const first = parts.shift()!;
  const last = parts.pop()!;
  return (path: string) => {
    if (!path.startsWith(first) || !path.endsWith(last)) return false;
    let start = first.length;
    for (const piece of parts) {
      const index = path.indexOf(piece, start);
      if (index < 0) return false;
      start = index + piece.length;
    }
    return start <= path.length - last.length;
  };
}

function patterns(input: string) {
  return input
    .toLowerCase()
    .split(/[,，]/)
    .map((s) => s.trim().replace(/^\//, ""))
    .filter(Boolean)
    .map(pattern);
}

export function pathFilter(include: string, exclude: string) {
  const allow = patterns(include);
  const deny = patterns(exclude);
  return (value: string) => {
    const path = value.toLowerCase();
    return (!allow.length || allow.some((f) => f(path))) && !deny.some((f) => f(path));
  };
}

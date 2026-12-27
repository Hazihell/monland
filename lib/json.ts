function has<K extends string>(x: unknown, k: K): x is Record<K, unknown> {
  return typeof x === "object" && x !== null && k in x;
}

export function get(x: unknown, k: string): unknown {
  return has(x, k) ? x[k] : undefined;
}

export function str(x: unknown): string | undefined {
  return typeof x === "string" ? x : undefined;
}

export function text_of(x: unknown, or = ""): string {
  const shown = String(x);
  return x === undefined || x === null ? or : shown;
}

export function rec(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

// JSON text's value; null for none, or text that isn't JSON
export function parse(text: string | null): unknown {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return null;
  }
}

// takes text as it comes, and gives each line once it's whole
export function by_line(on: (line: string) => void): (chunk: string) => void {
  let rest = "";
  return (chunk) => {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop() ?? "";
    lines.forEach(on);
  };
}

export function list(x: unknown): unknown[] {
  return Array.isArray(x) ? x : [];
}

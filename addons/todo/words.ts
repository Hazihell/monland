type Op = " " | "-" | "+";

export type Piece = { text: string; differs: boolean };

const WORD = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;

function diffed(xs: string[], ys: string[]): Array<{ op: Op; text: string }> {
  const [n, m] = [xs.length, ys.length];
  const t = new Uint32Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      t[at(i, j)] = xs[i] === ys[j] ? t[at(i + 1, j + 1)] + 1 : Math.max(t[at(i + 1, j)], t[at(i, j + 1)]);
    }
  }
  const out: Array<{ op: Op; text: string }> = [];
  let [i, j] = [0, 0];
  while (i < n || j < m) {
    if (i < n && j < m && xs[i] === ys[j]) {
      out.push({ op: " ", text: xs[i] });
      [i, j] = [i + 1, j + 1];
    } else if (j === m || (i < n && t[at(i + 1, j)] >= t[at(i, j + 1)])) {
      out.push({ op: "-", text: xs[i++] });
    } else {
      out.push({ op: "+", text: ys[j++] });
    }
  }
  return out;
}

function joined(out: Piece[], { text, differs }: Piece): Piece[] {
  const last = out.at(-1);
  const before = out.at(-2);
  if (differs && text.trim() !== "" && last !== undefined && !last.differs && last.text.trim() === "" && before?.differs === true) {
    return [...out.slice(0, -2), { text: before.text + last.text + text, differs }];
  }
  const mark = differs && text.trim() !== "";
  return last?.differs === mark ? [...out.slice(0, -1), { text: last.text + text, differs: mark }] : [...out, { text, differs: mark }];
}

export function words(a: string, b: string): { was: Piece[]; now: Piece[] } {
  const all = diffed(a.match(WORD) ?? [], b.match(WORD) ?? []);
  const side = (op: Op) => all.filter((l) => l.op === " " || l.op === op).map((l) => ({ text: l.text, differs: l.op === op })).reduce(joined, []);
  return { was: side("-"), now: side("+") };
}

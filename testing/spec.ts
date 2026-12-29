type SpecGiven = { format: string; parts: Array<{ name: string; lines?: string[]; pictures?: Array<{ name: string; url: string }>; none?: string }>; not?: string; builder?: string };

export function feature(lines: string[], more: { not?: string; builder?: string } = {}): SpecGiven {
  return { format: "feature", parts: [{ name: "How it works", lines }, { name: "Architecture", none: "Nothing new runs." }, { name: "Design", none: "Nothing new shows." }], ...more };
}

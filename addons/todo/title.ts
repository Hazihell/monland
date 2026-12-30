const TITLE = 80;

// one from before titles had a limit, or typed long by the user, has no title
// yet: its text stands whole over its details
export const is_title = (text: string): boolean => text.length <= TITLE;

export const NO_TITLE = "A title is one line of at most " + TITLE + " characters: the rest goes in the details (note), and what you need from the user in need.";

export function details(text: string, note = ""): string {
  return note.includes(text) ? note : [text, note].filter((x) => x !== "").join("\n\n");
}

// a question that also opens the details is read once
export function details_after(ask: string | undefined, note: string | undefined): string | undefined {
  if (ask === undefined || note === undefined || !(note + "\n\n").startsWith(ask + "\n\n")) {
    return note;
  }
  return note.slice(ask.length).trim() || undefined;
}

const ENDS = /(?<=[.!?…]["'”’)\]]*)\s+(?=[\p{Lu}\p{N}"'“‘(["*`~#])/gu;
const SHORT_FORM = /(?:^|[\s(])(?:\p{L}|e\.g|i\.e|etc|vs|no|nr|dr|mr|mrs|ms|st|approx|ca|cf|ex|obs|sra?|dra?)\.$/iu;
const BEFORE_A_NUMBER = /(?:^|[\s(])(?:fig|art|p|pp|jan|feb|fev|mar|apr|abr|may|mai|jun|jul|aug|ago|sept?|set|oct|out|nov|dec|dez)\.$/iu;
const COUNTED = /^\S{1,3}[.)]$/;

// not one where a link, code or bold text would be cut in two
function is_whole(text: string): boolean {
  const many = (part: string) => text.split(part).length - 1;
  return many("[") === many("]") && many("(") === many(")") && many("`") % 2 === 0 && many("**") % 2 === 0 && many("~~") % 2 === 0;
}

export function first_sentence(text: string): string {
  const ends = [...text.matchAll(ENDS)].map(({ 0: gap, index }) => ({ said: text.slice(0, index), next: text.slice(index + gap.length) }));
  return ends.find(({ said, next }) => is_whole(said) && !SHORT_FORM.test(said) && !COUNTED.test(said) && !(/^\p{N}/u.test(next) && BEFORE_A_NUMBER.test(said)))?.said ?? text;
}

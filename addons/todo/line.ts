// what no one sees goes, but for what joins emoji and letters
const UNSEEN = /(?![\s\u200c\u200d\ufe0f])[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]/gu;

export function one_line(x: string): string {
  return x.replace(UNSEEN, "").replace(/\s+/g, " ").trim();
}

export function refuse(why: string | null | false): void {
  if (typeof why === "string") {
    throw new Error(why);
  }
}

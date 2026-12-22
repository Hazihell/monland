export function quoted(word: string): string {
  return "'" + word.replaceAll("'", "'\\''") + "'";
}

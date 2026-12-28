const CODES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[ -/]*[0-~])|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

export function plain(text: string): string {
  return text.replace(CODES, "").split("\n").map((line) => {
    const words = line.replace(/\r+$/, "");
    return words.slice(words.lastIndexOf("\r") + 1);
  }).join("\n");
}

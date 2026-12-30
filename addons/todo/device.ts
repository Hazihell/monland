export function keep_here(at: string, text: string | null): void {
  try {
    text === null ? localStorage.removeItem(at) : localStorage.setItem(at, text);
  } catch {
    // no room, or not allowed: it stands on the page only
  }
}

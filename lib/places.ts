export const RESERVED = ["edit", "look", "running", "todo", "memory", "tree", "addon", "s"];

// what follows a page's address: "/3", "?all=1", "#5"; no step out of it, as
// a browser reads one
export const PATH = /^(?!.*\/(?:\.|%2e){1,2}(?:[/?#]|$))(?:[/?#](?:[\w\-./~?#&=:,@+]|%[0-9a-f]{2})*)?$/i;

export function base_of(piece: { addon: string; address: string | null }, mon: string): string {
  return "/m/" + mon + "/" + (piece.address ?? "addon/" + piece.addon);
}

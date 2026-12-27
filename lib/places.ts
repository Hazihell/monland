// what stands after /m/<mon>/ in the app's own addresses, which no addon can claim
export const MON_PLACES = ["edit", "look", "running", "todo", "memory", "tree", "addon", "s"];

// what follows a page's address: "/3", "?all=1", "#5"; no step out of it, as
// a browser reads one
export const PATH = /^(?!.*\/(?:\.|%2e){1,2}(?:[/?#]|$))(?:[/?#][\w\-./~%?#&=:,@+]*)?$/i;

export function base_of(piece: { addon: string; address: string | null }, mon: string): string {
  return "/m/" + mon + "/" + (piece.address ?? "addon/" + piece.addon);
}

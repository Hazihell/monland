const OF_ITEM = /^\/(\d+)\/?(?=$|[?#])/;
const OF_HISTORY = /^\/history\/?(?=$|[?#])/;

export function item_of(path: string): number | null {
  const [, id] = OF_ITEM.exec(path) ?? [];
  return id === undefined ? null : Number(id);
}

// of a link, which may name the item in the list too: "#5"
export function linked_item(path: string): number | null {
  return item_of(path.replace("#", "/"));
}

export function is_history(path: string): boolean {
  return OF_HISTORY.test(path);
}

export function needs_in(path: string): boolean {
  return /[?&]needs=1(?=$|[&#])/.test(path);
}

const raw = (path: string, name: string) => new RegExp("[?&]" + name + "=([^&#]*)").exec(path)?.[1];

export function search_in(path: string): string {
  return new URLSearchParams("q=" + (raw(path, "q") ?? "")).get("q") ?? "";
}

export function history_path(search: string): string {
  return "/history" + (search === "" ? "" : "?q=" + encodeURIComponent(search));
}

// an item's page, which says which list it was opened from
export function item_path(id: number, list: string): string {
  return "/" + id + (is_history(list) ? "?history=" + (raw(list, "q") ?? "") : needs_in(list) ? "?needs=1" : "");
}

export function list_of(path: string): string | null {
  if (item_of(path) === null) {
    return path === "" || /^[?#]/.test(path) || is_history(path) ? path : null;
  }
  const past = raw(path, "history");
  return past !== undefined ? "/history" + (past === "" ? "" : "?q=" + past) : needs_in(path) ? "?needs=1" : "";
}

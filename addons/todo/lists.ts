const OF_ITEM = /^\/(\d+)(?:\/edit)?\/?(?=$|[?#])/;
const OF_EDIT = /^\/\d+\/edit\/?(?=$|[?#])/;
const OF_HISTORY = /^\/history\/?(?=$|[?#])/;

export function item_of(path: string): number | null {
  const [, id] = OF_ITEM.exec(path) ?? [];
  return id === undefined ? null : Number(id);
}

export function is_edit(path: string): boolean {
  return OF_EDIT.test(path);
}

// of a link, which may name the item in the list too: "#5"
export function linked_item(path: string): number | null {
  return item_of(path.replace("#", "/"));
}

export function is_history(path: string): boolean {
  return OF_HISTORY.test(path);
}

export type Only = "waiting" | "check" | null;

// which of a mon's items a list shows alone, null for all
export function only_in(path: string): Only {
  const [, name] = /[?&](needs|check)=1(?=$|[&#])/.exec(path) ?? [];
  return name === "needs" ? "waiting" : name === "check" ? "check" : null;
}

export function list_path(only: Only): string {
  return only === null ? "" : only === "check" ? "?check=1" : "?needs=1";
}

const raw = (path: string, name: string) => new RegExp("[?&]" + name + "=([^&#]*)").exec(path)?.[1];

export function search_in(path: string): string {
  return new URLSearchParams("q=" + (raw(path, "q") ?? "")).get("q") ?? "";
}

export function history_path(search: string): string {
  return "/history" + (search === "" ? "" : "?q=" + encodeURIComponent(search));
}

// an item's page, which says which list it was opened from
export function item_path(id: number, from: string, edit = false): string {
  const list = list_of(from) ?? "";
  return "/" + id + (edit ? "/edit" : "") + (is_history(list) ? "?history=" + (raw(list, "q") ?? "") : list_path(only_in(list)));
}

export function list_of(path: string): string | null {
  if (item_of(path) === null) {
    return path === "" || /^[?#]/.test(path) || is_history(path) ? path : null;
  }
  const past = raw(path, "history");
  return past !== undefined ? "/history" + (past === "" ? "" : "?q=" + past) : list_path(only_in(path));
}

import "./renamed.ts";
import { create } from "zustand";
import { type Colors, colors_apply, colors_keep, colors_read } from "./colors.ts";

type Prefs = Colors & { panel: boolean; list: boolean };

// the mon's column beside its chat on a wide screen, shown or hidden
const PANEL = "monland.panel";
// the mons' column on a wide screen, shown or hidden
const LIST = "monland.list";

export const usePrefs = create<Prefs>(() => ({ ...colors_read(), panel: localStorage.getItem(PANEL) !== "off", list: localStorage.getItem(LIST) !== "off" }));

export function prefs_set(next: Partial<Colors>): void {
  const p = { ...usePrefs.getState(), ...next };
  if (colors_keep(p)) {
    usePrefs.setState(p);
    colors_apply(p);
  }
}

export function panel_set(on: boolean): void {
  localStorage.setItem(PANEL, on ? "on" : "off");
  usePrefs.setState({ panel: on });
}

export function list_set(on: boolean): void {
  localStorage.setItem(LIST, on ? "on" : "off");
  usePrefs.setState({ list: on });
}

colors_apply(usePrefs.getState());

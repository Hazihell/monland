import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "@/kit/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@/kit/ui/toggle-group";
import { TooltipProvider } from "@/kit/ui/tooltip";
import { ACCENTS, prefs_set, usePrefs, type Theme } from "../src/prefs.ts";
import { Chat } from "./Chat.tsx";
import { Controls } from "./Controls.tsx";
import { Overlays } from "./Overlays.tsx";
import { Surfaces } from "./Surfaces.tsx";
import "./gallery.css";

const THEMES: Theme[] = ["system", "light", "dark"];

function Look(): ReactNode {
  const { accent, theme } = usePrefs();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <ToggleGroup aria-label="Theme" variant="outline" spacing={0} value={[theme]} onValueChange={([next]) => next !== undefined && prefs_set({ theme: next as Theme })}>
        {THEMES.map((t) => <ToggleGroupItem key={t} value={t} className="capitalize">{t}</ToggleGroupItem>)}
      </ToggleGroup>
      <ToggleGroup aria-label="Accent" className="flex-wrap" value={[accent]} onValueChange={([next]) => next !== undefined && prefs_set({ accent: next })}>
        {ACCENTS.map((hex) => <ToggleGroupItem key={hex} value={hex} size="sm" aria-label={"#" + hex}><i className="size-4 rounded-full" style={{ background: "#" + hex }} /></ToggleGroupItem>)}
      </ToggleGroup>
    </div>
  );
}

function Gallery(): ReactNode {
  return (
    <TooltipProvider>
      <Toaster>
        <main className="h-full overflow-y-auto">
          <div className="mx-auto flex max-w-6xl flex-col gap-10 px-4 py-8 md:px-8">
            <header className="flex flex-col gap-4">
              <h1 className="text-3xl font-extrabold tracking-tight">Kit gallery</h1>
              <Look />
            </header>
            <div className="grid items-start gap-10 lg:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-10"><Controls /><Overlays /></div>
              <div className="flex min-w-0 flex-col gap-10 text-sm"><Surfaces /><Chat /></div>
            </div>
          </div>
        </main>
      </Toaster>
    </TooltipProvider>
  );
}

const app = document.getElementById("app");
if (app === null) {
  throw new Error("the gallery has no #app");
}
createRoot(app).render(<StrictMode><Gallery /></StrictMode>);

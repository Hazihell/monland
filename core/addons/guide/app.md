A row in the mon menu and a page of its own in Monland, drawn by your React components. Experimental: it may still change, so ask before you build on it. `new` with `app` true makes one that works.

In `addon.json`:

```json
"app": {
  "experimental": true,
  "file": "app.tsx",
  "places": ["menu", "page"],
  "calls": [{ "name": "count", "info": "How many herons were seen.", "input": { "type": "object" }, "rerun": true }]
}
```

`app.tsx` exports one component per place:

```tsx
import { useEffect, useState } from "react";
import type { Piece } from "./monland.ts";

function useCount(monland: Piece["monland"]): string {
  const [count, setCount] = useState("–");
  useEffect(() => void monland.call("count").then(setCount, () => {}), [monland]);
  return count;
}

export function Menu({ monland }: Piece) {
  return <div className="flex justify-between">Herons <span className="text-muted-foreground tabular-nums">{useCount(monland)}</span></div>;
}

export function Page({ monland }: Piece) {
  return <p className="text-4xl font-bold">{useCount(monland)}</p>;
}
```

- menu, `Menu`: a row below "Its look" in every mon's menu on a phone, and in the panel beside the chat on a wide screen. With a page, the whole row opens it, so nothing in the row can be pressed. An icon is an `<svg className="size-5">` with `stroke="currentColor"`, then a `gap-(--row-gap)`.
- page, `Page`: at `/m/<mon>/addon/<id>`. Monland draws its head, with the addon's name and the way back.
- `monland.call(name, input)` runs the function of that name in `start`'s `tools` and gives its text, or throws its error. Only the `calls` in `addon.json` can be called, each within 60 seconds. `rerun`: true for one that only reads.
- `monland.open(to)` opens a mon's chat, or with `submon` that submon. to: `{ mon, submon }`, ids, such as one of what `usage()` gives (topic background). Call it only from the user's press, never by itself. It opens nothing else, and throws at what is no id. One archived meanwhile opens too, and says that it is. In a preview it does nothing.
- A row is drawn each time the menu opens, so give what isn't there yet its place, or the menu jumps. Ask again and again only while it is in view and `document.visibilityState` is "visible".
- Looks: Tailwind's classes, written whole in the code, with Monland's colors: `background`, `foreground`, `muted`, `muted-foreground`, `primary`, `destructive`, `success`, `border`. They follow light and dark by themselves. They work only inside your piece and in what its Base UI parts pop up.
- `react`, `cn`, `class-variance-authority` and each part of Base UI (`@base-ui/react/progress`) are Monland's own, with no package to add. Other packages are built in. One file comes out of it, so no `.css` or picture can be imported: put a picture in as an `<svg>`.
- It runs in the app's page, with the user's sign-in, and is no sandbox. One that crashes disappears alone; one that never ends a loop freezes the page until the user opens `/settings` and turns it off.

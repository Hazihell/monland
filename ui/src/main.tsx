import { TOP } from "./based.ts";
import { RouterProvider } from "@tanstack/react-router";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { router } from "./App.tsx";
import { boot } from "./monland.ts";
import "./app.css";

const app = document.getElementById("app");
if (app === null) {
  throw new Error("the page has no #app");
}
const Preview = lazy(() => import("./Preview.tsx").then((m) => ({ default: m.Preview })));
const preview = /^\/preview\/([\w-]+)$/.exec(location.pathname)?.[1];
createRoot(app).render(<StrictMode>{preview === undefined ? <RouterProvider router={router} /> : <Suspense><Preview id={preview} /></Suspense>}</StrictMode>);
// a notification's chat takes the place of the chat open, so back still
// lands on the list
preview === undefined && void boot((url) => (TOP.test(location.pathname) || TOP.test(new URL(url, location.origin).pathname) ? router.history.push(url) : router.history.replace(url)));

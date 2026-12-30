const CACHE = "monland-shell-{build}";
// the files a page needs to open offline, as the server names this build's
const SHELL = "{shell}".split(" ");
const PAGES = ["/", "/settings", "/new"];
// any script in the app can replace what the cache keeps, and a header it
// chose, as cross-origin-opener-policy, would let its page hold a window of /auth
const HEADERS = { "content-type": "text/html;charset=utf-8", "content-security-policy": "frame-ancestors 'none'" };
// a mon's replies in its one notification, newest first
const SHOWN = 5;

self.addEventListener("install", (ev) => {
  ev.waitUntil(caches.open(CACHE).then((cache) => Promise.allSettled(SHELL.map((path) => cache.add(path)))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (ev) => {
  ev.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (ev) => {
  const req = ev.request;
  const url = new URL(req.url);
  const opens = req.mode === "navigate";
  const page = opens && (PAGES.includes(url.pathname) || /^\/(m\/[a-z0-9]+(\/.*)?|settings\/addon\/.+)$/.test(url.pathname));
  if (req.method !== "GET" || url.origin !== location.origin || !(opens ? page : SHELL.includes(url.pathname))) {
    return;
  }
  ev.respondWith(kept(req, page ? "/" : url.pathname));
});

// a page or shell file comes from the cache at once, as it is this build's:
// a new build is a new worker, which caches its own; one the cache
// lacks comes from the network, and is kept
async function kept(req, key) {
  const cache = await caches.open(CACHE);
  const had = await cache.match(key);
  if (had !== undefined) {
    return req.mode === "navigate" ? new Response(had.body, { headers: HEADERS }) : had;
  }
  const res = await fetch(req.mode === "navigate" ? req.url : req, { cache: "no-cache" });
  if (res.ok) {
    await cache.put(key, res.clone());
  }
  return res;
}

// a reply of a mon: its name and chat; no picture, which Android would
// show on the right, not where a messaging app has it, but Monland's mark
// in the status bar
self.addEventListener("push", (ev) => {
  let msg = {};
  try {
    msg = ev.data?.json() ?? {};
  } catch {}
  ev.waitUntil(notify(msg));
});

// every push shows: the server pushes none for a chat in view.
// Pushes show one after another, each after the one before, failed or not:
// one that read a mon's notification while another was shown lost the
// other's line, even of another mon's
let showing = Promise.resolve();

function notify(msg) {
  showing = showing.catch(() => {}).then(() => show(msg));
  return showing;
}

// a push sent again (its first answer timed out) shows its line once
async function show(msg) {
  const url = typeof msg.url === "string" ? msg.url : "/";
  const tag = String(msg.tag ?? "monland");
  const text = String(msg.text ?? "");
  const had = (await self.registration.getNotifications({ tag })).flatMap((n) => n.body.split("\n")).filter((line) => line !== text);
  const body = [text, ...had].slice(0, SHOWN).join("\n");
  await self.registration.showNotification(String(msg.title ?? "Monland"), { body, tag, renotify: true, badge: "/badge.png?v=4", data: { url } });
}

// the push service renewed the subscription: the server gets the new one
self.addEventListener("pushsubscriptionchange", (ev) => {
  ev.waitUntil((async () => {
    const options = ev.oldSubscription?.options;
    const sub = ev.newSubscription ?? (options === undefined ? null : await self.registration.pushManager.subscribe(options));
    if (sub !== null) {
      await fetch("/api/webpush", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
    }
  })());
});

self.addEventListener("notificationclick", (ev) => {
  ev.notification.close();
  ev.waitUntil(open_chat(ev.notification.data?.url ?? "/"));
});

// an open app goes there itself, so its history stays one stack; another
// site's page opens in a window of its own
async function open_chat(url) {
  if (!url.startsWith("/")) {
    return self.clients.openWindow(url);
  }
  const [tab] = await self.clients.matchAll({ type: "window" });
  if (tab === undefined) {
    return self.clients.openWindow(url);
  }
  await tab.focus();
  return tab.postMessage({ go: url });
}

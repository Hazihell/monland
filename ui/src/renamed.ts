const OLD = "monhive.";

for (const store of [localStorage, sessionStorage]) {
  for (const key of Object.keys(store).filter((k) => k.startsWith(OLD))) {
    const value = store.getItem(key) ?? "";
    const now = "monland." + key.slice(OLD.length);
    store.removeItem(key);
    if (store.getItem(now) === null) {
      store.setItem(now, value);
    }
  }
}

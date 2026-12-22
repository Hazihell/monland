// what probe finds, asked at once and again each `every` ms: null, once ms
// are over or the signal is aborted, if the last time found nothing either
export async function until<T>(probe: () => T | null | false | Promise<T | null | false>, every: number, ms = Infinity, signal?: AbortSignal): Promise<T | null> {
  for (const end = Date.now() + ms; ; ) {
    const got = await probe();
    if (got !== null && got !== false) {
      return got;
    }
    if (Date.now() >= end || signal?.aborted === true) {
      return null;
    }
    await new Promise((ok) => setTimeout(ok, Math.min(every, end - Date.now())));
  }
}

// how long to wait before a try after `tries` that failed: 1 s, doubled at
// each, up to most
export function backoff(tries: number, most = Infinity): number {
  return Math.min(most, 1000 * 2 ** tries);
}

// only names of these lists: a stranger's browser says what it likes

const BROWSERS: Array<[RegExp, string]> = [
  [/\bEdg(A|iOS)?\//, "Edge"],
  [/\bOP[RTX]\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\b(Firefox|FxiOS)\//, "Firefox"],
  [/(\b|Headless)(Chrome|CriOS)\//, "Chrome"],
  // an app on an iPhone's Home Screen doesn't name Safari
  [/\bSafari\/|\biP(hone|ad)\b.*AppleWebKit\//, "Safari"],
];

const SYSTEMS: Array<[RegExp, string]> = [
  [/\biPhone\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\bAndroid\b/, "Android"],
  [/\bWindows\b/, "Windows"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bMacintosh\b/, "Mac"],
  [/\bLinux\b/, "Linux"],
];

export namespace Agent {

  export function what(req: Request): string {
    const agent = req.headers.get("user-agent") ?? "";
    const named = (list: Array<[RegExp, string]>) => list.find(([mark]) => mark.test(agent))?.[1];
    const system = named(SYSTEMS);
    return (named(BROWSERS) ?? "A browser") + (system === undefined ? "" : " on " + system);
  }

  export function called(what: string): string {
    return what.replace(/^the device /, "");
  }

  export function handheld(what: string): boolean {
    return / on (iPhone|iPad|Android)$/.test(what);
  }

}

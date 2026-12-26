import { settings, start } from "./monland.ts";

start({
  tools: {
    greet: ({ who }: { who: string }) => settings.greeting + ", " + who + "!",
    greeting: () => String(settings.greeting),
  },
});

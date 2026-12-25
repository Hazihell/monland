import { settings, start } from "./monland.ts";

start({
  tools: {
    greet: ({ who }: { who: string }) => settings.greeting + ", " + who + "!",
  },
});

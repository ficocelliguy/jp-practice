import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

// Separate from vite.config.ts, whose root is app/. The Worker imports prompts/*.md as text (a wrangler rule),
// so the same is done here.
export default defineConfig({
  plugins: [
    {
      name: "md-as-text",
      enforce: "pre",
      load(id) {
        if (id.endsWith(".md")) return `export default ${JSON.stringify(readFileSync(id, "utf8"))};`;
      },
    },
  ],
  test: {
    root: ".",
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});

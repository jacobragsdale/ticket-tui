import { basisPlugins, basisPreset, basisTest } from "@basis/ui/preset";
import { defineConfig } from "vite-plus";

export default defineConfig({
  // What each route may load, in kilobytes gzipped, which `vp run budget` holds the build to.
  ...basisPreset({
    budget: {
      "/": { css: 30, js: 300 },
      // The generated client every page loads grows with each route: 310, 2026-11-27.
      "/items": { css: 30, js: 310 },
      "/team": { css: 30, js: 300 },
      "/today": { css: 30, js: 300 },
      "/attention": { css: 30, js: 300 },
      "/hours": { css: 30, js: 300 },
      "/sprint": { css: 30, js: 300 },
      "/inbox": { css: 30, js: 310 },
      "/items/73001": { css: 30, js: 285 },
    },
  }),
  plugins: basisPlugins(),
  test: await basisTest(),
});

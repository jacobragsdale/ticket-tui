import { basisPlugins, basisPreset, basisTest } from "@basis/ui/preset";
import { defineConfig } from "vite-plus";

export default defineConfig({
  // What each route may load, in kilobytes gzipped, which `vp run budget` holds the build to.
  ...basisPreset({
    // Loose while the redesign's pages land; each is set to what it measures when they have.
    budget: {
      "/": { css: 34, js: 360 },
      "/items": { css: 34, js: 360 },
      "/team": { css: 34, js: 360 },
      "/today": { css: 34, js: 360 },
      "/attention": { css: 34, js: 360 },
      "/hours": { css: 34, js: 360 },
      "/sprint": { css: 34, js: 360 },
      "/inbox": { css: 34, js: 360 },
      "/insights": { css: 34, js: 360 },
      "/items/73001": { css: 34, js: 360 },
    },
  }),
  plugins: basisPlugins(),
  test: await basisTest(),
});

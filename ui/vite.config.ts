import { basisPlugins, basisPreset, basisTest } from "@basis/ui/preset";
import { defineConfig } from "vite-plus";

export default defineConfig({
  // What each route may load, in kilobytes gzipped, which `vp run budget` holds the build to.
  ...basisPreset({
    // 2026-11-27: every page's shell gained a header (the current sprint, the sync, the jump button), People and
    // Recent in the sidebar and the palette's go-to commands, about 5 kB of JavaScript and 0.1 kB of CSS; the jump
    // dialog itself loads when it first opens.
    budget: {
      "/": { css: 31, js: 300 },
      // The generated client every page loads grows with each route: 310, 2026-11-27.
      "/items": { css: 31, js: 316 },
      "/team": { css: 31, js: 303 },
      "/today": { css: 31, js: 300 },
      "/attention": { css: 31, js: 300 },
      "/hours": { css: 31, js: 300 },
      "/sprint": { css: 31, js: 300 },
      "/inbox": { css: 31, js: 310 },
      "/items/73001": { css: 31, js: 292 },
    },
  }),
  plugins: basisPlugins(),
  test: await basisTest(),
});

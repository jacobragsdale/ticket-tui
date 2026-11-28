import { basisPlugins, basisPreset, basisTest } from "@basis/ui/preset";
import { defineConfig } from "vite-plus";

export default defineConfig({
  // What each route may load, in kilobytes gzipped, which `vp run budget` holds the build to.
  ...basisPreset({
    // 2026-11-27, after the redesign: each route at what it measured plus a few kilobytes. The redesign added about
    // 45 kB of JavaScript to a page (the row table, links with hover cards, the charts, the shell's header and
    // sidebar) and 1 kB of CSS; the peek panel's details, the jump dialog, the Filter menu, completion, the summary
    // and the matrix each load when first used.
    budget: {
      "/": { css: 32, js: 295 },
      "/items": { css: 32, js: 360 },
      "/team": { css: 32, js: 349 },
      "/today": { css: 32, js: 351 },
      "/attention": { css: 32, js: 336 },
      "/hours": { css: 32, js: 333 },
      "/sprint": { css: 32, js: 362 },
      "/inbox": { css: 32, js: 331 },
      "/insights": { css: 32, js: 316 },
      "/items/73001": { css: 32, js: 346 },
    },
  }),
  plugins: basisPlugins(),
  test: await basisTest(),
});

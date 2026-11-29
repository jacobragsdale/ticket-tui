import { basisPlugins, basisPreset, basisTest } from "@basis/ui/preset";
import { defineConfig } from "vite-plus";

export default defineConfig({
  // What each route may load, in kilobytes gzipped, which `vp run budget` holds the build to.
  ...basisPreset({
    // 2026-11-27, after the redesign: each route at what it measured plus a few kilobytes. The redesign added about
    // 45 kB of JavaScript to a page (the row table, links with hover cards, the charts, the shell's header and
    // sidebar) and 1 kB of CSS; the peek panel's details, the jump dialog, the Filter menu, completion, the summary
    // and the matrix each load when first used. 2026-11-28, basis-ui's design refresh (its Phase 8): CSS to 33 and a
    // route's JavaScript up by 2, for the new tokens, the table's density and frame, and the shell's brand and badge.
    budget: {
      "/": { css: 33, js: 297 },
      "/items": { css: 33, js: 363 },
      "/team": { css: 33, js: 351 },
      "/today": { css: 33, js: 353 },
      "/attention": { css: 33, js: 339 },
      "/hours": { css: 33, js: 335 },
      "/sprint": { css: 33, js: 364 },
      "/inbox": { css: 33, js: 334 },
      "/insights": { css: 33, js: 318 },
      "/items/73001": { css: 33, js: 348 },
    },
  }),
  plugins: basisPlugins(),
  test: await basisTest(),
});

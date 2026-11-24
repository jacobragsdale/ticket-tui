/* basis-ui is not on a registry yet, so @basis/ui and @basis/parallax install from the tarballs basis-ui's pack.sh
 * writes in ~/dev/basis-ui-dist, beside this repo's clone in ~/dev. package.json keeps their versions, as the drift
 * check asks; this hook only says where those versions come from. Paths are relative to ui/. */

/** @type {Readonly<Record<string, string>>} */
const tarballs = {
  "@basis/parallax": "file:../../basis-ui-dist/basis-parallax.tgz",
  "@basis/ui": "file:../../basis-ui-dist/basis-ui.tgz",
};

/**
 * @param {{ dependencies?: Record<string, string>, devDependencies?: Record<string, string> }} manifest
 * @returns {{ dependencies?: Record<string, string>, devDependencies?: Record<string, string> }}
 */
function readPackage(manifest) {
  for (const specs of [manifest.dependencies, manifest.devDependencies]) {
    if (specs !== undefined) {
      for (const [name, spec] of Object.entries(tarballs)) {
        if (Object.hasOwn(specs, name)) {
          specs[name] = spec;
        }
      }
    }
  }
  return manifest;
}

export const hooks = { readPackage };

/**
 * Pre-builds the Carbon Design System CSS from @carbon/react SCSS.
 *
 * Next.js 16 with Turbopack cannot process @carbon/styles internal
 * relative @forward/@use chains correctly, so we compile Carbon's SCSS
 * outside of Next.js and write the result to app/carbon.css.
 *
 * This script runs automatically as part of the container build:
 *   Dockerfile: RUN npm run build:carbon  (before RUN npm run build)
 *
 * Run manually after upgrading @carbon/react or @carbon/charts-react:
 *   npm run build:carbon
 *
 * app/carbon.css is a build artifact — add it to .gitignore and do not commit it.
 */
import * as sass from "sass";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const nodeModules = resolve(__dirname, "node_modules");

console.log("Compiling @carbon/react SCSS…");

const result = sass.compile(
  resolve(nodeModules, "@carbon/react/index.scss"),
  {
    loadPaths: [nodeModules],
    style: "compressed",
    silenceDeprecations: ["if-function"],
  }
);

// The compiled CSS contains url("~@ibm/plex/...") font references.
// The "~" prefix is a webpack convention that Turbopack's CSS import does not
// understand. Replace it with a relative path from app/ to node_modules.
const ibmPlexPath = resolve(nodeModules, "@ibm/plex");
const relFromApp = relative(resolve(__dirname, "app"), ibmPlexPath).replaceAll("\\", "/");

let css = result.css;
css = css.replaceAll(`"~@ibm/plex/`, `"${relFromApp}/`);
css = css.replaceAll(`'~@ibm/plex/`, `'${relFromApp}/`);

// @font-face rules with fixed paths are kept; @fontsource (in layout.tsx) also
// loads IBM Plex but having both is harmless — they resolve to the same files.

// Append pre-built Carbon Charts styles
const chartsCssPath = resolve(nodeModules, "@carbon/charts/styles.min.css");
const chartsCss = readFileSync(chartsCssPath, "utf8");
css += "\n" + chartsCss;

const outFile = resolve(__dirname, "app/carbon.css");
writeFileSync(outFile, css, "utf8");
console.log(
  `Written ${outFile} (${(css.length / 1024).toFixed(0)} KB)`
);

// Issue #311: bundle the ES modules of the web UI into the one page of the firmware image.
//
//   node build_page.mjs <page.html> <output.html> [<node_modules folder>]
//
// <page.html> (idf/components/gw_web/www/index.html) loads its script with exactly one tag
// <script type="module" src="js/main.js"></script>. The script bundles js/main.js and the
// modules that it imports with esbuild (pinned in package-lock.json) into one IIFE, minified, and
// writes the page with this IIFE in an inline <script> in place of the tag. gzip_page.py then
// compresses the output. The firmware build gives the node_modules folder of its npm ci (in its
// build folder); without the argument, the node_modules folder next to this script.
//
// The output is reproducible: the same sources and the same esbuild give the same bytes (no
// time, no absolute path, no source map). The page is a classic script, as before #311: the
// IIFE starts with "use strict", because each module was strict code.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TAG = '<script type="module" src="js/main.js"></script>';

function fail(text) {
    console.error(`build_page.mjs: ${text}`);
    process.exit(1);
}

const [page, out, deps] = process.argv.slice(2);
if (!page || !out) fail("usage: node build_page.mjs <page.html> <output.html> [<node_modules folder>]");
const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(deps ? resolve(deps, "..") : here, "package.json"));
const esbuild = require("esbuild");

const html = readFileSync(page, "utf8");
const at = html.indexOf(TAG);
if (at < 0 || html.indexOf(TAG, at + 1) >= 0) fail(`${page} must have exactly one ${TAG}`);

let result;
try {
    result = esbuild.buildSync({
        entryPoints: ["js/main.js"],
        absWorkingDir: dirname(resolve(page)),
        bundle: true,
        format: "iife",
        target: "es2022",          // the ecmaVersion of ESLint: esbuild changes no syntax
        platform: "browser",
        minify: true,
        charset: "utf8",           // keep the text of the page (…, U+202F) as UTF-8, not as \u escapes
        legalComments: "none",
        banner: { js: '"use strict";' },
        write: false,
        logLevel: "warning",
    });
} catch (e) {
    fail(`esbuild: ${e.message}`);
}
if (result.errors.length || result.warnings.length) fail("esbuild gave errors or warnings");
const code = result.outputFiles[0].text.trimEnd();
if (/<\/script/i.test(code)) fail("the bundle has the text </script");
// a function replacement: a "$" in the code is not a pattern of String.replace
writeFileSync(out, html.slice(0, at) + "<script>\n" + code + "\n</script>" + html.slice(at + TAG.length));

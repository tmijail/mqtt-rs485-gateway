// Issue #311: bundle the ES modules of the web UI into the one page of the firmware image, with
// Vite (pinned in package-lock.json next to this script).
//
//   node build_page.mjs <page.html> <output.html>
//
// <page.html> (idf/components/gw_web/www/index.html) loads its script with exactly one tag
// <script type="module" src="js/main.js"></script>. Vite bundles js/main.js and the modules that
// it imports into one minified ES module, and the script writes the page with this module in an
// inline <script type="module"> in place of the tag. The rest of the page stays byte for byte.
// An inline module is strict code without global names, and it runs after the parse of the page,
// as the classic script at the end of <body> did before #311.
//
// It also writes <output.html>.sources: the SHA-256 of each source file of the page and of the
// page itself (sources_of() below). A firmware build with GW_WEB_PAGE=<output.html> (a page of
// the CI job webui-build) runs check_page.py, which refuses the page when a source file differs.
// Thus the firmware never embeds the page of another commit.
//
// Vite is imported from the node_modules folder next to this script: the firmware build copies
// the script, package.json and package-lock.json into its build folder and runs npm ci there.
// The output is reproducible: the same sources and the same Vite give the same bytes.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const TAG = '<script type="module" src="js/main.js"></script>';

function fail(text) {
    console.error(`build_page.mjs: ${text}`);
    process.exit(1);
}

/** The files under @p dir, recursive, as absolute paths. */
function filesUnder(dir) {
    return readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? filesUnder(p) : [p];
    });
}

/**
 * The source files of the page: www/index.html, each file in a subfolder of www/ (claim.html and
 * portal.html are separate pages), and package.json, package-lock.json and build_page.mjs of
 * idf/tools/web. check_page.py has the same rule; its self-test compares the two.
 */
export function sourcesOf(page, tools) {
    const www = dirname(page);
    const sub = readdirSync(www).filter((n) => statSync(join(www, n)).isDirectory())
        .flatMap((n) => filesUnder(join(www, n)));
    return [page, ...sub, ...["package.json", "package-lock.json", "build_page.mjs"].map((n) => join(tools, n))];
}

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

async function main() {
    const [page, out] = process.argv.slice(2);
    if (!page || !out) fail("usage: node build_page.mjs <page.html> <output.html>");
    const html = readFileSync(page, "utf8");
    const at = html.indexOf(TAG);
    if (at < 0 || html.indexOf(TAG, at + 1) >= 0) fail(`${page} must have exactly one ${TAG}`);

    const { build } = await import("vite");
    let result;
    try {
        result = await build({
            configFile: false,
            root: dirname(resolve(page)),
            logLevel: "warn",
            build: {
                write: false,
                target: "es2022",        // the ecmaVersion of ESLint
                minify: true,
                modulePreload: false,
                reportCompressedSize: false,
                rollupOptions: { input: "js/main.js" },
            },
        });
    } catch (e) {
        fail(`vite: ${e.message}`);
    }
    const files = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output);
    const chunks = files.filter((f) => f.type === "chunk");
    const other = files.filter((f) => f.type !== "chunk").map((f) => f.fileName);
    // one chunk and no asset: a CSS file or a second chunk needs a change of this script
    if (chunks.length !== 1 || other.length) {
        fail(`Vite gave ${chunks.length} chunks and the assets [${other}]; the page takes one chunk`);
    }
    const code = chunks[0].code.trimEnd();
    if (/<\/script/i.test(code)) fail("the bundle has the text </script");
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(out, html.slice(0, at) + '<script type="module">\n' + code + "\n</script>" + html.slice(at + TAG.length));

    // the list of the sources for check_page.py: "<sha256>  <path from the repository root>"
    const root = resolve(dirname(page), "../../../..");
    const lines = sourcesOf(resolve(page), resolve(root, "idf/tools/web"))
        .map((f) => `${sha256(readFileSync(f))}  ${relative(root, f)}`)
        .sort((a, b) => (a.slice(66) < b.slice(66) ? -1 : 1));
    writeFileSync(`${out}.sources`, `${sha256(readFileSync(out))}  page\n${lines.join("\n")}\n`);
}

await main();

// Issue #311: bundle the ES modules of the web UI into the one page of the firmware image, with
// Vite (pinned in package-lock.json next to this script).
//
//   node build_page.mjs <page.html> <output.html> [<node_modules folder>]
//
// <page.html> (idf/components/gw_web/www/index.html) loads its script with exactly one tag
// <script type="module" src="js/main.js"></script>. Vite bundles js/main.js and the modules that
// it imports into one minified ES module, and the script writes the page with this module in an
// inline <script type="module"> in place of the tag. The rest of the page stays byte for byte.
// An inline module is strict code without global names, and it runs after the parse of the page,
// as the classic script at the end of <body> did before #311.
//
// It also writes <output.html>.sources: the SHA-256 of the page and of each input of the bundle,
// that is index.html, each module that Vite read (the module graph of the chunk) and the package
// files and this script. A firmware build with GW_WEB_PAGE=<output.html> (the artifact of the CI
// job webui-page) runs check_page.py, which refuses the page when an input differs. A new module
// needs a change of a module that imports it, thus the list also finds an added module.
//
// Issue #312: a module can be a .jsx file with Preact components. Vite compiles JSX (the automatic
// runtime of preact/jsx-runtime, no plugin), and a bare import ("preact") of a module of www/
// comes from the node_modules folder below. The files of node_modules are not in the list of
// inputs: package-lock.json is in it and gives their versions and their hashes.
//
// Vite comes from <node_modules folder>, else from the node_modules folder next to this script.
// The firmware build gives the node_modules folder of its npm ci in its build folder.
// The output is reproducible: the same sources and the same Vite give the same bytes.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const TAG = '<script type="module" src="js/main.js"></script>';

function fail(text) {
    console.error(`build_page.mjs: ${text}`);
    process.exit(1);
}

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

async function main() {
    const [page, out, deps] = process.argv.slice(2);
    if (!page || !out) fail("usage: node build_page.mjs <page.html> <output.html> [<node_modules folder>]");
    const html = readFileSync(page, "utf8");
    const at = html.indexOf(TAG);
    if (at < 0 || html.indexOf(TAG, at + 1) >= 0) fail(`${page} must have exactly one ${TAG}`);

    const nodeModules = resolve(deps ?? resolve(dirname(fileURLToPath(import.meta.url)), "node_modules"));
    let vite;
    try {
        vite = createRequire(resolve(nodeModules, "../package.json")).resolve("vite");
    } catch {
        fail(`Vite is not in ${nodeModules}. Install it with: npm ci --prefix ${dirname(nodeModules)} --ignore-scripts`);
    }
    const { build, createLogger } = await import(pathToFileURL(vite).href);
    // the error goes out one time, from the catch below, not also from the logger of Vite
    const logger = createLogger("warn");
    logger.error = () => {};
    const www = dirname(resolve(page));
    // the module ids of Vite have "/" also on Windows: compare the paths in that form
    const posix = (f) => f.split(sep).join("/");
    const wwwId = `${posix(www)}/`;
    // #312: a bare import of a module of www/ resolves as if this folder imported it
    const bare = {
        name: "gw-deps",
        enforce: "pre",
        resolveId(id, importer, opts) {
            if (!/^[\w@]/.test(id) || !importer?.startsWith(wwwId)) return null;
            return this.resolve(id, resolve(nodeModules, "../package.json"), { ...opts, skipSelf: true });
        },
    };
    let result;
    try {
        result = await build({
            configFile: false,
            root: www,
            plugins: [bare],
            oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
            logLevel: "warn",
            customLogger: logger,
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
        // the error text of Vite has colour codes also without a terminal: a log of CMake or the CI
        // eslint-disable-next-line no-control-regex
        fail(`Vite: ${e.message.replace(/\x1b\[[0-9;]*m/g, "")}`);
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

    // the list of the inputs for check_page.py: "<sha256>  <path from the repository root>"
    const root = resolve(dirname(page), "../../../..");
    // the inputs of the page are also in GW_WEB_SOURCES (gw_web/CMakeLists.txt) and in the cache
    // key of .github/workflows/webui-page.yml: a new input goes into the three places
    const tools = ["package.json", "package-lock.json", "build_page.mjs"].map((n) => resolve(root, "idf/tools/web", n));
    const modules = chunks[0].moduleIds.filter((id) => !id.startsWith("\0") && existsSync(id)
        && !posix(id).split("/").includes("node_modules"));
    // "/" also on Windows: check_page.py on another computer reads the names
    const inputs = [...new Set([resolve(page), ...modules, ...tools])]
        .map((f) => posix(relative(root, f))).sort();
    const lines = inputs.map((f) => `${sha256(readFileSync(resolve(root, f)))}  ${f}`);
    writeFileSync(`${out}.sources`, `${sha256(readFileSync(out))}  page\n${lines.join("\n")}\n`);
}

await main();

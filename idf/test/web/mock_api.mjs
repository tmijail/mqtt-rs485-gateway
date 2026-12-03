// Issue #310: the mock of the REST API of the gateway for the browser tests of the web UI
// (test_webui.mjs). It serves the page of the firmware image before gzip: the bundle of
// www/index.html and its modules in www/js/ (#311). It answers the routes that the page uses. Two
// measures keep it in agreement with the firmware:
//   - GET and PUT /api/config run build-host/cfg_api, the validation, the warnings, the split of
//     the secrets and the export of gw_core (the code of the firmware), not a copy in JavaScript;
//   - the other answers, and the status and the keys of each write answer (PUT /api/config
//     too, #320), come from fixtures/api.json. The E2E compares the keys and the JSON types of
//     each one with the answer of the firmware in QEMU (api_shape_diff, check_webui_writes).
// The mock does not examine the PEM files that the document names (gw_pem_check_config is in
// gw_storage, not in gw_core), the authentication and the size limit of a body.
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const HERE = new URL(".", import.meta.url).pathname;
const ROOT = join(HERE, "../../..");
const SOURCE = join(ROOT, "idf/components/gw_web/www/index.html");
/** The folder of the source files of the page (#311). */
export const WWW = dirname(SOURCE);
const BUILD_PAGE = join(ROOT, "idf/tools/web/build_page.mjs");
export const FULL_CONFIG = join(HERE, "fixtures/config-full.json");
const API = join(HERE, "fixtures/api.json");

/**
 * The writes of fixtures/api.json whose answer has values of the request (#320): a function of
 * the request body and the answer of the fixture. The keys and the status stay the ones of the
 * fixture, which the E2E compares with the firmware.
 */
const ECHO = {
    "POST /api/time": (q, a) => ({ ...a, utc_ms: q.utc_ms }),
    "POST /api/do": (q, a) => ({ ...a, do: q.do, on: q.on, state: q.on }),
    "POST /api/modbus/read": (q, a) => ({
        ...a, unit: q.unit, area: q.area, address: q.address, count: q.count ?? 1,
        values: Array.from({ length: q.count ?? 1 }, (_, i) => 100 + i),
    }),
    "POST /api/log/level": (q, a) => (q.reset ? WRITES["POST /api/log/level (reset)"].body
                                              : { ...a, tag: q.tag, level: q.level }),
};

/**
 * The object with the keys of @p model (in its order) and the values of @p from: the answer of
 * PUT /api/config from the answer of cfg_api. A key that one of the two does not have is an error
 * of the mock, so the browser tests stop when cfg_api and the fixture do not agree.
 */
function likeFixture(model, from, skip = []) {
    const want = Object.keys(model), have = Object.keys(from).filter((k) => !skip.includes(k));
    if (want.length !== have.length || !want.every((k) => have.includes(k))) {
        throw new Error(`cfg_api gives the keys ${have}, fixtures/api.json ${want}`);
    }
    return Object.fromEntries(want.map((k) => [k, from[k]]));
}

/** The path of cfg_api: $GW_HOST_BUILD/cfg_api, by default build-host/ of the repository. */
export function cfgApiPath() {
    return join(process.env.GW_HOST_BUILD || join(ROOT, "build-host"), "cfg_api");
}

/*
 * Issue #312: the source mode also serves a module in JSX (www/js/*.jsx) and the packages of the
 * page. The mock compiles a .jsx file with the Vite of idf/tools/web, with the JSX options of
 * build_page.mjs, and an import map in the page gives the browser the files of each package.
 */
const WEB_TOOLS = join(ROOT, "idf/tools/web");
const PACKAGES = ["preact", "@preact/signals", "@preact/signals-core"];
const JSX = { runtime: "automatic", importSource: "preact", development: false };
let vite = null, importMap = null;
async function compileJsx(file) {
    vite ??= await import(pathToFileURL(createRequire(join(WEB_TOOLS, "package.json")).resolve("vite")).href);
    return (await vite.transformWithOxc(readFileSync(file, "utf8"), file, { jsx: JSX })).code;
}
/** The page of the source mode: index.html with an import map of PACKAGES before its script. */
function sourcePage() {
    importMap ??= packagesMap();
    return readFileSync(SOURCE, "utf8").replace('<script type="module" src="js/main.js">', (t) => importMap + t);
}
/** The import map of PACKAGES, from the exports of each package (made one time). */
function packagesMap() {
    const imports = {};
    for (const name of PACKAGES) {
        const { exports } = JSON.parse(readFileSync(join(WEB_TOOLS, "node_modules", name, "package.json"), "utf8"));
        for (const [sub, to] of Object.entries(exports)) {
            const file = typeof to === "string" ? to : to.import ?? to.default;
            // posix: the names of an import map have "/" also on Windows
            if (typeof file === "string" && file.endsWith(".mjs")) imports[posix.join(name, sub)] = `/node_modules/${posix.join(name, file)}`;
        }
    }
    return `<script type="importmap">${JSON.stringify({ imports })}</script>\n`;
}
let built = null;
/**
 * The page that the mock serves (#311): $GW_WEBUI_PAGE (for example the page of a firmware build,
 * decompressed), else the bundle of www/ that idf/tools/web/build_page.mjs makes, the same as the
 * firmware build. The bundle is made one time for each process, with the Vite of
 * idf/tools/web/node_modules (npm ci --prefix idf/tools/web).
 */
export function pagePath() {
    if (process.env.GW_WEBUI_PAGE) return process.env.GW_WEBUI_PAGE;
    if (!built) {
        const dir = mkdtempSync(join(tmpdir(), "gw-webui-page-"));
        process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
        built = join(dir, "index.html");
        execFileSync(process.execPath, [BUILD_PAGE, SOURCE, built], { stdio: ["ignore", "inherit", "inherit"] });
    }
    return built;
}

/** The GET answers of fixtures/api.json by route, without its "_comment" (parsed one time). */
const FIXTURES = JSON.parse(readFileSync(API, "utf8"));
delete FIXTURES._comment;
/** The answers of the writes ({status, body}) by route (#320): "writes" of fixtures/api.json. */
const WRITES = FIXTURES.writes;
delete FIXTURES.writes;
delete WRITES._comment;

/** A deep copy of the answer of @p route ("GET /api/status") in fixtures/api.json. */
export function fixture(route) {
    if (!(route in FIXTURES)) throw new Error(`fixtures/api.json has no ${route}`);
    return structuredClone(FIXTURES[route]);
}

/**
 * Start the mock on a free port of 127.0.0.1. @p opts.config: the stored document (a JSON text,
 * default fixtures/config-full.json), @p opts.secrets: the stored secrets that are set (default
 * mqtt, wifi and web). Returns {url, requests, state, answer(route, body), close()}: requests is
 * the log of each request ({method, path, body}); answer() replaces the answer of a route.
 * @p opts.source: serve the source files of www/ (index.html, js/*.js and js/*.jsx, read again at
 * each request), not the bundle: the browser loads the ES modules (#311, --serve below), and the
 * packages of the page from idf/tools/web/node_modules (#312).
 * @p opts.port: the port (default a free port).
 */
export async function startMock(opts = {}) {
    const dir = mkdtempSync(join(tmpdir(), "gw-webui-"));
    const tool = cfgApiPath();
    const state = {
        config: opts.config ?? readFileSync(FULL_CONFIG, "utf8"),
        secrets: opts.secrets ?? ["mqtt", "wifi", "web"],
        restarts: 0,
    };
    const fixed = structuredClone(FIXTURES);
    const over = {};
    const requests = [], unknown = [];
    const run = (cmd, text) => {
        const f = join(dir, `${cmd}.json`);
        writeFileSync(f, text);
        try {
            return execFileSync(tool, [cmd, f, state.secrets.join(",") || "-"], { encoding: "utf8" });
        } catch (e) {
            // export of a document that is not JSON: the tool prints the error and exits with 1
            if (e.stdout) return e.stdout;
            throw e;
        }
    };
    const page = opts.source ? null : readFileSync(pagePath());
    const server = createServer((req, res) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", async () => {
            const body = Buffer.concat(chunks).toString("utf8");
            const url = new URL(req.url, "http://mock");
            requests.push({ method: req.method, path: url.pathname + url.search, body });
            const send = (status, obj, type = "application/json") => {
                const data = typeof obj === "string" || Buffer.isBuffer(obj) ? obj : JSON.stringify(obj);
                res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
                res.end(data);
            };
            // the CSRF check of each write (docs/reference/rest-api.md, Writes and CSRF)
            if (req.method !== "GET" && req.headers["x-requested-with"] === undefined) {
                return send(403, { ok: false, error: "missing X-Requested-With" });
            }
            const route = `${req.method} ${url.pathname}`;
            if (route === "GET /") return send(200, page ?? sourcePage(), "text/html; charset=utf-8");
            if (opts.source && req.method === "GET" && /^\/js\/[\w-]+\.jsx?$/.test(url.pathname)) {
                const file = join(WWW, url.pathname);
                try {
                    const code = file.endsWith(".jsx") ? await compileJsx(file) : readFileSync(file);
                    return send(200, code, "text/javascript; charset=utf-8");
                } catch (e) {
                    return send(500, `${url.pathname}: ${e.message}`, "text/plain; charset=utf-8");
                }
            }
            const pkg = /^\/node_modules\/((?:@[\w-]+\/)?[\w-]+)\/[\w/.-]+\.mjs$/.exec(url.pathname);
            if (opts.source && req.method === "GET" && pkg && PACKAGES.includes(pkg[1]) && !url.pathname.includes("..")) {
                return send(200, readFileSync(join(WEB_TOOLS, url.pathname)), "text/javascript; charset=utf-8");
            }
            if (route === "GET /favicon.ico") return send(204, "");
            if (route === "GET /api/config") {
                const out = run("export", state.config);
                if (out.startsWith("{\"ok\":false")) return send(409, out);
                return send(200, out);
            }
            if (route === "PUT /api/config") {
                const dry = url.searchParams.get("dry_run") === "1";
                const r = JSON.parse(run("validate", body));
                if (!r.ok) {
                    const no = WRITES["PUT /api/config (refused)"];
                    return send(no.status, likeFixture(no.body, r));
                }
                const yes = WRITES[dry ? "PUT /api/config?dry_run=1" : "PUT /api/config"];
                if (!dry) {
                    state.config = r.doc;
                    state.secrets = Object.keys(r.secrets).filter((k) => r.secrets[k]);
                    state.restarts++;
                }
                return send(yes.status, { ...yes.body, ...likeFixture(
                    { warnings: 0, warning_count: 0 }, r, ["ok", "doc", "secrets"]) });
            }
            if (route in over) return send(over[route].status ?? 200, over[route].body);
            if (route in fixed) return send(200, fixed[route]);
            const key = (route + url.search) in WRITES ? route + url.search : route;
            if (key in WRITES) {
                const w = structuredClone(WRITES[key]);
                return send(w.status, key in ECHO ? ECHO[key](JSON.parse(body), w.body) : w.body);
            }
            unknown.push(`${req.method} ${url.pathname}${url.search}`);
            return send(404, { ok: false, error: `the mock has no ${route}` });
        });
    });
    await new Promise((ok) => server.listen(opts.port ?? 0, "127.0.0.1", ok));
    const { port } = server.address();
    return {
        url: `http://127.0.0.1:${port}/`,
        requests,
        /** Each request to a route that the mock does not know (it answered 404). */
        unknown,
        state,
        /** Replace the answer of @p route ("GET /api/status") with @p body and @p status. */
        answer(route, body, status = 200) { over[route] = { status, body }; },
        async close() {
            await new Promise((ok) => server.close(ok));
            rmSync(dir, { recursive: true, force: true });
        },
    };
}

/*
 * Issue #311: the mock as a server for the work on the web UI (docs/how-to/work-on-the-web-ui.md):
 *   node idf/test/web/mock_api.mjs --serve [port]            the source files, no bundle
 *   node idf/test/web/mock_api.mjs --serve [port] --bundle   the page of the firmware (Vite)
 * A change of a module shows after a reload of the browser. Stop it with Ctrl+C.
 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const args = process.argv.slice(2);
    if (args[0] !== "--serve") {
        console.error("usage: node mock_api.mjs --serve [port] [--bundle]");
        process.exit(2);
    }
    const port = Number(args.find((a) => /^\d+$/.test(a)) ?? 8080);
    const bundle = args.includes("--bundle");
    const m = await startMock({ port, source: !bundle });
    console.log(`The mock of the REST API serves the web UI (${bundle ? "the bundle" : "the source files"}) at ${m.url}`);
}

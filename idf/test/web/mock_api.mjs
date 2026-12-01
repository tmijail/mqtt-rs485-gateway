// Issue #310: the mock of the REST API of the gateway for the browser tests of the web UI
// (test_webui.mjs). It serves www/index.html as the source file and answers the routes that the
// page uses. Two measures keep it in agreement with the firmware:
//   - GET and PUT /api/config run build-host/cfg_api, the validation, the warnings, the split of
//     the secrets and the export of gw_core (the code of the firmware), not a copy in JavaScript;
//   - the other answers come from fixtures/api.json, and the E2E scenario "web" compares the keys
//     and the JSON types of each one with the answer of the firmware in QEMU (api_shape_diff).
// The mock does not examine the PEM files that the document names (gw_pem_check_config is in
// gw_storage, not in gw_core), the authentication and the size limit of a body.
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HERE = new URL(".", import.meta.url).pathname;
const ROOT = join(HERE, "../../..");
export const PAGE = join(ROOT, "idf/components/gw_web/www/index.html");
export const FULL_CONFIG = join(HERE, "fixtures/config-full.json");
const API = join(HERE, "fixtures/api.json");

/**
 * The answers of the writes that the page sends: [status, body or body(request body)]. The status
 * and the body are the ones of the handler in idf/components/gw_web/gw_web.c (named after each
 * route) and of docs/reference/rest-api.md. A key with a query matches only that query.
 */
const ACTIONS = {
    "POST /api/config?restore_prev=1": [404, { ok: false, error: "no configuration from before the update" }],
    "POST /api/restart": [202, { ok: true, restart: true }],                          // restart_post
    "POST /api/restart?safe=1": [202, { ok: true, restart: true, safe_mode: true }],
    "POST /api/factory-reset?confirm=1": [202, { ok: true, erased: true, restart: "commissioning" }],
    "POST /api/identify": [202, { ok: true, identify_left_s: 10 }],                   // identify_post
    "POST /api/rebirth": [202, { ok: true, rebirth: true }],                          // rebirth_post
    "POST /api/ap/stop": [202, { ok: true, stopping: true }],                         // ap_stop_post
    "POST /api/card/format?confirm=1": [202, { ok: true, started: true }],            // card_format_post
    "DELETE /api/coredump": [200, { ok: true, erased: true }],                        // coredump_delete
    "POST /api/time": [200, (b) => ({ ok: true, utc_ms: JSON.parse(b).utc_ms, source: "browser" })],
    "POST /api/do": [200, (b) => { const q = JSON.parse(b); return { ok: true, do: q.do, on: q.on, state: q.on }; }],
    "POST /api/modbus/read": [200, (b) => {                                           // modbus_read_post
        const q = JSON.parse(b);
        return { ok: true, unit: q.unit, area: q.area, address: q.address, count: q.count ?? 1,
                 values: Array.from({ length: q.count ?? 1 }, (_, i) => 100 + i) };
    }],
    "POST /api/log/level": [200, (b) => {                                             // log_level_post
        const q = JSON.parse(b);
        return q.reset ? { ok: true, reset: true } : { ok: true, tag: q.tag, level: q.level };
    }],
};

/** The path of cfg_api: $GW_HOST_BUILD/cfg_api, by default build-host/ of the repository. */
export function cfgApiPath() {
    return join(process.env.GW_HOST_BUILD || join(ROOT, "build-host"), "cfg_api");
}

/** The answers of fixtures/api.json by route, without its "_comment" (parsed one time). */
const FIXTURES = (() => {
    const all = JSON.parse(readFileSync(API, "utf8"));
    delete all._comment;
    return all;
})();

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
    const page = () => readFileSync(PAGE);
    const server = createServer((req, res) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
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
            if (route === "GET /") return send(200, page(), "text/html; charset=utf-8");
            if (route === "GET /favicon.ico") return send(204, "");
            if (route === "GET /api/config") {
                const out = run("export", state.config);
                if (out.startsWith("{\"ok\":false")) return send(409, out);
                return send(200, out);
            }
            if (route === "PUT /api/config") {
                const dry = url.searchParams.get("dry_run") === "1";
                const r = JSON.parse(run("validate", body));
                if (!r.ok) return send(400, r);
                const ans = dry ? { ok: true, saved: false } : { ok: true, saved: true, restart: true };
                if (!dry) {
                    state.config = r.doc;
                    state.secrets = Object.keys(r.secrets).filter((k) => r.secrets[k]);
                    state.restarts++;
                }
                return send(200, { ...ans, warnings: r.warnings, warning_count: r.warning_count });
            }
            if (route in over) return send(over[route].status ?? 200, over[route].body);
            if (route in fixed) return send(200, fixed[route]);
            const act = ACTIONS[route + url.search] ?? ACTIONS[route];
            if (act) return send(act[0], typeof act[1] === "function" ? act[1](body) : act[1]);
            unknown.push(`${req.method} ${url.pathname}${url.search}`);
            return send(404, { ok: false, error: `the mock has no ${route}` });
        });
    });
    await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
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

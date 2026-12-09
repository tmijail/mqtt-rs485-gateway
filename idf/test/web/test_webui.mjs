// Issue #310: the browser tests of the web UI (idf/components/gw_web/www/index.html). Chromium
// opens the page with Playwright. The REST API is the mock of mock_api.mjs: the configuration
// side runs the validation and the export of gw_core (build-host/cfg_api), the other answers come
// from fixtures/api.json. docs/reference/tests.md tells what each test examines and why the tests
// use a mock and not the gateway in QEMU.
//
//   cmake -S idf/test/host -B build-host && cmake --build build-host -j --target cfg_api
//   npm ci --prefix idf/test/web && npx --prefix idf/test/web playwright install chromium
//   node --test idf/test/web/test_webui.mjs
//
// GW_HOST_BUILD=<dir>: the host build with cfg_api (default build-host/ of the repository).
// GW_CHROMIUM=<file>: a Chromium executable in place of the browser of Playwright.
// GW_WEBUI_JOBS=<n>: the number of tests at the same time (issue #321; default: the CPUs, at most 4).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { FULL_CONFIG, WWW, cfgApiPath, fixture, startMock } from "./mock_api.mjs";

const ROOT = join(new URL(".", import.meta.url).pathname, "../../..");

/* Issue #321: the tests run at the same time. Each test has its own browser context, page and mock
 * (startMock() gives a new server on a free port); only the browser process is shared. The state of
 * a test is in an AsyncLocalStorage store, and `page` and `mock` below forward each access to the
 * page and the mock of the test that runs: the bodies and the helpers do not change for this.
 * GW_WEBUI_JOBS=<n>: the number of tests at the same time (default: the CPUs, at most 4; 1 runs
 * the tests one after the other). A higher number gives no gain: each test also loads the CPU with
 * its Chromium renderer and with cfg_api, and the tests wait for the debounce of the page (150 ms). */
const JOBS = Math.max(1, Number(process.env.GW_WEBUI_JOBS) || Math.min(4, availableParallelism()));
const store = new AsyncLocalStorage();
const current = (key) => {
    const v = store.getStore()?.[key];
    if (!v) throw new Error(`no ${key}: call open() in the test first`);
    return v;
};
/** An object that forwards each property to current(@p key); a method stays bound to it. */
const forward = (key) => new Proxy({}, {
    get(_, k) {
        const o = current(key), v = o[k];
        return typeof v === "function" ? v.bind(o) : v;
    },
});
const page = forward("page"), mock = forward("mock");
let browser;
const TESTS = [];
/** Register a test; the describe() at the end of the file runs them. */
const test = (name, fn) => TESTS.push([name, fn]);

/** Open the page on a new mock; @p opts go to startMock(). @p setup(page) runs before the load
 *  (for example to install the fake clock of Playwright). */
async function open(opts, setup) {
    const s = store.getStore();
    s.mock = await startMock(opts);
    s.ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    s.page = await s.ctx.newPage();
    s.page.on("pageerror", (e) => s.errors.push(`page error: ${e.message}`));
    // Chromium also logs each answer with an error status (the 400 of a validation): not an error
    s.page.on("console", (m) => {
        if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) s.errors.push(`console: ${m.text()}`);
    });
    if (setup) await setup(s.page);
    const config = s.page.waitForResponse((r) => new URL(r.url()).pathname === "/api/config");
    await s.page.goto(s.mock.url);
    await config;
}
/** Run the test @p fn with its own state; then close its context and its mock, and examine them. */
async function runTest(fn) {
    const s = { mock: null, ctx: null, page: null, errors: [] };
    await store.run(s, async () => {
        try {
            await fn();
        } finally {
            await s.ctx?.close();
            await s.mock?.close();
        }
    });
    assert.deepEqual(s.errors, [], "the page writes no error");
    // a route that the mock does not know is a gap of the mock, or a wrong path of the page
    assert.deepEqual(s.mock ? [...s.mock.unknown] : [], [], "requests to routes that the mock does not know");
}

/** The id of the element with the focus (or its tag), and true when @p sel has the focus. */
const focusId = () => page.evaluate(() => document.activeElement.id || document.activeElement.tagName);
const hasFocus = (sel) => page.evaluate((s) => document.activeElement === document.querySelector(s), sel);
/** #379: the aria-label (else the text) of each element of @p sel: the name of a repeated control. */
const names = (sel) => page.$$eval(sel, (es) => es.map((e) => e.getAttribute("aria-label") || e.textContent));
/** Wait until @p ok() is true (a state of the test process, not of the page), at most @p ms. */
async function until(ok, what, ms = 5000) {
    for (const end = Date.now() + ms; !ok();) {
        if (Date.now() > end) assert.fail(`timeout: ${what}`);
        await new Promise((r) => setTimeout(r, 20));
    }
}
const waitRequest = (method, path) =>
    until(() => mock.requests.some((r) => r.method === method && r.path === path), `no request ${method} ${path}`);
/** A promise and its resolve function: a route of a test holds an answer until the test releases it. */
function deferred() {
    let release;
    const p = new Promise((r) => { release = r; });
    return { p, release };
}

const tab = (name) => page.click(`nav button[data-tab="${name}"]`);
/** Wait until the text of @p sel matches @p re (the bar of changes updates after 150 ms); @p state
 *  "attached" also takes a hidden element (the summary of an open card). */
const waitText = (sel, re, state = "visible") => page.locator(sel).filter({ hasText: re }).waitFor({ state, timeout: 5000 });
/**
 * The control of the configuration key @p path ("." before an array index) with the value @p v:
 * [selector, the value that the control must show]. The attributes of the page give the key:
 * data-p (one control), data-perr (a control or a group of one key, for example a cell of a
 * table) and data-dpar/data-pn (a device parameter, #276). The lists of local_io are tables with
 * a row for each channel (renderLio): a list item is the control of its channel.
 */
function keyControl(path, v) {
    let m;
    if ((m = /^devices\.(\d+)\.params\.(.+)$/.exec(path))) return [`[data-dpar="${m[1]}"][data-pn="${m[2]}"]`, v];
    if (/^local_io\.run_hours\.\d+$/.test(path)) return [`[data-perr="${path}"]`, true];
    if (/^local_io\.buzzer\.alarms\.\d+$/.test(path)) return [`[data-lio-al="${v}"]`, true];
    if ((m = /^local_io\.rules\.(\d+)\.(di|do)$/.exec(path))) {
        const r = EXPORTED.local_io.rules[m[1]];
        return [`#lio-do tr[data-i="${r.do - 1}"] [data-lio="rule"][data-perr="local_io.rules.${m[1]}"]`, String(r.di)];
    }
    if ((m = /^local_io\.fast_counters\.(\d+)\.di$/.exec(path))) {
        return [`#lio-di tr[data-i="${v - 1}"] [data-lio="cnt"][data-perr="local_io.fast_counters.${m[1]}"]`, "fast"];
    }
    return [`[data-p="${path}"],[data-perr="${path}"]`, v];
}
/** The values that the controls @p sels show, in one call to the page: null for a selector without
 *  a control; checked for a checkbox, the value of an input or a select, and the levels with ":"
 *  for the group of sparkplug.device_prefix (lists.jsx). */
const shownAll = (sels) => page.evaluate((ss) => ss.map((sel) => {
    const e = document.querySelector(sel);
    return !e ? null : e.type === "checkbox" ? e.checked
        : "value" in e ? e.value : [...e.querySelectorAll("[data-lvl]")].map((x) => x.value).join(":");
}), sels);
/** The parts of the header of the card @p cc (data-cc): its summary, its button and its error count. */
const SUM = (cc) => `.card.cc[data-cc="${cc}"] > h2.ch > .tsum`, COLL = (cc) => `.card.cc[data-cc="${cc}"] > h2.ch > button.coll`,
    BADGE = (cc) => `.card.cc[data-cc="${cc}"] > h2.ch > .ebadge`;
/** #333: the bar gives the text @p re, and its only element is a span with the class @p cls ("dot"
 *  before a count of changes, "mut" for recovery mode), or none: no other markup. */
async function barIs(re, cls) {
    await waitText("#b-chg", re, "attached");
    assert.deepEqual(await page.$eval("#b-chg", (e) => [...e.children].map((c) => `${c.tagName} ${c.className}`)), cls ? [`SPAN ${cls}`] : []);
}
/** The leaves of a JSON document: [path, value], with "." before an array index. */
function leaves(v, path = "", out = []) {
    if (v !== null && typeof v === "object" && Object.keys(v).length) {
        for (const [k, x] of Object.entries(v)) leaves(x, path ? `${path}.${k}` : k, out);
    } else out.push([path, v]);
    return out;
}
/** The document of GET /api/config for the full configuration (the export of gw_core, one time). */
const EXPORTED = JSON.parse(execFileSync(cfgApiPath(), ["export", FULL_CONFIG, "mqtt,wifi,web"], { encoding: "utf8" }));
const exported = () => structuredClone(EXPORTED);
/** Change the document in the JSON tab with @p change, then go to the Configuration tab. */
async function editJson(change) {
    await tab("json");
    const j = await rawJson();
    change(j);
    await page.fill("#raw", JSON.stringify(j, null, 2));
    await tab("config");
}
const rawJson = async () => JSON.parse(await page.inputValue("#raw"));

test("the full configuration of the tests has each key of the parser (#221)", () => {
    const out = execFileSync(cfgApiPath(), ["probe", FULL_CONFIG,
        join(ROOT, "idf/components/gw_core/src/gw_config.c")], { encoding: "utf8" });
    const r = JSON.parse(out);
    assert.deepEqual(r.missing, [], "keys that the parser accepts and fixtures/config-full.json does not have");
    assert.deepEqual(r.maps, ["devices[].params"], "the objects with free keys");
});

// #311: the source files without a bundle (mock_api.mjs --serve, docs/how-to/work-on-the-web-ui.md):
// the browser loads each ES module of www/js/, and the page works as the bundle does
test("the source files work without a bundle (the ES modules of www/js/)", async () => {
    await open({ source: true });
    await page.locator("#tab-status").getByText(fixture("GET /api/status").devices[0].name).first().waitFor();
    const modules = readdirSync(join(WWW, "js")).filter((f) => /\.jsx?$/.test(f));
    assert.deepEqual(mock.requests.filter((r) => r.path.startsWith("/js/")).map((r) => r.path.slice(4)).sort(),
                     modules.sort(), "the browser loads each module one time");
    await tab("config");
    assert.equal(await page.inputValue('[data-p="mqtt.host"]'), JSON.parse(readFileSync(FULL_CONFIG, "utf8")).mqtt.host);
    // #312: the Preact card Time, with Preact from the import map
    assert.equal(await page.inputValue('[data-p="ntp.servers.1"]'), "192.168.1.1");
    assert.ok(mock.requests.some((r) => r.path.startsWith("/node_modules/preact/")), "Preact from node_modules");
});

test("the three tabs: Status, Configuration and JSON", async () => {
    await open();
    const st = fixture("GET /api/status");
    await page.locator("#tab-status").getByText(st.devices[0].name).first().waitFor();
    assert.equal(await page.isVisible("#tab-status"), true);
    assert.equal(await page.isVisible("#bar"), false, "no save bar on the Status tab");
    assert.equal(await page.isVisible("#actions"), false, "no Export and Import on the Status tab");

    await tab("config");
    assert.equal(await page.isVisible("#tab-config"), true);
    assert.equal(await page.isVisible("#tab-status"), false);
    assert.equal(await page.isVisible("#bar"), false, "#290: no change, no bar");
    assert.equal(await page.isVisible("#actions"), true);
    assert.match(await page.getAttribute('nav button[data-tab="config"]', "class"), /\bsel\b/);
    await waitRequest("GET", "/api/files");
    await waitRequest("GET", "/api/web/certificate");

    await tab("json");
    assert.equal(await page.isVisible("#tab-json"), true);
    assert.equal(await page.isVisible("#tab-config"), false);
    assert.deepEqual(await rawJson(), exported());

    await tab("status");
    assert.equal(await page.isVisible("#tab-status"), true);
    assert.equal(await page.isVisible("#tab-json"), false);
});

test("the Configuration tab shows the loaded configuration; the secrets stay masked", async () => {
    await open();
    await tab("config");
    const doc = exported();
    assert.equal(doc.mqtt.password, "********", "the export masks the secrets (gw_cfgdoc_export)");
    assert.equal(await page.inputValue('[data-p="mqtt.host"]'), doc.mqtt.host);
    assert.equal(await page.inputValue('[data-p="mqtt.port"]'), String(doc.mqtt.port));
    assert.equal(await page.inputValue('[data-p="mqtt.protocol"]'), doc.mqtt.protocol);
    assert.equal(await page.inputValue('[data-p="rs485.parity"]'), doc.rs485.parity);
    assert.equal(await page.inputValue('[data-p="mqtt.password"]'), "********");
    assert.equal(await page.isChecked('[data-p="network.dhcp"]'), doc.network.dhcp);
    assert.equal(await page.inputValue('[data-p="devices.0.tags.0.word_order"]'), doc.devices[0].tags[0].word_order);
    await noChanges();
});

test("each key of the configuration document has a control in the Configuration tab (#221)", async () => {
    await open();
    await tab("config");
    const missing = [], wrong = [], keys = leaves(exported()).map(([path, v]) => [path, ...keyControl(path, v)]);
    const got = await shownAll(keys.map(([, sel]) => sel));
    keys.forEach(([path, , want], i) => {
        const g = got[i];
        if (g === null) missing.push(path);
        else if (typeof g === "boolean" ? g !== want : g !== String(want)) wrong.push(`${path}: ${g} (${want})`);
    });
    assert.deepEqual(missing, [], "keys without a control");
    assert.deepEqual(wrong, [], "controls that do not show the value of their key");
});

test("the JSON tab and the Configuration tab agree in the two directions", async () => {
    await open();
    await tab("config");
    // the form changes nothing in a document that it shows
    await tab("json");
    assert.deepEqual(await rawJson(), exported(), "Configuration -> JSON without a change");

    // a change in the form goes to the JSON tab
    await tab("config");
    await page.fill('[data-p="mqtt.host"]', "broker2.plant");
    await page.fill('[data-p="devices.0.tags.1.address"]', "11");
    await page.selectOption('[data-p="rs485.parity"]', "odd");
    await tab("json");
    let j = await rawJson();
    assert.equal(j.mqtt.host, "broker2.plant");
    assert.equal(j.devices[0].tags[1].address, 11, "a number stays a number");
    assert.equal(j.rs485.parity, "odd");

    // a change in the JSON tab goes to the form
    j.mqtt.keepalive_s = 45;
    j.gateway.name = "Renamed";
    await page.fill("#raw", JSON.stringify(j, null, 2));
    await tab("config");
    assert.equal(await page.inputValue('[data-p="mqtt.keepalive_s"]'), "45");
    assert.equal(await page.inputValue('[data-p="gateway.name"]'), "Renamed");
    await waitText("#b-chg", /5 changes, not saved/);

    // a JSON text that is not valid stays in the JSON tab
    await tab("json");
    await page.fill("#raw", "{ not json");
    await tab("config");
    assert.equal(await page.isVisible("#tab-json"), true);
    assert.match(await page.textContent("#msg"), /JSON not valid/);
});

test("Save and restart sends a dry run first and shows the warnings at their fields (#290)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="mqtt.client_id"]', "gw01-new");
    assert.equal(await check(), true);
    const put = mock.requests.find((r) => r.method === "PUT");
    assert.equal(put.path, "/api/config?dry_run=1");
    const want = exported();
    want.mqtt.client_id = "gw01-new";
    assert.deepEqual(JSON.parse(put.body), want, "the body is the loaded document with the change");
    assert.deepEqual(writes(), ["PUT /api/config?dry_run=1"], "Cancel sends no save");
    assert.equal(mock.state.restarts, 0);
    // the warnings of gw_config_lint (cfg_api validate): one is sparkplug.primary_host_id
    const w = page.locator('[data-p="sparkplug.primary_host_id"] + .fwarn');
    await w.waitFor();
    assert.match(await w.textContent(), /UMH Core cannot be the primary host/);
    assert.equal(await page.getAttribute('[data-p="sparkplug.primary_host_id"]', "aria-describedby"),
        await w.getAttribute("id"));
});

test("Save and restart sends the document; the next load shows the saved values", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="mqtt.client_id"]', "gw01-new");
    await save();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    const put = mock.requests.filter((r) => r.method === "PUT").at(-1);
    assert.equal(put.path, "/api/config");
    const sent = JSON.parse(put.body);
    assert.equal(sent.mqtt.client_id, "gw01-new");
    assert.equal(sent.mqtt.password, "********", "the mask keeps the stored secret");
    assert.equal(mock.state.restarts, 1);
    assert.deepEqual(mock.state.secrets.sort(), ["mqtt", "web", "wifi"], "the secrets stay stored");
    assert.equal(await page.textContent("#b-chg"), "", "no change after the save");

    await page.reload();
    await page.locator("#tab-status").waitFor();
    await tab("config");
    assert.equal(await page.inputValue('[data-p="mqtt.client_id"]'), "gw01-new");
    assert.equal(await page.inputValue('[data-p="mqtt.password"]'), "********");
});

test("an error of the validation shows at its field (#191)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="mqtt.keepalive_s"]', "2");
    await check();
    const e = page.locator('[data-p="mqtt.keepalive_s"] + .ferr');
    await e.waitFor();
    // the text is the message of gw_config.c without the path
    assert.match(await e.textContent(), /^[A-Z]/);
    assert.doesNotMatch(await e.textContent(), /mqtt\.keepalive_s/);
    assert.equal(await page.getAttribute('[data-p="mqtt.keepalive_s"]', "aria-invalid"), "true");
    assert.match(await page.textContent("#msg"), /^1 error: /);
    assert.equal(await page.locator("#msg a").textContent(), "Go to the field");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "mqtt.keepalive_s");
    assert.equal(mock.state.restarts, 0);
    // the error count in the header of the card
    const badge = page.locator(".card.cc:has([data-p=\"mqtt.keepalive_s\"]) > h2.ch > .ebadge");
    assert.equal(await badge.textContent(), "1 error");

    assert.deepEqual(writes(), ["PUT /api/config?dry_run=1"], "an error stops before the confirmation");
    // a correct value and Save and restart again: the error goes away
    await page.fill('[data-p="mqtt.keepalive_s"]', "31");
    assert.equal(await check(), true);
    assert.equal(await page.locator(".ferr").count(), 0);
});

test("an error in a closed device row opens the row and shows at the tag field (#191)", async () => {
    await open();
    await tab("config");
    // close all the cards and rows, then put an error in the second tag of the first device
    await page.click("#cc-close");
    await editJson((j) => {
        j.devices[0].tags[1].address = 70000;
    });
    await check();
    const f = '[data-p="devices.0.tags.1.address"]';
    await page.locator(`${f} + .ferr`).waitFor();
    assert.equal(await page.isVisible(f), true, "the card and the device row open");
    assert.match(await page.textContent("#msg"), /^1 error: Meter1 · Setpoint · /);
    // #379: the bar gives the label of the column (data-l), not the name of the control, which also names the row
    assert.match(await page.textContent("#msg"), /^1 error: Meter1 · Setpoint · Address(?! of)/);
});

test("an error sent from the JSON tab links to its field in the form (#191)", async () => {
    await open();
    // the link needs the form: the Configuration tab made it before
    await tab("config");
    await tab("json");
    const j = await rawJson();
    j.rs485.baud = 5;
    await page.fill("#raw", JSON.stringify(j, null, 2));
    await check();
    // q10 of the decisions of #310: the bar has the style of the form, with the card and the field
    await page.locator("#msg").getByText(/^1 error: RS485 · /).waitFor();
    assert.match(await page.textContent("#msg"), /: Value 5 out of range .* · Show in the form$/, "the bar also gives the message");
    await page.locator("#msg a").getByText("Show in the form").click();
    assert.equal(await page.isVisible("#tab-config"), true);
    await page.locator('[data-p="rs485.baud"] + .ferr').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "rs485.baud");
});

test("each (?) button opens its explainer (#190)", async () => {
    await open();
    await tab("config");
    const keys = await page.$$eval("#tab-config button.qi", (bs) => bs.map((b) => b.dataset.x));
    // #190 names the fields of a device that need an explainer
    const dev = await page.$$eval('#f-dev [data-dev="0"] button.qi', (bs) => bs.map((b) => b.getAttribute("aria-label")));
    for (const l of ["About Name", "About Unit ID", "About Poll interval (ms)", "About Offline after (cycles)", "About Device type"]) {
        assert.ok(dev.includes(l), `${l} in the device row`);
    }
    assert.ok(keys.length > 0);
    // #311: the page is a bundle without the global HELP. A click opens the explainer of each
    // button, and the test reads the text that the user sees
    const noText = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].filter((b) => {
        b.click();
        return !document.getElementById("xpl-b").textContent.trim();
    }).map((b) => b.dataset.x), sel);
    assert.deepEqual(await noText("#tab-config button.qi"), [], "(?) buttons without a text in HELP");
    assert.deepEqual(await noText("#tab-status button.qi"), [], "(?) buttons of the Status tab without a text");
    await page.keyboard.press("Escape");
    assert.ok(await page.locator("#xpl").isHidden());

    // open and close one explainer with the mouse and with Escape
    const b = page.locator('#tab-config button.qi[data-x="keep"]');
    await b.click();
    await page.locator("#xpl").waitFor();
    assert.equal(await b.getAttribute("aria-expanded"), "true");
    assert.equal(await page.textContent("#xpl-t"), await b.getAttribute("data-t"));
    assert.match(await page.textContent("#xpl-b"), /keepalive/);
    await page.keyboard.press("Escape");
    await page.locator("#xpl").waitFor({ state: "hidden" });
    assert.equal(await b.getAttribute("aria-expanded"), "false");

    // #190: the pointer and the keyboard focus also open it; a click outside closes it
    const n = page.locator('#tab-config button.qi[data-x="group"]');
    await n.hover();
    await page.locator("#xpl").waitFor();
    assert.equal(await page.textContent("#xpl-t"), await n.getAttribute("data-t"));
    await page.mouse.move(0, 0);
    await page.locator("#xpl").waitFor({ state: "hidden" });
    await page.focus('[data-p="mqtt.host"]');
    await b.focus();
    await page.locator("#xpl").waitFor();
    assert.equal(await page.textContent("#xpl-t"), await b.getAttribute("data-t"));
    await page.focus('[data-p="mqtt.host"]');
    await b.click();
    await page.locator("#xpl").waitFor();
    await page.mouse.click(5, 5);
    await page.locator("#xpl").waitFor({ state: "hidden" });

    // a second button replaces the first explainer
    await b.click();
    const g = page.locator('#tab-config button.qi[data-x="group"]');
    await g.click();
    assert.equal(await page.textContent("#xpl-t"), await g.getAttribute("data-t"));
    assert.equal(await b.getAttribute("aria-expanded"), "false");
});

test("the fixtures of the mock agree with the full configuration", () => {
    // the names in the status answer are the names of the document: the Status tab and the
    // Configuration tab show the same devices
    const doc = JSON.parse(readFileSync(FULL_CONFIG, "utf8"));
    const st = fixture("GET /api/status");
    assert.deepEqual(st.devices.map((d) => d.name), doc.devices.map((d) => d.name));
    assert.deepEqual(st.devices[0].tags.map((t) => t.name), doc.devices[0].tags.map((t) => t.name));
    assert.equal(st.sparkplug.edge_node_id, doc.sparkplug.edge_node_id);
    const files = fixture("GET /api/files").files.map((f) => f.name);
    for (const k of ["ca_file", "cert_file", "key_file"]) assert.ok(files.includes(doc.mqtt.tls[k]), k);
});

/** The writes (not GET) that the page sent, as "METHOD path". */
const writes = () => mock.requests.filter((r) => r.method !== "GET").map((r) => `${r.method} ${r.path}`);
/** The document of the last save (PUT /api/config without dry_run). Not the last request: a poll of
 *  the Status tab can come after the save (#321: more frequent with the tests at the same time). */
const saved = () => JSON.parse(mock.requests.findLast((r) => r.method === "PUT" && r.path === "/api/config").body);
/** Wait for the confirmation dialog with the title @p title; returns its OK button. */
async function dialog(title) {
    await page.locator("#dlg[open]").waitFor();
    assert.equal(await page.textContent("#dlg-t"), title);
    return page.locator("#dlg-ok");
}
/** Let the page run its queued tasks (a late event, the answer of a request that arrived): for a
 *  check that nothing happens, after the evidence that the cause is there. */
const settle = () => page.evaluate(() => new Promise((r) => setTimeout(() => requestAnimationFrame(() => setTimeout(r)))));
/** Enter in the word field of the open dialog: with @p bad nothing happens; with @p good the dialog
 *  sends POST @p path one time, and does not open again (the key does not reach the button that
 *  gets the focus after the close; this part fails before #387). */
async function enterWordOnce(bad, good, path) {
    await page.fill("#dlg-i", bad);
    await page.press("#dlg-i", "Enter");
    await settle();
    assert.equal(await page.locator("#dlg[open]").count(), 1, "Enter with another text keeps the dialog");
    assert.deepEqual(writes(), []);
    await page.fill("#dlg-i", good);
    await page.press("#dlg-i", "Enter");
    await waitRequest("POST", path);
    await settle();
    assert.equal(await page.locator("#dlg[open]").count(), 0, "the dialog does not open again after Enter");
    assert.deepEqual(writes(), [`POST ${path}`]);
}

/** The confirmation of Save and restart (#290), after the dry run. */
async function saveDialog() {
    await page.locator("#dlg[open]").waitFor();
    assert.match(await page.textContent("#dlg-t"), /^Save the .+ and restart\?$/);
    return page.locator("#dlg-ok");
}

/** Save and restart, and OK in its confirmation. */
async function save() {
    await page.click("#b-save");
    await (await saveDialog()).click();
}

/**
 * Save and restart up to its confirmation, then Cancel: only the dry run of #290. An error of the
 * dry run stops before the confirmation. Returns true when the dry run accepts the document.
 * It needs a change: with none, the bar closes 150 ms after the last input (#290, #421).
 */
async function check() {
    await page.locator("#b-save").waitFor({ timeout: 5000 }).catch((e) => {
        throw new Error("check(): Save and restart is not visible: with no change the bar closes 150 ms after the last input (#290, #421)", { cause: e });
    });
    await page.click("#b-save");
    const dlg = page.locator("#dlg[open]");
    await dlg.or(page.locator("#msg").getByText(/^(1 error: |Error \d+: )/)).first().waitFor();
    if (await dlg.isVisible()) {
        await saveDialog();
        await page.click("#dlg-no");
        // "Not saved."; with no change, the bar closes (#290)
        await page.locator("#msg").getByText(/^Not saved\./).or(page.locator("#bar.hidden")).first().waitFor({ state: "attached" });
        return true;
    }
    return false;
}

/** A change of another card (the shown keepalive + 1), so that check() has a change after a fix gives
 *  the saved value again (#421). */
async function otherChange() {
    const k = '[data-p="mqtt.keepalive_s"]';
    await page.fill(k, String(Number(await page.inputValue(k)) + 1));
}
/** The scroll width of the page after the layout of the next frame. */
async function pageWidth() {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    return page.evaluate(() => document.documentElement.scrollWidth);
}
/** Discard, and OK in its confirmation: the title gives the number of changes of the bar. */
async function discard() {
    await page.click("#b-disc");
    // #424: the title counts the changes at the click, and the bar 150 ms after the last input (the
    // click too): wait until the bar agrees with the title, then compare them (a timeout goes on to
    // the assertion of dialog(), which gives the two texts)
    await page.locator("#dlg[open]").waitFor();
    await page.waitForFunction(() => {
        const m = document.getElementById("dlg-t").textContent.match(/^Discard the (\d+ changes?)\?$/), bar = document.getElementById("b-chg").textContent;
        return m ? bar.startsWith(m[1]) : !/^\d+ changes?/.test(bar);
    }, null, { timeout: 5000 }).catch(() => {});
    const n = (await page.textContent("#b-chg")).match(/^\d+ changes?/);
    const ok = await dialog(n ? `Discard the ${n[0]}?` : "Discard the changes?");
    // OK reads the saved configuration and then draws the form again: wait for that answer and the draw
    const got = page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === "/api/config");
    await ok.click();
    await got;
    await settle();
}

/** #290: with no change, the bar of the changes is not shown. */
async function noChanges() {
    await page.waitForTimeout(300);   // the bar updates 150 ms after an input
    assert.equal(await page.isVisible("#bar"), false, "no change");
}

test("Restart, safe mode and factory reset ask first; Cancel and Esc send nothing", async () => {
    await open();
    await page.click("#rr-restart");
    await dialog("Restart the gateway?");
    await page.click("#dlg-no");
    await page.click("#rr-safe");
    await dialog("Restart into safe mode?");
    await page.keyboard.press("Escape");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    assert.deepEqual(writes(), [], "Cancel and Esc send nothing");

    await page.click("#rr-restart");
    await (await dialog("Restart the gateway?")).click();
    await page.locator("#rr-msg").getByText("Restarting…").waitFor();
    await page.click("#rr-safe");
    await (await dialog("Restart into safe mode?")).click();
    await page.locator("#rr-msg").getByText("Restarting into safe mode…").waitFor();

    // the factory reset needs the word ERASE
    await page.click("#rr-reset");
    const ok = await dialog("Do a factory reset of the gateway?");
    assert.equal(await ok.isDisabled(), true);
    await page.fill("#dlg-i", "ERAS");
    assert.equal(await ok.isDisabled(), true, "not the word");
    // q6 of the decisions of #310: the case and the spaces around the word do not count
    await page.fill("#dlg-i", " erase ");
    assert.equal(await ok.isDisabled(), false);
    await ok.click();
    await page.locator("#rr-msg").getByText(/^Erased: the gateway restarts in commissioning mode/).waitFor();
    assert.deepEqual(writes(), ["POST /api/restart", "POST /api/restart?safe=1", "POST /api/factory-reset?confirm=1"]);
});

test("a DO button asks one time, then sends {do, on}", async () => {
    await open();
    // fixture: DO 1 has a local rule, DO 2 is on, DO 3 is a pulse DO, DO 4 is off
    const on4 = page.locator('#st-io button[data-do="4"]');
    await on4.waitFor();
    assert.equal(await page.locator('#st-io button[data-do="1"]').count(), 0, "no button for a DO with a rule");
    assert.equal(await on4.textContent(), "Turn on");
    await on4.click();
    await dialog("Turn on DO 4?");
    await page.click("#dlg-no");
    assert.deepEqual(writes(), []);
    await on4.click();
    await (await dialog("Turn on DO 4?")).click();
    await page.locator("#st-io").getByText("DO 4 is on.").waitFor();
    // the second change does not ask again
    await page.click('#st-io button[data-do="2"]');
    await page.locator("#st-io").getByText("DO 2 is off.").waitFor();
    assert.equal(await page.locator("#dlg[open]").count(), 0);
    const bodies = mock.requests.filter((r) => r.path === "/api/do").map((r) => JSON.parse(r.body));
    assert.deepEqual(bodies, [{ do: 4, on: true }, { do: 2, on: false }]);
});

test("card format, access point stop and core dump erase ask first", async () => {
    const st = fixture("GET /api/status");
    st.card = { state: "mounted", name: "SD16G", size_mb: 15193, fat: "FAT32", cluster: 32768, free_mb: 15000 };
    st.ap = { ...st.ap, running: true, security: "wpa2", key: "web_password", clients: 1, left_s: 600 };
    st.core_dump = { present: true, state: "valid", size: 65536 };
    await open();
    mock.answer("GET /api/status", st);
    await page.reload();
    await page.locator("#ap-stop").waitFor();

    await page.click("#sd-fmt");
    const ok = await dialog("Format the microSD card?");
    assert.equal(await ok.isDisabled(), true);
    await page.fill("#dlg-i", "FORMAT");
    await ok.click();
    await page.locator("#sd-msg").getByText("Format started").waitFor();

    await page.click("#ap-stop");
    await (await dialog("Close the access point?")).click();
    await page.locator("#ap-msg").getByText("The access point stops in a few seconds.").waitFor();

    await page.locator("#cd-del").waitFor();
    await page.click("#cd-del");
    await (await dialog("Erase the core dump?")).click();
    await page.locator("#cd-msg").getByText("Erased.").waitFor();
    assert.deepEqual(writes(), ["POST /api/card/format?confirm=1", "POST /api/ap/stop", "DELETE /api/coredump"]);
});

test("rebirth, identify, time and the Modbus test read send their requests", async () => {
    await open();
    await page.click("#rebirth");
    await page.locator("#rb-msg").getByText("NBIRTH and every DBIRTH requested.").waitFor();
    await page.click("#ident");
    await page.locator("#id-msg").getByText(/The LED blinks/).waitFor();
    assert.equal(await page.isDisabled("#ident"), true, "no second identify while one runs");
    await page.click("#settime");
    await page.locator("#tm-msg").getByText("Time set.").waitFor();
    // the Modbus test read is a card of the Configuration tab
    await tab("config");
    await page.click("#cc-open");
    await page.fill("#mb-unit", "1");
    await page.selectOption("#mb-area", "input");
    await page.fill("#mb-addr", "4");
    await page.fill("#mb-count", "2");
    await page.click("#mb-read");
    await page.locator("#mb-msg").getByText("Unit 1, input 4: 100 101").waitFor();
    const read = mock.requests.find((r) => r.path === "/api/modbus/read");
    assert.deepEqual(JSON.parse(read.body), { unit: 1, area: "input", address: 4, count: 2 });
    assert.deepEqual(writes(), ["POST /api/rebirth", "POST /api/identify", "POST /api/time", "POST /api/modbus/read"]);
});

test("the Status tab escapes the values of the network table", async () => {
    const st = fixture("GET /api/status");
    const bad = '<img src=x onerror="window.__xss=1">';
    st.network.interfaces[0] = { ...st.network.interfaces[0], name: bad, ipv4: bad, ipv6: [bad] };
    await open();
    mock.answer("GET /api/status", st);
    await page.reload();
    await page.locator("#st-net").getByText(bad).first().waitFor();
    assert.equal(await page.locator("#st-net img").count(), 0);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
});

test("a new web password needs the same value two times (#194)", async () => {
    await open();
    await tab("config");
    // #194: no second field while the field has the mask or is empty
    assert.equal(await page.isVisible("#pw2-f"), false);
    await page.fill('[data-p="web.password"]', "new-password-1");
    await page.locator("#pw2-f").waitFor();
    await page.fill("#i-pw2", "new-password-2");
    await page.click("#b-save");
    await page.locator("#i-pw2 + .ferr").waitFor();
    assert.match(await page.textContent("#msg"), /^1 error: /, "the bar also gives the error");
    assert.deepEqual(writes(), [], "no save with two different values");

    await page.fill("#i-pw2", "new-password-1");
    await save();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    assert.equal(saved().web.password, "new-password-1");
    assert.deepEqual(mock.state.secrets.sort(), ["mqtt", "web", "wifi"]);
});

test("a save that removes the web password or turns off the web UI asks first (#194)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="web.password"]', "");
    await save();
    await dialog("Remove the web password?");
    await page.click("#dlg-no");
    assert.deepEqual(writes(), ["PUT /api/config?dry_run=1"], "Cancel sends no save");
    await save();
    await (await dialog("Remove the web password?")).click();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    assert.deepEqual(mock.state.secrets.sort(), ["mqtt", "wifi"], "the web password is removed");

    await page.reload();
    await page.locator("#tab-status").waitFor();
    await tab("config");
    await page.uncheck('[data-p="web.enabled"]');
    const before = writes().length;
    await save();
    await dialog("Turn off the web interface?");
    await page.keyboard.press("Escape");
    assert.deepEqual(writes().slice(before), ["PUT /api/config?dry_run=1"], "Esc sends no save");
    await save();
    await (await dialog("Turn off the web interface?")).click();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    assert.equal(saved().web.enabled, false);
});

test("add and remove a device, a tag and a device type; the result is valid", async () => {
    await open();
    await tab("config");
    await page.click("#add-dev");
    await page.click('[data-add-tag="devices.0"]');
    await page.click('[data-del-tag="devices.0|1"]');
    // the card Device types is closed by default (#213): "Open all" opens it
    await page.click("#cc-open");
    await page.click("#add-dt");
    assert.equal(await page.isDisabled('[data-del-dt="0"]'), true, "a type in use cannot go");
    await tab("json");
    let j = await rawJson();
    assert.equal(j.devices.length, 3);
    // q5 of the decisions of #310: the first free name from 1, and no key with its default value;
    // #289: the lowest unit that no device and not the local unit of Modbus TCP use
    const d = j.devices[2];
    assert.equal(d.name, "Dev1");
    assert.equal(d.unit_id, 3);
    assert.equal("poll_ms" in d || "offline_after" in d, false, "no default keys");
    assert.equal(d.tags.length, 1);
    assert.deepEqual(j.devices[0].tags.map((t) => t.name), ["Voltage", "Status", "Serial", "Tag1"]);
    assert.deepEqual(j.device_types.map((t) => t.name), ["PumpType", "Type1"]);

    await tab("config");
    await page.click('[data-del-dt="1"]');
    await page.click('[data-del-dev="1"]');
    await tab("json");
    j = await rawJson();
    assert.deepEqual(j.devices.map((x) => x.name), ["Meter1", "Dev1"]);
    assert.deepEqual(j.device_types.map((t) => t.name), ["PumpType"]);
    assert.equal(await check(), true, "the result is valid");
});

/** Change the document in the JSON tab with @p change, then the dry run of Save and restart in the Configuration tab. */
async function validateWith(change) {
    await editJson(change);
    await check();
    await page.locator("#msg").getByText(/^(1 error: |Error 400: )/).waitFor();
}

// q4 of the decisions of #310: an error of a list item shows at the control of the item
test("a duplicate channel in local_io.run_hours shows at the Run hours checkbox of the channel (#191)", async () => {
    await open();
    await validateWith((j) => { j.local_io.run_hours = ["DI/1", "DI/1"]; });
    const cb = '#lio-di tr[data-i="0"] [data-lio="rh"]';
    await page.locator(`${cb} + .ferr`).waitFor();
    assert.match(await page.textContent(`${cb} + .ferr`), /^Duplicate channel DI\/1/);
    assert.match(await page.textContent("#msg"), /^1 error: Local I\/O · /);
    // the form alone does not remove the duplicate
    await tab("json");
    assert.deepEqual((await rawJson()).local_io.run_hours, ["DI/1", "DI/1"]);
});

test("a duplicate alarm in local_io.buzzer.alarms shows at the group of the alarms (#191)", async () => {
    await open();
    await validateWith((j) => { j.local_io.buzzer.alarms = ["mqtt_down", "mqtt_down"]; });
    await page.locator('[data-perr="local_io.buzzer.alarms"] + .ferr').waitFor();
    assert.match(await page.textContent("#msg"), /^1 error: /);
});

// q3 of the decisions of #310: an error without a control shows in the header of its card
for (const [what, change, card, title, text] of [
    ["a DI out of range in local_io.fast_counters", (j) => { j.local_io.fast_counters[0].di = 9; }, "lio", "Local I/O",
        /^local_io\.fast_counters\[0\]\.di: value 9 out of range/],
    ["a missing section", (j) => { delete j.mqtt; }, "mqtt", "MQTT", /^mqtt: missing required section/],
    ["an unknown key in a tag", (j) => { j.devices[0].tags[0].foo = 1; }, "dev", "Devices and tags",
        /^devices\[0\]\.tags\[0\]\.foo: unknown key/],
]) {
    test(`the error of ${what} shows in the header of its card (#191)`, async () => {
        await open();
        await tab("config");
        await page.click("#cc-close");
        await validateWith(change);
        const e = page.locator(`#tab-config .card.cc[data-cc="${card}"] > h2.ch + .ferr`);
        await e.waitFor();
        assert.match(await e.textContent(), text, "the full message with its path");
        assert.equal(await page.textContent(`.card.cc[data-cc="${card}"] > h2.ch > .ebadge`), "1 error");
        assert.equal(await page.getAttribute(`.card.cc[data-cc="${card}"]`, "class").then((c) => /\bopen\b/.test(c)), true,
            "the card opens");
        assert.equal((await page.textContent("#msg")).startsWith(`1 error: ${title} · `), true);
        assert.equal(await page.locator("#msg a").textContent(), "Go to the card");
    });
}

test("an error sent from the JSON tab links to its field also before a view of the form (#191)", async () => {
    await open();
    await tab("json");
    const j = await rawJson();
    j.rs485.baud = 5;
    await page.fill("#raw", JSON.stringify(j, null, 2));
    await check();
    await page.locator("#msg a").getByText("Show in the form").click();
    await page.locator('[data-p="rs485.baud"] + .ferr').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "rs485.baud");
});

// q1 of the decisions of #310 and #290: one write at a time
test("a double click on Save and restart sends one request", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="mqtt.client_id"]', "gw01-new");
    await page.dblclick("#b-save");
    await saveDialog();
    assert.deepEqual(writes(), ["PUT /api/config?dry_run=1"], "one dry run for two clicks");
    // the button stays disabled during the confirmation and until the answer to the save
    assert.equal(await page.isDisabled("#b-save"), true);
    const hold = deferred();
    await page.route("**/api/config", async (r) => { await hold.p; await r.continue(); });
    await page.click("#dlg-ok");
    await page.locator("#msg").getByText("Saving…").waitFor();
    assert.equal(await page.isDisabled("#b-save"), true);
    hold.release();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    assert.deepEqual(writes(), ["PUT /api/config?dry_run=1", "PUT /api/config"]);
    assert.equal(mock.state.restarts, 1);
});

// q2 of the decisions of #310: one /api/status at a time
test("the Status tab sends a new poll only after the answer to the last one", async () => {
    const held = [];
    let busy = 0, most = 0, n = 0;
    await open(undefined, async (p) => {
        await p.clock.install();
        await p.route("**/api/status", async (r) => {
            busy++; n++; most = Math.max(most, busy);
            const d = deferred();
            held.push(d);
            await d.p;
            await r.continue(); busy--;
        });
    });
    await until(() => n === 1, "the first poll");
    await page.clock.runFor(6000);   // three intervals of 2 s while the first poll waits
    assert.equal(n, 1, "no new poll while the first one waits");
    held[0].release();
    for (let i = 0; i < 20 && n < 2; i++) await page.clock.runFor(2000);
    await until(() => n >= 2, "a poll after the answer");
    assert.equal(most, 1, "polls at the same time");
    held.forEach((d) => d.release());
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

// q7 of the decisions of #310
test("Import refuses a JSON file that is not an object, and loads an object", async () => {
    await open();
    await tab("json");
    const before = await page.inputValue("#raw");
    for (const text of ["null", "[1,2]", "\"x\""]) {
        await page.setInputFiles("#b-import", { name: "c.json", mimeType: "application/json", buffer: Buffer.from(text) });
        await page.locator("#msg").getByText(/must be a JSON object\. Nothing was imported\./).waitFor();
        assert.equal(await page.inputValue("#raw"), before, text);
        await page.evaluate(() => { document.getElementById("msg").textContent = ""; });
    }
    const doc = exported();
    doc.gateway.name = "Imported";
    await page.setInputFiles("#b-import", { name: "c.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(doc)) });
    await page.locator("#msg").getByText("Imported into the editor").waitFor();
    assert.equal((await rawJson()).gateway.name, "Imported");
    await tab("config");
    assert.equal(await page.inputValue('[data-p="gateway.name"]'), "Imported");
});

// q8 of the decisions of #310 (#167): an invalid value of a list
test("a list shows a value that the parser refuses as (invalid value), and keeps it until a selection", async () => {
    await open();
    await editJson((j) => {
        j.mqtt.protocol = 5;
    });
    const sel = '[data-p="mqtt.protocol"]';
    assert.deepEqual(await page.$$eval(`${sel} option`, (os) => os.map((o) => o.textContent)), ["(invalid value)", "3.1.1 (default)", "5"]);
    assert.equal(await page.$eval(sel, (e) => e.selectedOptions[0].textContent), "(invalid value)");
    await tab("json");
    assert.equal((await rawJson()).mqtt.protocol, 5, "the form keeps the stored value");
    await tab("config");
    await check();
    await page.locator(`${sel} + .ferr`).waitFor();
    await otherChange();
    // the option "(invalid value)" has the stored value too: select the item of the list by its text
    await page.selectOption(sel, { label: "5" });
    assert.equal(await check(), true, "the dry run accepts the document");
    await tab("json");
    assert.equal((await rawJson()).mqtt.protocol, "5");
});

// q9 of the decisions of #310: an empty field of Local I/O is the default of the parser
test("an empty field of Local I/O adds no entry and no change", async () => {
    await open();
    await tab("config");
    // fixture: DI 3 has no entry in local_io.di, DO 4 none in do_pulse_ms
    await page.fill('#lio-di tr[data-i="2"] [data-lio="deb"]', "");
    await page.fill('#lio-do tr[data-i="3"] [data-lio="pulse"]', "");
    await noChanges();
    await tab("json");
    assert.deepEqual(await rawJson(), exported());
    // an empty field on a key that the document has removes the key (DI 1: debounce_ms 30)
    await tab("config");
    await page.fill('#lio-di tr[data-i="0"] [data-lio="deb"]', "");
    await tab("json");
    assert.deepEqual((await rawJson()).local_io.di[0], { invert: true });
});

// q11 of the decisions of #310: at 390 px no tab scrolls the page to the side
test("at a phone width of 390 px no tab scrolls the page to the side", async () => {
    await open();
    await page.setViewportSize({ width: 390, height: 844 });
    const wide = [];
    for (const t of ["status", "config", "json"]) {
        await tab(t);
        if (t === "config") {
            await page.click("#cc-open");
            await waitRequest("GET", "/api/web/certificate");   // the last part of the form
        }
        const w = await pageWidth();
        if (w > 390) {
            const who = await page.evaluate(() => [...document.querySelectorAll("body *")]
                .filter((e) => e.getBoundingClientRect().right > 391 && e.offsetParent)
                .slice(0, 3).map((e) => e.tagName + (e.id ? "#" + e.id : "") + "." + e.className).join(", "));
            wide.push(`${t}: ${w} px (${who})`);
        }
    }
    assert.deepEqual(wide, []);
});

test("the bar names a field under a sub-heading without the ? of its button", async () => {
    await open();
    await validateWith((j) => { j.sparkplug.device_prefix = "a/b"; });
    const t = await page.textContent("#msg");
    assert.match(t, /^1 error: Sparkplug · Device prefix \(location\) /);
    assert.doesNotMatch(t, /\?/);
});

// The review of PR #318: a request without an answer must not stop the poll (q2)
test("a poll that gets no answer ends after 30 s, and the next poll starts", async () => {
    let held = 0, sent = 0;
    await open(undefined, async (p) => {
        await p.clock.install();
        await p.route("**/api/status", async (r) => {
            sent++;
            if (held++ === 0) return;   // the first poll gets no answer: a half-open connection
            await r.continue();
        });
    });
    await page.clock.runFor(10000);
    assert.equal(sent, 1, "no new poll while the first one waits");
    await page.clock.runFor(25000);
    await until(() => sent >= 2, "a poll after the end of the first one");
    await page.locator("#tab-status").getByText(fixture("GET /api/status").devices[0].name).first().waitFor();
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

// The review of PR #318: q8 also for the device type and for the selects of Local I/O
test("an invalid device type and invalid Local I/O values stay until a selection", async () => {
    await open();
    await editJson((j) => {
        j.devices[1].type = 1;
        j.local_io.rules[0].di = "1";
        j.local_io.do_failsafe[1] = 5;
    });
    const text = (sel) => page.$eval(sel, (e) => e.selectedOptions[0].textContent);
    assert.equal(await text('[data-p="devices.1.type"]'), "(invalid value)");
    assert.equal(await text('#lio-do tr[data-i="0"] [data-lio="rule"]'), "(invalid value)");
    assert.equal(await text('#lio-do tr[data-i="1"] [data-lio="safe"]'), "(invalid value)");
    await tab("json");
    let k = await rawJson();
    assert.equal(k.devices[1].type, 1, "the form keeps the number");
    assert.equal(k.local_io.rules[0].di, "1", "the form keeps the text");
    assert.equal(k.local_io.do_failsafe[1], 5);
    // a selection writes the item of the list
    await tab("config");
    await page.selectOption('#lio-do tr[data-i="0"] [data-lio="rule"]', { label: "DI 1" });
    await page.selectOption('#lio-do tr[data-i="1"] [data-lio="safe"]', "off");
    await tab("json");
    k = await rawJson();
    assert.equal(k.local_io.rules[0].di, 1);
    assert.equal(k.local_io.do_failsafe[1], "off");
});

// The second review of PR #318
test("an error from the JSON tab names the field of the document that was sent", async () => {
    await open();
    await tab("config");   // the form has Meter1 and Pump1
    await tab("json");
    const j = await rawJson();
    j.devices.splice(0, 1);
    j.devices[0].unit_id = 300;
    await page.fill("#raw", JSON.stringify(j, null, 2));
    await check();
    await page.locator("#msg").getByText(/^1 error: Pump1 · Unit ID: Value 300 out of range/).waitFor();
});

test("a view of the form changes no value of Local I/O alone", async () => {
    await open();
    let sent;
    await editJson((j) => {
        j.local_io.di[1] = { invert: "yes", debounce_ms: "20" };
        j.local_io.rules = [{ di: 2, do: 1, mode: "invert" }, { di: 3, do: 1 }];
        j.local_io.fast_counters = [{ di: 3, glitch_ns: 1000 }, { di: 3, glitch_ns: 500 }];
        sent = structuredClone(j);
    });
    await tab("json");
    assert.deepEqual(await rawJson(), sent);
});

const T425 = new Date("2026-01-01T00:00:00Z").getTime();
test("the poll of an action runs after the poll in progress", async () => {
    let n = 0, hold = null, busy = 0, most = 0;
    await open(undefined, async (p) => {
        // #425: the clock stops before the load, so no poll of the interval comes while the test
        // waits. The installed clock runs, so the pause is one hour later: a stall of the test
        // between the two calls cannot put it in the past
        await p.clock.install({ time: T425 });
        await p.clock.pauseAt(T425 + 3600000);
        await p.route("**/api/status", async (r) => {
            n++; busy++; most = Math.max(most, busy);
            if (hold) await hold.p;
            await r.continue(); busy--;
        });
    });
    const on4 = page.locator('#st-io button[data-do="4"]');
    await on4.waitFor();
    hold = deferred();
    // the first poll ends at the answer of GET /api/firmware, which can come after the draw of the
    // buttons: an interval before that end sends no poll. Step the clock again until one comes
    for (let i = 0; i < 10 && n < 2; i++) {
        await page.clock.runFor(2000);
        for (const end = Date.now() + 1000; n < 2 && Date.now() < end;) await new Promise((r) => setTimeout(r, 20));
    }
    await until(() => n === 2, "a poll that waits");
    await on4.click();
    await (await dialog("Turn on DO 4?")).click();
    await waitRequest("POST", "/api/do");
    // the message comes from the answer of the POST, in the same step as the call of the poll of
    // the action: from here, a poll that does not wait would be a second request at the same time
    await waitText("#st-io [role=status]", /^DO 4 is on\./);
    assert.equal(n, 2, "a poll of the action while the poll in progress waits");
    const h = hold;
    hold = null;
    h.release();
    // no step of the clock: the poll of the action follows the answer
    await until(() => n >= 3, "the poll of the action");
    assert.equal(most, 1, "polls at the same time");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the summary of a closed card shows an invalid value of a list", async () => {
    await open();
    await editJson((j) => { j.sparkplug.naming = "UMH"; });
    await page.click('.card.cc[data-cc="spb"] > h2.ch > button.coll');
    await waitText('.card.cc[data-cc="spb"] > h2.ch > .tsum', /naming UMH/);
});

test("an error of a list item without a field shows at the list with its path", async () => {
    await open();
    await validateWith((j) => { j.devices[1] = "x"; });
    const e = page.locator('[data-perr="devices"] + .ferr');
    await e.waitFor();
    assert.match(await e.textContent(), /^devices\[1\]: expected a JSON object/);
});

test("an empty glitch filter removes the key of the fast counter", async () => {
    await open();
    await editJson((j) => { j.local_io.fast_counters = [{ di: 3, glitch_ns: 500 }]; });
    await page.fill('#lio-di tr[data-i="2"] [data-lio="gl"]', "");
    await tab("json");
    assert.deepEqual((await rawJson()).local_io.fast_counters, [{ di: 3 }]);
});

test("a save waits for its answer also after 30 s", async () => {
    const hold = deferred();
    await open(undefined, async (p) => {
        await p.clock.install();
        // only the save: the dry run of #290 gets its answer
        await p.route((u) => u.pathname === "/api/config" && !u.search, async (r) => {
            if (r.request().method() === "PUT") await hold.p;
            await r.continue();
        });
    });
    await tab("config");
    await page.fill('[data-p="mqtt.client_id"]', "gw01-new");
    await save();
    await page.locator("#msg").getByText("Saving…").waitFor();
    await page.clock.runFor(40000);
    hold.release();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* Issue #312: the card Time (ntp.servers), the part of the trial of a frontend framework. These
 * tests examine the behaviour of the card on main: the trial must keep it. */
const NTP = '.card.cc[data-cc="ntp"]';
/** The rows of the card Time: [{n, value, placeholder, aria, ml, removable}] in the order of the page. */
const ntpRows = () => page.$$eval(`${NTP} .lrow`, (rs) => rs.map((r) => {
    const i = r.querySelector("input"), x = r.querySelector("button");
    return {
        n: r.querySelector(".num").textContent, p: i.dataset.p, value: i.value, placeholder: i.placeholder,
        aria: i.getAttribute("aria-label"), ml: i.maxLength, x: x.getAttribute("aria-label"), removable: !x.disabled,
    };
}));
const ntpAdd = () => page.locator(`${NTP} button`, { hasText: /^\+ server$/ });

test("the card Time shows a row for each SNTP server (#312)", async () => {
    await open();
    await tab("config");
    assert.equal(await page.textContent(`${NTP} > h2.ch .ct`), "Time");
    assert.equal(await page.textContent(`${NTP} .fld .lbl > span[id]`), "SNTP servers");
    assert.equal(await page.getAttribute(`${NTP} .lst`, "role"), "group");
    assert.equal(await page.getAttribute(`${NTP} .lst`, "aria-labelledby"), await page.getAttribute(`${NTP} .fld .lbl > span[id]`, "id"));
    assert.deepEqual(await ntpRows(), [
        { n: "1", p: "ntp.servers.0", value: "pool.ntp.org", placeholder: "", aria: "SNTP server 1", ml: 127, x: "Remove the server 1", removable: true },
        { n: "2", p: "ntp.servers.1", value: "192.168.1.1", placeholder: "", aria: "SNTP server 2", ml: 127, x: "Remove the server 2", removable: true },
    ]);
    assert.equal(await page.getAttribute(`${NTP} .fld`, "data-perr"), "ntp.servers");
    assert.equal(await page.getAttribute("#i-ntp\\.servers\\.1", "data-p"), "ntp.servers.1", "the id of each input");
    assert.equal(await ntpAdd().isEnabled(), true);
    assert.equal(await page.locator(`${NTP} .ladd .hint`).count(), 0);
    await noChanges();
    // the summary of the closed card
    await page.click(`${NTP} > h2.ch > button.coll`);
    await waitText(`${NTP} > h2.ch > .tsum`, /^pool\.ntp\.org, 192\.168\.1\.1$/);
});

test("+ server adds an empty row with the focus, up to 3; x removes a row, not the last (#312)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="ntp.servers.1"]', "time.example.com");
    await ntpAdd().click();
    let rows = await ntpRows();
    assert.deepEqual(rows.map((r) => r.value), ["pool.ntp.org", "time.example.com", ""], "a typed value stays");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "ntp.servers.2", "the new row has the focus");
    assert.equal(await ntpAdd().isDisabled(), true, "3 servers at most");
    assert.equal(await page.textContent(`${NTP} .ladd .hint`), "3 servers at most.");
    await tab("json");
    assert.deepEqual((await rawJson()).ntp, { servers: ["pool.ntp.org", "time.example.com", ""] });
    await tab("config");

    await page.click(`${NTP} button[aria-label="Remove the server 1"]`);
    rows = await ntpRows();
    assert.deepEqual(rows.map((r) => [r.p, r.value]), [["ntp.servers.0", "time.example.com"], ["ntp.servers.1", ""]]);
    assert.equal(await ntpAdd().isEnabled(), true);
    await page.click(`${NTP} button[aria-label="Remove the server 2"]`);
    rows = await ntpRows();
    assert.deepEqual(rows.map((r) => [r.value, r.removable]), [["time.example.com", false]], "the x of the last row is disabled");
    await tab("json");
    assert.deepEqual((await rawJson()).ntp, { servers: ["time.example.com"] });
    await tab("config");
    await waitText("#b-chg", /^2 changes, not saved$/);
    await save();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    assert.deepEqual(saved().ntp, { servers: ["time.example.com"] });
});

test("without ntp.servers the card Time shows the default, and a view adds no key (#312)", async () => {
    const doc = JSON.parse(readFileSync(FULL_CONFIG, "utf8"));
    delete doc.ntp;
    await open({ config: JSON.stringify(doc) });
    await tab("config");
    assert.deepEqual((await ntpRows()).map((r) => [r.value, r.placeholder, r.removable]), [["", "pool.ntp.org (default)", false]]);
    await noChanges();
    await tab("json");
    assert.equal("ntp" in (await rawJson()), false, "the form adds no ntp key");
    await tab("config");
    // + server keeps the default as the first server
    await ntpAdd().click();
    assert.deepEqual((await ntpRows()).map((r) => [r.value, r.placeholder, r.removable]),
        [["pool.ntp.org", "", true], ["", "", true]]);
    // x of the second row: the first row stays with the default, and its x is disabled
    await page.click(`${NTP} button[aria-label="Remove the server 2"]`);
    assert.deepEqual((await ntpRows()).map((r) => [r.value, r.placeholder, r.removable]), [["pool.ntp.org", "", false]]);
    await tab("json");
    assert.deepEqual((await rawJson()).ntp, { servers: ["pool.ntp.org"] });
});

test("an empty SNTP server shows its error at its row, a list error at the list (#191, #312)", async () => {
    await open();
    await tab("config");
    await ntpAdd().click();
    await check();
    const e = page.locator('[data-p="ntp.servers.2"] + .ferr');
    await e.waitFor();
    assert.equal(await e.textContent(), "Cannot be empty");
    assert.equal(await page.getAttribute('[data-p="ntp.servers.2"]', "aria-invalid"), "true");
    assert.match(await page.textContent("#msg"), /^1 error: Time · SNTP server 3 · /);
    assert.equal(await page.textContent(`${NTP} > h2.ch > .ebadge`), "1 error");
    await page.fill('[data-p="ntp.servers.2"]', "10.0.0.1");
    assert.equal(await check(), true);
    assert.equal(await page.locator(`${NTP} .ferr`).count(), 0);

    // an error of the list itself (from the JSON tab): at the field of the list
    await validateWith((j) => { j.ntp.servers = ["a", "b", "c", "d"]; });
    const l = page.locator('[data-perr="ntp.servers"] + .ferr');
    await l.waitFor();
    assert.equal(await l.textContent(), "4 servers; expected 1 to 3");
});

test("the (?) of the card Time opens its explainer, and an IPv4 server loses its leading zeros (#190, #226, #312)", async () => {
    await open();
    await tab("config");
    const b = page.locator(`${NTP} button.qi`);
    assert.equal(await b.getAttribute("aria-label"), "About SNTP servers");
    await b.click();
    await page.locator("#xpl").waitFor();
    assert.equal(await page.textContent("#xpl-t"), "SNTP servers");
    assert.match(await page.textContent("#xpl-b"), /The gateway asks server 1 first\./);
    await page.keyboard.press("Escape");
    await page.locator("#xpl").waitFor({ state: "hidden" });
    await page.fill('[data-p="ntp.servers.1"]', " 192.168.001.010 ");
    await page.focus('[data-p="ntp.servers.0"]');
    assert.equal(await page.inputValue('[data-p="ntp.servers.1"]'), "192.168.1.10");
});

/* Issue #312: the card Remote syslog (syslog.host, syslog.port, syslog.level), the second part of
 * the trial. These tests examine the card on main: the trial must keep it. */
const SYS = '.card.cc[data-cc="syslog"]';
/** The fields of the card Remote syslog: [label, data-p, value, placeholder, maxlength, (?) key] */
const sysFields = () => page.$$eval(`${SYS} .fld`, (fs) => fs.map((f) => {
    const c = f.querySelector("[data-p]"), q = f.querySelector("button.qi");
    return [f.querySelector("label").textContent, c.dataset.p, c.value, c.getAttribute("placeholder"),
        c.getAttribute("maxlength"), q ? q.dataset.x : null];
}));

test("the card Remote syslog shows its values, labels and limits (#312)", async () => {
    await open();
    await tab("config");
    assert.equal(await page.textContent(`${SYS} > h2.ch .ct`), "Remote syslog");
    assert.deepEqual(await sysFields(), [
        ["Host", "syslog.host", "192.168.1.20", "empty = off", "127", "slhost"],
        ["Port (UDP)", "syslog.port", "514", "514", null, null],
        ["Level", "syslog.level", "warning", null, null, "sllvl"],
    ]);
    assert.equal(await page.getAttribute("#i-syslog\\.port", "data-p"), "syslog.port", "the id of each control");
    assert.deepEqual(await page.$$eval('[data-p="syslog.level"] option', (os) => os.map((o) => [o.value, o.textContent])),
        [["error", "error"], ["warning", "warning"], ["info", "info (default)"], ["debug", "debug"]]);
    await noChanges();
    await page.click(`${SYS} > h2.ch > button.coll`);
    await waitText(`${SYS} > h2.ch > .tsum`, /^192\.168\.1\.20:514 · warning$/);
});

test("the card Remote syslog writes its keys, and an empty field removes its key (#312)", async () => {
    await open();
    await tab("config");
    await page.selectOption('[data-p="syslog.level"]', "debug");
    await page.fill('[data-p="syslog.port"]', "");
    await page.fill('[data-p="syslog.host"]', " 192.168.001.020 ");
    await page.focus('[data-p="syslog.level"]');
    assert.equal(await page.inputValue('[data-p="syslog.host"]'), "192.168.1.20", "the IPv4 normalization (#226)");
    await page.fill('[data-p="syslog.host"]', "logs.example.com");
    await tab("json");
    assert.deepEqual((await rawJson()).syslog, { host: "logs.example.com", level: "debug" });
    await tab("config");
    await waitText("#b-chg", /^3 changes, not saved$/);
    await save();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    assert.deepEqual(saved().syslog, { host: "logs.example.com", level: "debug" });
});

test("without syslog the card Remote syslog shows the defaults, and a view adds no key (#312)", async () => {
    const doc = JSON.parse(readFileSync(FULL_CONFIG, "utf8"));
    delete doc.syslog;
    await open({ config: JSON.stringify(doc) });
    await tab("config");
    assert.deepEqual((await sysFields()).map((f) => [f[1], f[2]]), [["syslog.host", ""], ["syslog.port", ""], ["syslog.level", "info"]]);
    await noChanges();
    await tab("json");
    assert.equal("syslog" in (await rawJson()), false, "the form adds no syslog key");
    await tab("config");
    await page.click(`${SYS} > h2.ch > button.coll`);
    await waitText(`${SYS} > h2.ch > .tsum`, /^Off$/);
});

test("an error of the card Remote syslog shows at its field (#191, #312)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="syslog.port"]', "70000");
    await check();
    const e = page.locator('[data-p="syslog.port"] + .ferr');
    await e.waitFor();
    assert.match(await e.textContent(), /^Value 70000 out of range/);
    assert.equal(await page.getAttribute('[data-p="syslog.port"]', "aria-invalid"), "true");
    assert.equal(await page.getAttribute('[data-p="syslog.port"]', "aria-describedby"), await e.getAttribute("id"));
    assert.match(await page.textContent("#msg"), /^1 error: Remote syslog · Port \(UDP\) · /);
    assert.equal(await page.textContent(`${SYS} > h2.ch > .ebadge`), "1 error");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "syslog.port");
    await page.fill('[data-p="syslog.port"]', "1514");
    assert.equal(await check(), true);
    assert.equal(await page.locator(`${SYS} .ferr`).count(), 0);
    assert.equal(await page.getAttribute('[data-p="syslog.port"]', "aria-invalid"), null);

    // a level that the parser refuses: "(invalid value)" and its error at the select
    await validateWith((j) => { j.syslog.level = "verbose"; });
    await page.locator('[data-p="syslog.level"] + .ferr').waitFor();
    assert.equal(await page.$eval('[data-p="syslog.level"]', (s) => s.selectedOptions[0].textContent), "(invalid value)");
});

test("the (?) buttons of the card Remote syslog open their explainers (#190, #312)", async () => {
    await open();
    await tab("config");
    for (const [k, t, re] of [["slhost", "Host", /syslog server/], ["sllvl", "Level", /minimum severity/]]) {
        const b = page.locator(`${SYS} button.qi[data-x="${k}"]`);
        assert.equal(await b.getAttribute("aria-label"), `About ${t}`);
        await b.click();
        await page.locator("#xpl").waitFor();
        assert.equal(await b.getAttribute("aria-expanded"), "true");
        assert.equal(await page.textContent("#xpl-t"), t);
        assert.match(await page.textContent("#xpl-b"), re);
        await page.keyboard.press("Escape");
        await page.locator("#xpl").waitFor({ state: "hidden" });
        assert.equal(await b.getAttribute("aria-expanded"), "false");
    }
    // a button of another card replaces the explainer of the card
    await page.click(`${SYS} button.qi[data-x="slhost"]`);
    await page.click('button.qi[data-x="keep"]');
    assert.equal(await page.textContent("#xpl-t"), "Keepalive (s)");
    assert.equal(await page.getAttribute(`${SYS} button.qi[data-x="slhost"]`, "aria-expanded"), "false");
});

test("+ server and x of the card Time remove the errors of the other cards, as on main (#191, #312)", async () => {
    await open();
    await tab("config");
    // the validation stops at its first error: one error of the card MQTT
    await page.fill('[data-p="mqtt.keepalive_s"]', "2");
    await check();
    await page.locator('[data-p="mqtt.keepalive_s"] + .ferr').waitFor();
    await ntpAdd().click();
    assert.equal(await page.locator("#tab-config .ferr").count(), 0, "+ server: no error stays");
    assert.equal(await page.locator('#tab-config [aria-invalid="true"]').count(), 0);
    assert.equal(await page.locator(".card.cc > h2.ch > .ebadge:not(.hidden)").count(), 0);
    await page.fill('[data-p="ntp.servers.2"]', "10.0.0.1");
    await check();
    await page.locator('[data-p="mqtt.keepalive_s"] + .ferr').waitFor();
    await page.click(`${NTP} button[aria-label="Remove the server 3"]`);
    assert.equal(await page.locator("#tab-config .ferr").count(), 0, "x: no error stays");
    assert.equal(await page.inputValue('[data-p="mqtt.keepalive_s"]'), "2", "the typed value stays");
    assert.equal(await page.textContent('.card.cc[data-cc="mqtt"] > h2.ch > .ebadge'), "");
    // x of the row with the error: its error goes too
    await page.fill('[data-p="mqtt.keepalive_s"]', "30");
    await ntpAdd().click();
    await check();
    await page.locator('[data-p="ntp.servers.2"] + .ferr').waitFor();
    await page.click(`${NTP} button[aria-label="Remove the server 3"]`);
    assert.equal(await page.locator("#tab-config .ferr").count(), 0, "x of the row removes its error");
});

// #312: two more tests of the card Time. The trials of a framework (Preact and Svelte) ran the same
// tests; they pass on the page before #312
test("the card Time: add, remove, the default server, the IPv4 form and the errors (#312)", async () => {
    const rows = () => page.evaluate(() => [...document.querySelectorAll('#f-ntp [data-p^="ntp.servers."]')]
        .map((e) => [e.dataset.p, e.value, e.placeholder, e.getAttribute("aria-label")]));
    const btn = (name) => page.getByRole("button", { name, exact: true });
    await open();
    await tab("config");
    assert.deepEqual(await rows(), [["ntp.servers.0", "pool.ntp.org", "", "SNTP server 1"],
                                    ["ntp.servers.1", "192.168.1.1", "", "SNTP server 2"]]);
    assert.equal(await page.getAttribute('[data-p="ntp.servers.0"]', "maxlength"), "127");
    assert.equal(await page.getAttribute('#f-ntp [role="group"]', "aria-labelledby"), "l-ntp");
    assert.equal(await page.textContent("#l-ntp"), "SNTP servers");
    assert.equal(await btn("Remove the server 1").isEnabled(), true);
    assert.equal(await page.isVisible("#f-ntp .ladd .hint"), false);
    // + server: an empty row with the focus; at 3 servers, + server is off and the hint shows
    await btn("+ server").click();
    await page.locator('[data-p="ntp.servers.2"]').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "ntp.servers.2");
    assert.equal(await btn("+ server").isEnabled(), false);
    assert.equal(await page.textContent("#f-ntp .ladd .hint"), "3 servers at most.");
    // the IPv4 form of #226 when the field loses the focus
    await page.fill('[data-p="ntp.servers.2"]', " 010.000.000.001 ");
    await page.locator('[data-p="ntp.servers.0"]').focus();
    assert.equal(await page.inputValue('[data-p="ntp.servers.2"]'), "10.0.0.1");
    // x removes its row; the values of the other rows stay
    await btn("Remove the server 1").click();
    await page.locator('[data-p="ntp.servers.2"]').waitFor({ state: "detached" });
    assert.deepEqual((await rows()).map((r) => r[1]), ["192.168.1.1", "10.0.0.1"]);
    assert.equal(await btn("+ server").isEnabled(), true);
    // the summary of the closed card
    await page.click('.card.cc[data-cc="ntp"] > h2.ch > button.coll');
    await waitText('.card.cc[data-cc="ntp"] > h2.ch > .tsum', /^192\.168\.1\.1, 10\.0\.0\.1$/);
    await page.click('.card.cc[data-cc="ntp"] > h2.ch > button.coll');
    await tab("json");
    assert.deepEqual((await rawJson()).ntp.servers, ["192.168.1.1", "10.0.0.1"]);
    // an empty row is an error at its field (#191)
    await tab("config");
    await btn("+ server").click();
    await page.locator('[data-p="ntp.servers.2"]').waitFor();
    await check();
    await page.locator('[data-p="ntp.servers.2"] + .ferr').waitFor();
    assert.equal(await page.getAttribute('[data-p="ntp.servers.2"]', "aria-invalid"), "true");
    assert.equal(await page.textContent('.card.cc[data-cc="ntp"] > h2.ch > .ebadge'), "1 error");
    // x removes a row down to one row: the x of the last row is off
    for (const n of [3, 2]) {
        await btn(`Remove the server ${n}`).click();
        await page.locator(`[data-p="ntp.servers.${n - 1}"]`).waitFor({ state: "detached" });
    }
    assert.deepEqual(await rows(), [["ntp.servers.0", "192.168.1.1", "", "SNTP server 1"]]);
    assert.equal(await btn("Remove the server 1").isEnabled(), false);
    await tab("json");
    assert.deepEqual((await rawJson()).ntp.servers, ["192.168.1.1"]);
});

test("the card Time without ntp.servers: no change, and + server starts from the default (#312)", async () => {
    await open();
    await editJson((j) => { delete j.ntp; });
    await page.locator('[data-p="ntp.servers.0"][placeholder="pool.ntp.org (default)"]').waitFor();
    await tab("json");
    assert.equal("ntp" in (await rawJson()), false, "a view of the form adds no key");
    await tab("config");
    await page.getByRole("button", { name: "+ server", exact: true }).click();
    await page.locator('[data-p="ntp.servers.1"]').waitFor();
    assert.equal(await page.inputValue('[data-p="ntp.servers.0"]'), "pool.ntp.org");
    await tab("json");
    assert.deepEqual((await rawJson()).ntp.servers, ["pool.ntp.org", ""]);
    // an error of the list shows at the list (#191)
    await validateWith((j) => { j.ntp.servers = ["a", "b", "c", "d"]; });
    await page.locator('[data-perr="ntp.servers"] + .ferr').waitFor();
});

// #312: more tests of the card Remote syslog and of + and x of the card Time, shared by the two
// trials of a framework. The same tests pass on the page before #312
test("the card Remote syslog: values, labels, limits, explainers and changes (#312)", async () => {
    await open();
    await tab("config");
    const attrs = (p) => page.evaluate((q) => {
        const e = document.querySelector(`#f-syslog [data-p="${q}"]`);
        return [e.value, e.getAttribute("placeholder"), e.getAttribute("maxlength"), document.querySelector(`label[for="${e.id}"]`).textContent];
    }, p);
    assert.deepEqual(await attrs("syslog.host"), ["192.168.1.20", "empty = off", "127", "Host"]);
    assert.deepEqual(await attrs("syslog.port"), ["514", "514", null, "Port (UDP)"]);
    assert.deepEqual(await attrs("syslog.level"), ["warning", null, null, "Level"]);
    assert.deepEqual(await page.$$eval('#f-syslog [data-p="syslog.level"] option', (os) => os.map((o) => o.textContent)),
                     ["error", "warning", "info (default)", "debug"]);
    assert.deepEqual(await page.$$eval("#f-syslog button.qi", (bs) => bs.map((b) => [b.dataset.x, b.getAttribute("aria-label")])),
                     [["slhost", "About Host"], ["sllvl", "About Level"]]);
    // the explainer of a field of the card (#190)
    const q = page.locator('#f-syslog button.qi[data-x="sllvl"]');
    await q.click();
    await page.locator("#xpl").waitFor();
    assert.equal(await page.textContent("#xpl-t"), "Level");
    assert.match(await page.textContent("#xpl-b"), /minimum severity/);
    assert.equal(await q.getAttribute("aria-expanded"), "true");
    await page.keyboard.press("Escape");
    await page.locator("#xpl").waitFor({ state: "hidden" });
    // the IPv4 form of #226; an empty port removes the key; a select writes its value
    await page.fill('[data-p="syslog.host"]', " 010.000.000.001 ");
    await page.locator('[data-p="syslog.port"]').focus();
    assert.equal(await page.inputValue('[data-p="syslog.host"]'), "10.0.0.1");
    await page.fill('[data-p="syslog.port"]', "");
    await page.selectOption('[data-p="syslog.level"]', "debug");
    await waitText("#b-chg", /3 changes/);
    await page.click('.card.cc[data-cc="syslog"] > h2.ch > button.coll');
    await waitText('.card.cc[data-cc="syslog"] > h2.ch > .tsum', /^10\.0\.0\.1:514 · debug$/);
    await page.click('.card.cc[data-cc="syslog"] > h2.ch > button.coll');
    await tab("json");
    assert.deepEqual((await rawJson()).syslog, { host: "10.0.0.1", level: "debug" });
    // the JSON tab gives the values to the form
    await page.fill("#raw", JSON.stringify({ ...(await rawJson()), syslog: { host: "log.local", port: 1514 } }, null, 2));
    await tab("config");
    assert.deepEqual(await page.evaluate(() => ["host", "port", "level"].map((k) => document.querySelector(`[data-p="syslog.${k}"]`).value)),
                     ["log.local", "1514", "info"]);
});

test("the card Remote syslog: the errors at the fields, and a view without the key adds nothing (#312)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="syslog.port"]', "0");
    await check();
    const e = page.locator('[data-p="syslog.port"] + .ferr');
    await e.waitFor();
    assert.match(await e.textContent(), /^[A-Z]/);
    assert.equal(await page.getAttribute('[data-p="syslog.port"]', "aria-invalid"), "true");
    assert.equal(await page.textContent('.card.cc[data-cc="syslog"] > h2.ch > .ebadge'), "1 error");
    assert.match(await page.textContent("#msg"), /^1 error: Remote syslog · Port \(UDP\) · /);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "syslog.port");
    await page.fill('[data-p="syslog.port"]', "515");
    assert.equal(await check(), true);
    assert.equal(await page.locator(".ferr").count(), 0);
    assert.equal(await page.getAttribute('[data-p="syslog.port"]', "aria-invalid"), null);
    // a value that the parser refuses: "(invalid value)" stays until a selection (q8 of #310), and
    // its error shows at the select
    await validateWith((j) => { j.syslog.level = "verbose"; });
    await page.locator('[data-p="syslog.level"] + .ferr').waitFor();
    assert.equal(await page.$eval('[data-p="syslog.level"]', (s) => s.selectedOptions[0].textContent), "(invalid value)");
    // without the key: the defaults show, and a view adds no key
    await editJson((j) => { delete j.syslog; });
    assert.deepEqual(await page.evaluate(() => ["host", "port", "level"].map((k) => document.querySelector(`[data-p="syslog.${k}"]`).value)),
                     ["", "", "info"]);
    await page.selectOption('[data-p="syslog.level"]', "info");
    await tab("json");
    assert.equal("syslog" in (await rawJson()), false, "a view and the default selection add no key");
});

/* Issue #312, third step: the cases of the two reviews of the trials. The tests pass on main (1082f87). */
/** Open the page on the full configuration without the key @p key, and go to the Configuration tab. */
async function openWithout(key) {
    const doc = JSON.parse(readFileSync(FULL_CONFIG, "utf8"));
    delete doc[key];
    await open({ config: JSON.stringify(doc) });
    await tab("config");
}

test("a typed and then cleared field of Remote syslog adds no key, also in the saved document (#312)", async () => {
    await openWithout("syslog");
    await page.fill('[data-p="syslog.host"]', "x");
    await page.fill('[data-p="syslog.host"]', "");
    await page.fill('[data-p="syslog.port"]', "5");
    await page.fill('[data-p="syslog.port"]', "");
    await page.selectOption('[data-p="syslog.level"]', "debug");
    await page.selectOption('[data-p="syslog.level"]', "info");
    await noChanges();
    await tab("json");
    assert.equal("syslog" in (await rawJson()), false, "no syslog key, also no empty object");
    await tab("config");
    await page.fill('[data-p="mqtt.keepalive_s"]', "47");
    await waitText("#b-chg", /^1 change, not saved$/);
    await save();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    for (const r of mock.requests.filter((q) => q.method === "PUT")) {
        assert.equal("syslog" in JSON.parse(r.body), false, `no syslog key in ${r.path}`);
    }
});

test("a typed and then cleared default row of the card Time adds no key (#312)", async () => {
    await openWithout("ntp");
    await page.fill('[data-p="ntp.servers.0"]', "x");
    await page.fill('[data-p="ntp.servers.0"]', "");
    assert.equal(await page.getAttribute('[data-p="ntp.servers.0"]', "placeholder"), "pool.ntp.org (default)");
    await noChanges();
    await tab("json");
    assert.equal("ntp" in (await rawJson()), false, "no ntp key, also no empty object");
});

test("after + server the key of the card Time stays, also when the rows are cleared again (#312)", async () => {
    await openWithout("ntp");
    await ntpAdd().click();
    await page.click(`${NTP} button[aria-label="Remove the server 2"]`);
    await page.fill('[data-p="ntp.servers.0"]', "");
    await tab("json");
    assert.deepEqual((await rawJson()).ntp, { servers: [""] }, "+ server made the key");
    await tab("config");
    await check();
    const e = page.locator('[data-p="ntp.servers.0"] + .ferr');
    await e.waitFor();
    assert.equal(await e.textContent(), "Cannot be empty");
});

test("an error of a list at a static container stays after + server and x of the card Time (#191, #312)", async () => {
    await open();
    await editJson((j) => {
        j.device_types = Array.from({ length: 17 }, (_, i) => ({ name: `T${i}`, tags: [{ name: "v", area: "holding", address: 0, type: "uint16" }] }));
    });
    await check();
    const e = page.locator("#f-dt + .ferr");
    await e.waitFor();
    assert.match(await e.textContent(), /17 device types/);
    await ntpAdd().click();
    assert.equal(await page.locator("#f-dt + .ferr").count(), 1, "+ server: the error stays at the list");
    assert.match(await page.textContent("#msg"), /^1 error: /, "the bar still counts it");
    await page.click(`${NTP} button[aria-label="Remove the server 3"]`);
    assert.equal(await page.locator("#f-dt + .ferr").count(), 1, "x: the error stays at the list");
});

test("a typed number shows the value of the document after the JSON tab and after Discard (#312)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="syslog.port"]', "0514");
    await tab("json");
    assert.equal((await rawJson()).syslog.port, 514);
    await tab("config");
    assert.equal(await page.inputValue('[data-p="syslog.port"]'), "514", "the JSON tab and back");
    await page.fill('[data-p="syslog.port"]', "01515");
    await waitText("#b-chg", /^1 change, not saved$/);
    await page.click("#b-disc");
    await (await dialog("Discard the 1 change?")).click();
    await noChanges();
    assert.equal(await page.inputValue('[data-p="syslog.port"]'), "514", "Discard");
});

test("the option (invalid value) stays until the form draws again, and a selection of it gives the value back (#167, #312)", async () => {
    await open();
    await editJson((j) => { j.syslog.level = "verbose"; });
    const lvl = '[data-p="syslog.level"]';
    await page.selectOption(lvl, "debug");
    await tab("json");
    assert.equal((await rawJson()).syslog.level, "debug");
    await tab("config");
    // the JSON tab drew the form again from "debug": select "verbose" back through the JSON tab
    await editJson((j) => { j.syslog.level = "verbose"; });
    await page.selectOption(lvl, "info");
    assert.equal(await page.$eval(lvl, (e) => [...e.options].some((o) => o.textContent === "(invalid value)")), true,
        "the option stays after the selection");
    await page.selectOption(lvl, { label: "(invalid value)" });
    await tab("json");
    assert.equal((await rawJson()).syslog.level, "verbose", "the stored value comes back");
});

test("two warnings of one field of Remote syslog show at the field (#191, #290, #312)", async () => {
    await open();
    await tab("config");
    await page.route((u) => u.pathname === "/api/config" && u.search === "?dry_run=1", (r) => r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ ok: true, saved: false, warnings: [{ path: "syslog.host", message: "syslog.host: first warning" },
            { path: "syslog.host", message: "syslog.host: second warning" }], warning_count: 2 }),
    }));
    await page.fill('[data-p="syslog.host"]', "logs.example.com");
    assert.equal(await check(), true);
    const w = page.locator(`${SYS} .fwarn`);
    await w.first().waitFor();
    assert.deepEqual((await w.allTextContents()).sort(), ["First warning", "Second warning"]);
    const d = await page.getAttribute('[data-p="syslog.host"]', "aria-describedby");
    assert.ok(d && (await page.locator(`${SYS} .fwarn[id="${d}"]`).count()) === 1, "aria-describedby names a warning");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

// #332: the card Devices was the last card that readForms() read. The test "a stored value of a
// wrong type in a device stays when the form only shows it (A1, #332)" examines its fields now,
// and #333 removes readForms()

/* Issue #312: the tests of the coverage review of the moved code (decision of the product owner,
 * 2026-12-03). They pass on main (1082f87), except the test of decision A1 (see its comment). */
const XPL = "#xpl", LVL = '#f-syslog button.qi[data-x="sllvl"]', HOST = '#f-syslog button.qi[data-x="slhost"]';
const xplOpen = () => page.evaluate(() => !document.getElementById("xpl").classList.contains("hidden"));

test("the explainer opens below its (?) button and follows it at a scroll (#190, #312)", async () => {
    await open();
    await tab("config");
    const b = page.locator(LVL);
    await b.scrollIntoViewIfNeeded();
    await b.click();
    await page.locator(XPL).waitFor();
    assert.equal(await page.getAttribute(XPL, "role"), "tooltip");
    assert.match(await page.getAttribute(XPL, "style"), /left: .*top: /);
    const gap = async () => {
        const r = await b.boundingBox(), x = await page.locator(XPL).boundingBox();
        return [Math.round(x.y - (r.y + r.height)), Math.round(x.x - Math.max(8, r.x - 8))];
    };
    const [below, left] = await gap();
    assert.ok(Math.abs(below - 6) <= 1, `6 px below the button (${below})`);
    assert.ok(Math.abs(left) <= 1, `left at the button - 8 px (${left})`);
    const y0 = (await b.boundingBox()).y;
    await page.mouse.wheel(0, 100);
    await page.waitForFunction((y) => { const e = document.querySelector('#f-syslog button.qi[data-x="sllvl"]'); return Math.abs(e.getBoundingClientRect().y - y) > 50; }, y0);
    await page.waitForFunction(() => {
        const b = document.querySelector('#f-syslog button.qi[data-x="sllvl"]').getBoundingClientRect(), x = document.getElementById("xpl").getBoundingClientRect();
        return Math.abs(x.y - (b.y + b.height) - 6) <= 1;
    });
});

test("at a phone width the explainer is a sheet; Close and Esc give the focus back to the (?) button (#190, #312)", async () => {
    await open();
    await page.setViewportSize({ width: 390, height: 844 });
    await tab("config");
    const b = page.locator(LVL);
    await b.scrollIntoViewIfNeeded();
    await b.focus();
    await b.hover();
    await page.waitForTimeout(200);
    assert.equal(await xplOpen(), false, "focus and hover do not open the sheet");
    await b.click();
    await page.locator(XPL).waitFor();
    assert.deepEqual(await page.evaluate(() => {
        const x = document.getElementById("xpl");
        return [x.className, x.getAttribute("role"), x.getAttribute("aria-modal"), x.getAttribute("aria-labelledby"), x.getAttribute("style"),
            document.querySelector(".scrim").classList.contains("hidden"), document.activeElement.getAttribute("aria-label")];
    }), ["xpl sheet", "dialog", "true", "xpl-t", null, false, "Close"]);
    await page.click("#xpl .x");
    await page.locator(XPL).waitFor({ state: "hidden" });
    assert.deepEqual(await page.evaluate(() => [document.querySelector(".scrim").classList.contains("hidden"), document.activeElement.dataset.x,
        document.activeElement.getAttribute("aria-expanded")]), [true, "sllvl", "false"], "Close: the focus goes back to the (?) button");
    await page.waitForTimeout(200);
    assert.equal(await xplOpen(), false, "the focus back does not open it again");
    await b.click();
    await page.locator(XPL).waitFor();
    await page.keyboard.press("Escape");
    await page.locator(XPL).waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement.dataset.x), "sllvl", "Esc: the focus goes back to the (?) button");
    // a desktop explainer becomes the sheet at a phone width
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.click(HOST);
    await page.locator(XPL).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.getElementById("xpl").classList.contains("sheet"));
    assert.equal(await page.evaluate(() => document.querySelector(".scrim").classList.contains("hidden")), false);
});

test("at a phone width Tab and Shift+Tab stay in the explainer sheet; Esc gives the focus back (#375)", async () => {
    await open();
    await page.setViewportSize({ width: 390, height: 844 });
    await tab("config");
    const b = page.locator(HOST);
    await b.scrollIntoViewIfNeeded();
    await b.focus();
    await page.keyboard.press("Enter");
    await page.locator(XPL).waitFor();
    // the focus on Close of the open sheet, and the scroll of the page
    const state = () => page.evaluate(() => [document.activeElement.matches("#xpl.sheet:not(.hidden) .x"), scrollY]);
    const [onClose, y0] = await state();
    assert.equal(onClose, true, "Enter opens the sheet with the focus on Close");
    for (const k of ["Tab", "Tab", "Shift+Tab", "Shift+Tab"]) {
        await page.keyboard.press(k);
        assert.deepEqual(await state(), [true, y0], `${k}: the sheet stays open, the focus stays on Close, the page does not scroll`);
    }
    // a tap on the text of the sheet puts the focus on the body: Tab goes back to Close
    await page.click("#xpl-b p");
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true, "the tap moves the focus to the body");
    await page.keyboard.press("Tab");
    assert.deepEqual(await state(), [true, y0], "Tab after a tap on the text: the focus on Close");
    await page.keyboard.press("Escape");
    await page.locator(XPL).waitFor({ state: "hidden" });
    assert.equal(await hasFocus(HOST), true, "Esc: the focus goes back to the (?) button");
    // Esc after a tap on the text, and a tap on the scrim, also give the focus back
    for (const how of ["Esc", "scrim"]) {
        await page.keyboard.press("Enter");
        await page.locator(XPL).waitFor();
        await page.click("#xpl-b p");
        if (how === "Esc") await page.keyboard.press("Escape");
        else await page.mouse.click(195, 40);
        await page.locator(XPL).waitFor({ state: "hidden" });
        assert.equal(await hasFocus(HOST), true, `${how} after a tap on the text: the focus goes back to the (?) button`);
    }
});

// Before #375 the Tab moved the focus to the next field and the focusin closed the sheet
test("a pinned explainer that a resize makes a sheet: Tab from its (?) button goes to Close; Close gives the focus back (#375)", async () => {
    await open();
    await tab("config");
    await page.click(HOST);
    await page.locator(XPL).waitFor();
    assert.equal(await hasFocus(HOST), true, "the click puts the focus on the (?) button");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.getElementById("xpl").classList.contains("sheet"));
    assert.equal(await hasFocus(HOST), true, "the resize does not move the focus");
    const onClose = () => page.evaluate(() => document.activeElement.matches("#xpl.sheet:not(.hidden) .x"));
    await page.keyboard.press("Tab");
    assert.equal(await onClose(), true, "Tab: the sheet stays open and the focus goes to Close");
    await page.keyboard.press("Shift+Tab");
    assert.equal(await onClose(), true, "Shift+Tab: the sheet stays open and the focus stays on Close");
    await page.click("#xpl .x");
    await page.locator(XPL).waitFor({ state: "hidden" });
    assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.x, document.activeElement.getAttribute("aria-expanded")]),
        ["slhost", "false"], "Close: the focus goes back to the (?) button");
});

// A guard: the trap of #375 is only for the sheet, the desktop popup is not a dialog
test("at a desktop width Tab and Shift+Tab leave a pinned explainer and close it (#375)", async () => {
    await open();
    await tab("config");
    for (const [k, away] of [["Tab", true], ["Shift+Tab", false]]) {
        await page.click(HOST);
        await page.locator(XPL).waitFor();
        assert.equal(await hasFocus(HOST), true, "the click pins the popup with the focus on the (?) button");
        await page.keyboard.press(k);
        await page.locator(XPL).waitFor({ state: "hidden" });
        assert.equal(await page.evaluate(() => document.activeElement.closest("#xpl") === null && document.activeElement.dataset.x !== "slhost"), true,
            `${k}: the focus goes to another control of the page`);
        if (away) assert.equal(await hasFocus('[data-p="syslog.host"]'), true, "Tab: the focus goes to the next field");
    }
});

// #375: a sheet is a modal dialog, also a focus popup that a resize makes a sheet: it is pinned
test("a focus explainer that a resize makes a sheet keeps the focus; Esc gives it back (#375)", async () => {
    await open();
    await tab("config");
    await page.focus('[data-p="syslog.host"]');
    await page.keyboard.press("Shift+Tab");
    await page.locator(XPL).waitFor();
    assert.equal(await hasFocus(HOST), true, "Shift+Tab: the focus on the (?) button opens its popup");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.getElementById("xpl").classList.contains("sheet"));
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.matches("#xpl.sheet:not(.hidden) .x")), true,
        "Tab: the sheet stays open and the focus goes to Close");
    await page.keyboard.press("Escape");
    await page.locator(XPL).waitFor({ state: "hidden" });
    assert.equal(await hasFocus(HOST), true, "Esc: the focus goes back to the (?) button");
});

test("a sheet that a wider window makes a popup gives the focus back to its (?) button; Esc and Tab go on from there (#403)", async () => {
    await open();
    await page.setViewportSize({ width: 390, height: 844 });
    await tab("config");
    await page.focus(HOST);
    await page.keyboard.press("Enter");
    await page.locator(XPL).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.matches("#xpl.sheet .x")), true, "the sheet: the focus on Close");
    // the phone turns: the sheet changes into a popup
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => { const x = document.getElementById("xpl"); return !x.classList.contains("sheet") && !x.classList.contains("hidden"); });
    assert.equal(await hasFocus(HOST), true, "the popup: the focus on the (?) button, not on the body");
    assert.equal(await page.getAttribute(HOST, "aria-expanded"), "true", "the popup stays open");
    // a guard: a second wider window does not move the focus again, and the popup stays open
    await page.setViewportSize({ width: 1280, height: 900 });
    assert.deepEqual([await hasFocus(HOST), await xplOpen()], [true, true], "a second resize: the focus stays on the (?) button");
    await page.keyboard.press("Escape");
    await page.locator(XPL).waitFor({ state: "hidden" });
    assert.equal(await hasFocus(HOST), true, "Esc: the focus stays on the (?) button");
    await page.keyboard.press("Tab");
    assert.equal(await hasFocus('[data-p="syslog.host"]'), true, "Tab goes on from the card");
    // a guard: the focus that came back (xskip) does not stop the next focus from opening the popup
    await page.keyboard.press("Shift+Tab");
    await page.locator(XPL).waitFor();
    assert.equal(await hasFocus(HOST), true, "Shift+Tab: the focus on the (?) button opens its popup again");
    await page.keyboard.press("Tab");
    await page.locator(XPL).waitFor({ state: "hidden" });
    // a tap on the text of the sheet puts the focus on the body: the popup also gives it back to the button
    await page.setViewportSize({ width: 390, height: 844 });
    await page.focus(HOST);
    await page.keyboard.press("Enter");
    await page.locator(XPL).waitFor();
    await page.click("#xpl-b p");
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true, "the tap moves the focus to the body");
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => !document.getElementById("xpl").classList.contains("sheet"));
    assert.equal(await hasFocus(HOST), true, "after a tap: the focus on the (?) button");
    await page.keyboard.press("Escape");
    await page.locator(XPL).waitFor({ state: "hidden" });
    assert.equal(await hasFocus(HOST), true, "Esc: the focus stays on the (?) button");
});

// A guard: the focus on the (?) button stays there (no focus that comes back and leaves xskip set);
// a second change into a sheet keeps the trap of #375, and the next popup takes the focus from Close
test("a sheet that becomes a popup two times: the focus on the (?) button stays, Close goes back to it; a click outside closes the popup (#403)", async () => {
    await open();
    await tab("config");
    // the keyboard pins the popup (Enter is a click): the pointer stays away from the (?) button
    await page.mouse.move(1200, 850);
    await page.focus(HOST);
    await page.keyboard.press("Enter");
    await page.locator(XPL).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.getElementById("xpl").classList.contains("sheet"));
    assert.equal(await hasFocus(HOST), true, "the sheet: the focus stays on the (?) button");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForFunction(() => !document.getElementById("xpl").classList.contains("sheet"));
    assert.deepEqual([await hasFocus(HOST), await xplOpen()], [true, true], "the popup: the focus stays on the (?) button, the popup stays open");
    // Tab leaves the pinned popup (#375); Shift+Tab: the focus on the (?) button opens it again (no xskip stays set)
    await page.keyboard.press("Tab");
    await page.locator(XPL).waitFor({ state: "hidden" });
    await page.keyboard.press("Shift+Tab");
    await page.locator(XPL).waitFor();
    assert.equal(await hasFocus(HOST), true, "Shift+Tab: the focus on the (?) button opens its popup again");
    // the popup becomes a sheet again: Tab goes to Close (#375)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.getElementById("xpl").classList.contains("sheet"));
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.matches("#xpl.sheet:not(.hidden) .x")), true,
        "Tab: the focus on Close of the second sheet");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForFunction(() => !document.getElementById("xpl").classList.contains("sheet"));
    assert.equal(await hasFocus(HOST), true, "the second popup: the focus goes from Close to the (?) button");
    // the popup is pinned: it stays when the pointer goes away, and a click outside closes it
    await page.mouse.move(1200, 850);
    await page.waitForTimeout(400);
    assert.equal(await xplOpen(), true, "the pinned popup stays when the pointer goes away");
    await page.mouse.click(1200, 850);
    await page.locator(XPL).waitFor({ state: "hidden" });
    assert.equal(await page.getAttribute(HOST, "aria-expanded"), "false", "a click outside closes the popup");
});

// A guard: a focus on the body moves only after a tap in the sheet, not for a popup of the pointer (hover)
test("a popup of the pointer that becomes a sheet and a popup again does not take the focus from the body (#403)", async () => {
    await open();
    await tab("config");
    await page.evaluate(() => document.activeElement.blur());
    await page.hover(HOST);
    await page.locator(XPL).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.getElementById("xpl").classList.contains("sheet"));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForFunction(() => !document.getElementById("xpl").classList.contains("sheet"));
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true, "the focus stays on the body");
});

// The Status tab draws its (?) buttons at each poll (#334): the focus stays on the same button
test("a sheet of the Status tab that a wider window makes a popup gives the focus back to its (?) button, also at the next polls (#403)", async () => {
    await open();
    await page.setViewportSize({ width: 390, height: 844 });
    const q = "#st-mb button.qi[data-k]";
    await page.locator(q).first().waitFor();
    await page.focus(q);
    await page.keyboard.press("Enter");
    await page.locator(XPL).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.matches("#xpl.sheet .x")), true, "the sheet: the focus on Close");
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => { const x = document.getElementById("xpl"); return !x.classList.contains("sheet") && !x.classList.contains("hidden"); });
    assert.equal(await hasFocus(q), true, "the popup: the focus on the (?) button, not on the body");
    await waitPolls(nPolls() + 2);
    assert.deepEqual([await hasFocus(q), await xplOpen(), await page.getAttribute(q, "aria-expanded")], [true, true, "true"],
        "the next polls: the focus stays on the (?) button and the popup stays open");
    await page.keyboard.press("Escape");
    await page.locator(XPL).waitFor({ state: "hidden" });
    assert.equal(await hasFocus(q), true, "Esc: the focus stays on the (?) button");
});

test("a click pins the explainer; the pointer on it keeps it open; a second click closes it (#190, #312)", async () => {
    await open();
    await tab("config");
    const b = page.locator(LVL);
    await b.hover();
    await page.locator(XPL).waitFor();
    const x = await page.locator(XPL).boundingBox();
    await page.mouse.move(x.x + 20, x.y + 20, { steps: 5 });
    await page.waitForTimeout(400);
    assert.equal(await xplOpen(), true, "the pointer on the popup keeps it open");
    await b.click();
    await page.mouse.move(0, 0);
    await page.waitForTimeout(400);
    assert.equal(await xplOpen(), true, "a pinned popup stays when the pointer leaves");
    await b.click();
    await page.locator(XPL).waitFor({ state: "hidden" });
    // the keyboard: the focus opens it and names it, Tab away closes it
    await page.focus('[data-p="syslog.host"]');
    await page.keyboard.press("Shift+Tab");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.x), "slhost");
    await page.locator(XPL).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-describedby")), "xpl");
    await page.keyboard.press("Tab");
    await page.locator(XPL).waitFor({ state: "hidden" });
});

// #334: the poll draws only the changed parts, thus the button stays the same element (on main,
// before #334, the poll drew the button again and xKeep() of help.js moved the explainer to it)
test("the explainer of a (?) button of the Status tab stays open at the next polls (#190, #312, #334)", async () => {
    await open();
    const b = page.locator("#st-mb button.qi[data-k]").first();
    await b.waitFor();
    const old = await b.elementHandle(), n0 = nPolls();
    await b.click();
    await page.locator(XPL).waitFor();
    await waitPolls(n0 + 3);
    assert.equal(await old.evaluate((o) => o.isConnected), true, "the same button");
    assert.deepEqual(await page.evaluate(() => {
        const n = document.querySelector("#st-mb button.qi[data-k]");
        return [n.getAttribute("aria-expanded"), n.classList.contains("on"), !document.getElementById("xpl").classList.contains("hidden")];
    }), ["true", true, true]);
    await page.keyboard.press("Escape");
    await page.locator(XPL).waitFor({ state: "hidden" });
    assert.equal(await page.getAttribute("#st-mb button.qi[data-k]", "aria-expanded"), "false");
});

test("an error sent from the JSON tab links to its field in a moved card (#191, #312)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-close");
    await tab("json");
    const j = await rawJson();
    j.syslog.port = 70000;
    await page.fill("#raw", JSON.stringify(j, null, 2));
    await check();
    await page.locator("#msg").getByText(/^1 error: Remote syslog · Port \(UDP\): Value 70000 out of range .* · Show in the form$/).waitFor();
    await page.locator("#msg a").getByText("Show in the form").click();
    await page.locator('[data-p="syslog.port"] + .ferr').waitFor();
    assert.equal(await page.isVisible('[data-p="syslog.port"]'), true, "the card opens");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "syslog.port");
    assert.equal(await page.getAttribute('[data-p="syslog.port"]', "aria-invalid"), "true");
    assert.equal(await page.textContent(`${SYS} > h2.ch > .ebadge`), "1 error");
});

test("an error in the closed card Time opens the card; the error of the list has its attributes and the focus (#191, #312)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-close");
    await editJson((j) => { j.ntp.servers = ["a", ""]; });
    await check();
    const e = page.locator('[data-p="ntp.servers.1"] + .ferr');
    await e.waitFor();
    assert.equal(await page.isVisible('[data-p="ntp.servers.1"]'), true, "the card opens");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "ntp.servers.1");
    assert.equal(await page.getAttribute('[data-p="ntp.servers.1"]', "aria-describedby"), await e.getAttribute("id"));
    assert.match(await page.textContent("#msg"), /^1 error: Time · SNTP server 2 · /);
    await validateWith((j) => { j.ntp.servers = ["a", "b", "c", "d"]; });
    await page.locator('[data-perr="ntp.servers"] + .ferr').waitFor();
    assert.deepEqual(await page.evaluate(() => {
        const l = document.querySelector('[data-perr="ntp.servers"]');
        return [l.classList.contains("err"), l.getAttribute("aria-invalid"), l.getAttribute("aria-describedby") === l.nextElementSibling.id, document.activeElement === l];
    }), [true, "true", true, true]);
});

test("the notes of one field: the last one first, a warning has no aria-invalid (#191, #312)", async () => {
    await open();
    await tab("config");
    await page.route((u) => u.pathname === "/api/config" && u.search === "?dry_run=1", (r) => r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ ok: true, saved: false, warnings: [{ path: "syslog.host", message: "syslog.host: first warning" },
            { path: "syslog.host", message: "syslog.host: second warning" }], warning_count: 2 }),
    }));
    await page.fill('[data-p="syslog.host"]', "logs.example.com");
    await page.click("#b-save");
    await page.locator("#dlg[open]").waitFor();
    assert.deepEqual(await page.evaluate(() => {
        const e = document.querySelector('[data-p="syslog.host"]'), n = [];
        for (let x = e.nextElementSibling; x && x.classList.contains("fwarn"); x = x.nextElementSibling) n.push([x.textContent, x.id]);
        return { texts: n.map((x) => x[0]), first: e.getAttribute("aria-describedby") === n[0][1], wrn: e.classList.contains("wrn"), inv: e.getAttribute("aria-invalid") };
    }), { texts: ["Second warning", "First warning"], first: true, wrn: true, inv: null });
    await page.click("#dlg-no");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the explainer formats its text: paragraphs, the last line in grey, code (#190, #312)", async () => {
    await open();
    await tab("config");
    await page.click(LVL);
    await page.locator(XPL).waitFor();
    assert.deepEqual(await page.$$eval("#xpl-b > p", (ps) => ps.map((p) => p.className)), ["", "mut"]);
    await page.click('button.qi[data-x="host"]');
    assert.ok(await page.locator("#xpl-b code").count() > 0, "a text with backticks has code");
});

// Decision A1 of the product owner (2026-12-03): a moved component does not convert a stored value
// of a wrong type when the form only shows it; the validation marks it at its field. This test did
// NOT pass on main before #312 (1082f87): there readForms() converted the values ("514" -> 514, 5 ->
// "5") and the bar counted 3 changes without an edit. #333 removes readForms().
test("a moved card keeps a stored value of a wrong type when the form only shows it (A1, #312)", async () => {
    const doc = JSON.parse(readFileSync(FULL_CONFIG, "utf8"));
    doc.syslog.port = "514";
    doc.syslog.host = 5;
    doc.ntp.servers = [5, "x"];
    await open({ config: JSON.stringify(doc) });
    await tab("config");
    await noChanges();
    await tab("json");
    const j = await rawJson();
    assert.deepEqual([j.syslog.port, j.syslog.host, j.ntp.servers], ["514", 5, [5, "x"]], "the stored values stay");
    await tab("config");
    // a change of another card shows the bar; the check then marks the first wrong value at its field
    await page.fill('[data-p="mqtt.keepalive_s"]', "31");
    await check();
    await page.locator('[data-p="ntp.servers.0"] + .ferr').waitFor();
    // #373: the error tells the stored type and the action
    assert.equal(await page.textContent('[data-p="ntp.servers.0"] + .ferr'), "The stored value is the number 5, not a text. Type the value again.");
});

const NUM373 = (v) => `The stored value is the text "${v}", not a number. Type the value again.`;
const STR373 = (v) => `The stored value is the number ${v}, not a text. Type the value again.`;
const BOOL373 = (v) => `The stored value is ${typeof v === "string" ? `the text "${v}"` : `the number ${v}`}, not true or false. Set the checkbox again.`;
/** The note of a wrong type of each path of @p ps: [class, text], or null without a note. */
const typeNotes = (ps) => page.evaluate((a) => Object.fromEntries(a.map((p) => {
    const n = document.getElementById(`tn-${p}`);
    return [p, n && [n.className, n.textContent]];
})), ps);
/** The notes after the control of @p p: [[class, text]], in their order. */
const notesAt = (p) => page.$$eval(`[data-p="${p}"] ~ .ferr, [data-p="${p}"] ~ .fwarn`, (ns) => ns.map((n) => [n.className, n.textContent]));
/** The state of the checkbox @p sel: [checked, indeterminate]. */
const boxState = (sel) => page.$eval(sel, (e) => [e.checked, e.indeterminate]);

/* #373: a stored value of a wrong type shows a note at its field already at the draw: the stored type
   and the action. A checkbox shows neither on nor off (indeterminate). After a check, the note is the
   text of the error of the field. A1: the form converts nothing. This test fails before #373. */
test("a stored value of a wrong type tells its type and the action at its field; a checkbox shows neither (#373)", async () => {
    await open({ config: fullWith((d) => {
        Object.assign(d.syslog, { port: "514", host: 5 });
        d.ntp.servers = [5];
        d.network.dhcp = "no";
        d.web.https = "false";
        d.mqtt.backup_brokers[0].port = "1884";
        d.local_io.di[0].debounce_ms = "30";
        d.local_io.di[1].invert = "no";
        Object.assign(d.devices[0], { enabled: "no", unit_id: "1" });
        d.devices[1].params = { Model: 5, "Rated kW": "7" };
    }) });
    await tab("config");
    const NUM = NUM373, BOOL = BOOL373, STR = STR373;
    const want = {
        "syslog.port": NUM("514"), "syslog.host": STR(5), "ntp.servers.0": STR(5),
        "network.dhcp": BOOL("no"), "web.https": BOOL("false"), "mqtt.backup_brokers.0.port": NUM("1884"),
        "local_io.di.0.debounce_ms": NUM("30"), "local_io.di.1.invert": BOOL("no"), "devices.0.enabled": BOOL("no"), "devices.0.unit_id": NUM("1"),
        "devices.1.params.0": STR(5), "devices.1.params.1": NUM("7"),
    };
    assert.deepEqual(await typeNotes(Object.keys(want)), Object.fromEntries(Object.entries(want).map(([p, t]) => [p, ["fwarn", t]])), "every wrong value shows its note at the draw, as a warning");
    const box = async (sel) => [...await boxState(sel), await page.getAttribute(sel, "aria-describedby")];
    assert.deepEqual(await box('[data-p="network.dhcp"]'), [false, true, "tn-network.dhcp"]);
    assert.deepEqual(await box('[data-p="devices.0.enabled"]'), [false, true, "tn-devices.0.enabled"]);
    assert.deepEqual(await box(lio("di", 1, "inv")), [false, true, "tn-local_io.di.1.invert"]);
    // #377: the note describes the checkbox of web.https, not its warning, which does not show
    assert.deepEqual(await box('[data-p="web.https"]'), [false, true, "tn-web.https"]);
    assert.doesNotMatch(await page.textContent("#f-dev [data-dev=\"0\"] .tsum"), /disabled/, "the text \"no\" is not \"disabled\"");
    assert.match(await page.textContent("#f-dev [data-dev=\"0\"] .tsum"), / · enabled \?$/, "#396: the summary shows the wrong type as \"?\"");
    assert.equal(await page.locator("#lw-web\\.https").count(), 0, "no HTTP warning for the text \"false\": the note of the field tells it");
    await noChanges();
    // a check: the error of the field is the note, not "Expected ..."
    await page.fill('[data-p="mqtt.keepalive_s"]', "31");
    await check();
    const err = page.locator(".ferr");
    await err.first().waitFor({ state: "attached" });
    assert.deepEqual([await err.count(), await page.textContent("#msg")], [1, "1 error: Network (Ethernet) · DHCP · Go to the field"], "the validation gives one error");
    assert.equal(await page.textContent('[data-p="network.dhcp"] ~ .ferr'), BOOL("no"), "the error tells the stored type and the action");
    assert.equal(await page.locator(".ferr").filter({ hasText: /^Expected / }).count(), 0);
    // a typed value and a click on the checkbox remove the note, and write the value
    await page.fill('[data-p="syslog.port"]', "514");
    await page.click('[data-p="network.dhcp"]');
    assert.deepEqual(await boxState('[data-p="network.dhcp"]'), [true, false], "a click sets the checkbox on");
    assert.equal(await page.locator("#tn-syslog\\.port, #tn-network\\.dhcp").count(), 0);
    // Local I/O: the stored text typed again is a number, and its note goes
    await page.fill(lio("di", 0, "deb"), "30");
    assert.equal(await page.locator("#tn-local_io\\.di\\.0\\.debounce_ms").count(), 0);
    await tab("json");
    const j = await rawJson();
    assert.deepEqual([j.syslog.port, j.network.dhcp, j.syslog.host, j.web.https, j.local_io.di[0].debounce_ms, j.local_io.di[1].invert], [514, true, 5, "false", 30, "no"],
        "only the changed controls write; the other values stay");
});

/* #373, the tests of the coverage review: the parts of the note of a wrong type that the test above
   does not examine. Each test fails before #373 (no note), except the test of the typed text of a
   device parameter (see its comment). */

test("the glitch filter and the pulse of Local I/O tell a stored text; typed again, it is a number (#373)", async () => {
    await open({ config: fullWith((d) => {
        d.local_io.di[0].debounce_ms = "30";
        d.local_io.fast_counters = [{ di: 3, glitch_ns: "500" }];
        d.local_io.do_pulse_ms = [0, "7", 500];
    }) });
    await tab("config");
    const GL = "local_io.fast_counters.0.glitch_ns", PU = "local_io.do_pulse_ms.1", DEB = "local_io.di.0.debounce_ms";
    assert.deepEqual(await typeNotes([GL, PU, DEB, "local_io.do_pulse_ms.2"]),
        { [GL]: ["fwarn", NUM373("500")], [PU]: ["fwarn", NUM373("7")], [DEB]: ["fwarn", NUM373("30")], "local_io.do_pulse_ms.2": null });
    assert.deepEqual([await page.inputValue(lio("di", 2, "gl")), await page.inputValue(lio("do", 1, "pulse"))], ["500", "7"]);
    assert.equal(await page.getAttribute(lio("di", 2, "gl"), "aria-describedby"), `tn-${GL}`);
    await noChanges();
    // a check: the error of the first wrong value of Local I/O has the text of its note
    await page.fill('[data-p="mqtt.keepalive_s"]', "31");
    await check();
    const err = page.locator(".ferr");
    await err.first().waitFor({ state: "attached" });
    assert.equal(await err.count(), 1, "the validation gives one error");
    const debErr = `${lio("di", 0, "deb")} + .ferr`;
    assert.equal(await page.textContent(debErr), NUM373("30"), "the error tells the stored type and the action");
    // the stored text typed again is a number; the note goes, the other values of the channel and of the list stay
    await page.fill(lio("di", 2, "gl"), "500");
    await page.fill(lio("do", 1, "pulse"), "7");
    assert.deepEqual(await typeNotes([GL, PU]), { [GL]: null, [PU]: null });
    assert.equal(await page.textContent(debErr), NUM373("30"), "the error of the debounce stays");
    await tab("json");
    const l = (await rawJson()).local_io;
    assert.deepEqual([l.fast_counters, l.do_pulse_ms, l.di[0]], [[{ di: 3, glitch_ns: 500 }], [0, 7, 500], { invert: true, debounce_ms: "30" }]);
});

test("the note of a wrong type follows its item when x removes an item of a list or + adds one (#373)", async () => {
    await open({ config: fullWith((d) => {
        d.modbus_tcp.allowed_clients = [5, "10.0.0.1", 7];
        d.mqtt.backup_brokers = [{ host: "b1", port: "1884" }, { host: "b2", port: 1885 }];
    }) });
    await tab("config");
    const C = (i) => `modbus_tcp.allowed_clients.${i}`, P = (i) => `mqtt.backup_brokers.${i}.port`;
    assert.deepEqual(await typeNotes([C(0), C(1), C(2), P(0), P(1)]),
        { [C(0)]: ["fwarn", STR373(5)], [C(1)]: null, [C(2)]: ["fwarn", STR373(7)], [P(0)]: ["fwarn", NUM373("1884")], [P(1)]: null });
    await page.click('[data-ldel="mbc.0"]');
    assert.deepEqual(await mbcRows(), ["10.0.0.1", "7"]);
    assert.deepEqual(await typeNotes([C(0), C(1), C(2)]), { [C(0)]: null, [C(1)]: ["fwarn", STR373(7)], [C(2)]: null }, "the note goes with the item 7");
    await page.click(MBC);
    assert.deepEqual(await typeNotes([C(0), C(1), C(2)]), { [C(0)]: null, [C(1)]: ["fwarn", STR373(7)], [C(2)]: null }, "a new empty row has no note");
    await page.click('[data-ldel="bk.0"]');
    assert.deepEqual(await typeNotes([P(0), P(1)]), { [P(0)]: null, [P(1)]: null }, "the port 1885 of the backup broker that stays has no note");
    await tab("json");
    const j = await rawJson();
    assert.deepEqual([j.modbus_tcp.allowed_clients.slice(0, 2), j.mqtt.backup_brokers], [["10.0.0.1", 7], [{ host: "b2", port: 1885 }]]);
});

/* the note of the glitch filter goes with the fast counter (fails before the code review of #373: the
   note stayed under the "—" until the next draw) */
test("the note of a stored glitch filter goes when its fast counter goes (#373)", async () => {
    await open({ config: fullWith((d) => { d.local_io.fast_counters = [{ di: 3, glitch_ns: "500" }]; }) });
    await tab("config");
    const GL = "local_io.fast_counters.0.glitch_ns";
    assert.deepEqual(await typeNotes([GL]), { [GL]: ["fwarn", NUM373("500")] });
    await page.selectOption(lio("di", 2, "cnt"), "deb");
    assert.deepEqual(await typeNotes([GL]), { [GL]: null }, "no note at the hidden field");
});

test("the default of a parameter tells a stored value of a wrong type, but not while the type of the parameter is not valid (#373)", async () => {
    await open({ config: fullWith((d) => {
        d.device_types[0].params = [{ name: "Model", type: "text", default: 5 }, { name: "Rated kW", type: "float64", default: "7.5" }, { name: "On", type: "bool", default: "yes" }];
        d.devices[1].params = { Model: 5 };
    }) });
    await tab("config");
    const D = (k) => `device_types.0.params.${k}.default`;
    assert.deepEqual(await typeNotes([D(0), D(1), D(2)]), { [D(0)]: null, [D(1)]: ["fwarn", NUM373("7.5")], [D(2)]: ["fwarn", BOOL373("yes")] },
        "no note for the default of the type \"text\": the type of the key is not known");
    // the same for the value of a device (fails before the code review of #373: a false note)
    assert.deepEqual(await typeNotes(["devices.1.params.0"]), { "devices.1.params.0": null }, "no note for a value of the type \"text\"");
    assert.deepEqual(await boxState(pp(0, 2, "default")), [false, true]);
    await noChanges();
    await tab("json");
    assert.deepEqual((await rawJson()).device_types[0].params.map((q) => q.default), [5, "7.5", "yes"], "A1: the defaults stay");
});

test("a tag field of a wrong type tells it, in the row and in the details row, also in a device type (#373)", async () => {
    await open({ config: fullWith((d) => {
        d.devices[0].tags[0].address = "0";
        d.devices[0].tags[0].offset = "0";
        d.devices[0].tags[1].writable = "yes";
        d.device_types[0].tags[0].address = "0";
    }) });
    await tab("config");
    const T = (f, k = 0) => `devices.0.tags.${k}.${f}`, TT = "device_types.0.tags.0.address";
    assert.deepEqual(await typeNotes([T("address"), T("offset"), T("writable", 1), TT, T("address", 1)]), {
        [T("address")]: ["fwarn", NUM373("0")], [T("offset")]: ["fwarn", NUM373("0")], [T("writable", 1)]: ["fwarn", BOOL373("yes")],
        [TT]: ["fwarn", NUM373("0")], [T("address", 1)]: null,
    });
    assert.deepEqual(await boxState(tg("devices.0", 1, "writable")), [false, true]);
    assert.equal(await page.getAttribute(tg("devices.0", 1, "write_min"), "placeholder"), "no limit", "the text \"yes\" is not \"not writable\"");
    await noChanges();
    await page.fill(tg("devices.0", 0, "address"), "0");
    assert.deepEqual(await typeNotes([T("address"), T("offset")]), { [T("address")]: null, [T("offset")]: ["fwarn", NUM373("0")] });
    await tab("json");
    const t = (await rawJson()).devices[0].tags;
    assert.deepEqual([t[0].address, t[0].offset, t[1].writable], [0, "0", "yes"], "only the typed field writes");
});

/* This test passes before #373: it examines that a typed text gets no note of a stored value */
test("a text typed in a number parameter of a device is not a stored value: the check gives its own error (#373)", async () => {
    await open({ config: fullWith((d) => { d.devices[1].params = { "Rated kW": "7" }; }) });
    await tab("config");
    const P = "devices.1.params.1";
    await page.fill(dpar(1, "Rated kW"), "abc");
    assert.deepEqual(await typeNotes([P]), { [P]: null }, "no note of a stored value for a typed text");
    await check();
    await page.locator(`${dpar(1, "Rated kW")} + .ferr`).waitFor();
    assert.equal(await page.textContent(`${dpar(1, "Rated kW")} + .ferr`), "Expected a number");
    await tab("json");
    assert.deepEqual((await rawJson()).devices[1].params, { "Rated kW": "abc" }, "the typed text stays a text");
});

test("a device and the web UI with an enabled of a wrong type show neither on nor off: no Disabled and no warning (#373)", async () => {
    await open({ config: fullWith((d) => { d.devices[0].enabled = 0; d.web.enabled = 0; }) });
    await tab("config");
    assert.deepEqual(await typeNotes(["devices.0.enabled", "web.enabled"]),
        { "devices.0.enabled": ["fwarn", BOOL373(0)], "web.enabled": ["fwarn", BOOL373(0)] });
    const state = async () => [await page.locator('#f-dev > [data-dev="0"].dis').count() === 1, !await page.isVisible("#off-0"),
        /disabled/.test(await page.textContent('#f-dev > [data-dev="0"] .dhd .tsum'))];
    assert.deepEqual(await state(), [false, true, false], "the number 0 is not \"disabled\"");
    assert.equal(await page.locator('[id="lw-web.enabled"]').count(), 0, "the number 0 is not \"web UI off\"");
    await noChanges();
    // a click sets the checkbox on, a second click off: then the device is disabled
    await page.click(dv(0, "enabled"));
    await page.click(dv(0, "enabled"));
    assert.deepEqual(await state(), [true, false, true]);
    assert.deepEqual(await typeNotes(["devices.0.enabled", "web.enabled"]), { "devices.0.enabled": null, "web.enabled": ["fwarn", BOOL373(0)] });
    // #377: the note describes the checkbox of web.enabled; after a click on and a click off, its warning
    assert.equal(await page.getAttribute('[data-p="web.enabled"]', "aria-describedby"), "tn-web.enabled");
    await page.click('[data-p="web.enabled"]');
    await page.click('[data-p="web.enabled"]');
    assert.equal(await page.locator('[id="lw-web.enabled"]').count(), 1);
    assert.equal(await page.getAttribute('[data-p="web.enabled"]', "aria-describedby"), "lw-web.enabled");
});

test("a note of a wrong type and another note of the same key both show (#373)", async () => {
    await open({ config: fullWith((d) => { d.syslog.host = 5; d.syslog.port = "514"; }) });
    await tab("config");
    // a warning of a check
    await page.route((u) => u.pathname === "/api/config" && u.search === "?dry_run=1", (r) => r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ ok: true, saved: false, warnings: [{ path: "syslog.host", message: "syslog.host: a warning" }], warning_count: 1 }),
    }));
    await page.fill('[data-p="mqtt.keepalive_s"]', "31");
    assert.equal(await check(), true);
    await page.locator('[data-p="syslog.host"] ~ .fwarn').nth(1).waitFor();
    // the note of the check first: it describes the control (aria-describedby)
    assert.deepEqual(await notesAt("syslog.host"), [["fwarn", "A warning"], ["fwarn", STR373(5)]]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    // an error of a check that is not the error of the type
    await page.route((u) => u.pathname === "/api/config" && u.search === "?dry_run=1", (r) => r.fulfill({
        status: 400, contentType: "application/json", body: JSON.stringify({ error: "syslog.port: another error", path: "syslog.port" }),
    }));
    assert.equal(await check(), false);
    await page.locator('[data-p="syslog.port"] ~ .ferr').waitFor();
    assert.deepEqual(await notesAt("syslog.port"), [["ferr", "Another error"], ["fwarn", NUM373("514")]]);
    assert.equal(await page.getAttribute('[data-p="syslog.port"]', "aria-invalid"), "true");
    assert.equal(await page.getAttribute('[data-p="syslog.port"]', "aria-describedby"), await page.$eval('[data-p="syslog.port"] ~ .ferr', (e) => e.id),
        "a screen reader reads the error first");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* #373, the findings of the code review: each assertion with "(fails before the review)" failed on the
   branch before the fix; the test as a whole fails before #373 (no note). */
test("the note of a wrong type after a check, for a password and a long text, and for a typed value (#373)", async () => {
    const long = "x".repeat(60);
    await open({ config: fullWith((d) => {
        d.ntp.servers = [5];
        d.syslog.port = long;
    }) });
    // the export masks a stored secret: the JSON tab gives the password a number
    await editJson((j) => { j.network.wifi.password = 12345678; });
    await tab("config");
    const notes = await typeNotes(["syslog.port", "network.wifi.password"]);
    assert.deepEqual(notes["syslog.port"], ["fwarn", NUM373(`${"x".repeat(40)}…`)], "a long text shows its start");
    assert.deepEqual(notes["network.wifi.password"], ["fwarn", "The stored value is a number, not a text. Type the value again."], "a password shows no value");
    // after a check, a valid value keeps the text of the type error until the next check (fails before the review)
    await validateWith((j) => { j.syslog.port = 514; j.network.wifi.password = "secret12"; });
    await page.locator('[data-p="ntp.servers.0"] ~ .ferr').waitFor();
    await page.fill('[data-p="ntp.servers.0"]', "pool.ntp.org");
    assert.deepEqual(await notesAt("ntp.servers.0"), [["ferr", STR373(5)]], "not \"Expected a string\"");
});

test("Local I/O keeps a typed text that is not a number; a parameter typed back gets no note of a stored value (#373)", async () => {
    await open({ config: fullWith((d) => { d.local_io.di[0].debounce_ms = "abc"; d.devices[1].params = { "Rated kW": "x" }; }) });
    await tab("config");
    // the stored text typed again stays a text, not NaN (null in JSON) (fails before the review)
    await page.fill(lio("di", 0, "deb"), "ab");
    await page.fill(lio("di", 0, "deb"), "abc");
    const P = "devices.1.params.1";
    await page.fill(dpar(1, "Rated kW"), "y");
    await page.fill(dpar(1, "Rated kW"), "x");
    assert.deepEqual(await typeNotes([P, "local_io.di.0.debounce_ms"]), { [P]: null, "local_io.di.0.debounce_ms": null }, "a typed value is not a stored value (fails before the review)");
    await tab("json");
    const j = await rawJson();
    assert.deepEqual([j.local_io.di[0].debounce_ms, j.devices[1].params], ["abc", { "Rated kW": "x" }]);
});

/* Issue #328: the cards with fields only (Gateway, Network, Wi-Fi, IPv6, MQTT, Sparkplug,
 * Firmware updates, Web interface, Modbus TCP, RS485) move to Preact components. These tests
 * examine the behaviour of the cards on main (9b754c0): the move must keep it. */
const FIELD_CARDS = ["#f-gw", "#f-net", "#f-wifi", "#f-wifi2", "#f-wifi-ip", "#f-v6", "#f-mqtt", "#f-bk2", "#f-spb",
    "#f-ota", "#f-web", "#f-mbtcp", "#f-mbloc", "#f-rs485"];
const FIELD_DOM = join(ROOT, "idf/test/web/fixtures/field-cards.json");
/** The document of the tests without the optional keys of the cards with fields only. */
function fieldDefaults() {
    const doc = JSON.parse(readFileSync(FULL_CONFIG, "utf8"));
    for (const k of ["gateway", "network", "ota", "web", "modbus_tcp", "rs485"]) delete doc[k];
    for (const k of ["port", "client_id", "username", "password", "keepalive_s", "protocol", "failover_after", "primary_return_s"]) delete doc.mqtt[k];
    for (const k of ["primary_host_id", "diagnostics_s", "naming"]) delete doc.sparkplug[k];
    return doc;
}
/**
 * The DOM of the fields of the containers @p sels, one line for each .fld (and the list #w-nets):
 * the tag, the id, the classes, the other attributes in order of the name, the value or the state
 * that the user sees (=value, :checked, :selected) and the children. The attributes that the
 * browser keeps as properties (value, checked, selected) come from the properties, and a style
 * as the browser reads it. @p whole: all the children of each container, not only its fields.
 */
const fieldDom = (sels, whole = false) => page.evaluate(([ss, all]) => {
    /* #329: a container with display:contents (the mount of a component in a static container) is
       not a part of the layout: its children count as the children of its parent */
    /* #334: adjacent text nodes count as one text, as the HTML parser makes them (JSX can give two) */
    const kids = (n) => [...n.childNodes].flatMap((c) => (c.nodeType === 1 && c.style.display === "contents" ? kids(c) : [c]))
        .reduce((a, c) => { const p = a[a.length - 1]; if (c.nodeType === 3 && p && p.nodeType === 3) a[a.length - 1] = { nodeType: 3, textContent: p.textContent + c.textContent }; else a.push(c); return a; }, []);
    const ser = (n) => {
        if (n.nodeType === 3) return n.textContent.trim() ? JSON.stringify(n.textContent) : "";
        if (n.nodeType !== 1) return "";
        const at = [...n.attributes].filter((a) => !["id", "class", "value", "checked", "selected"].includes(a.name))
            .map((a) => `[${a.name}=${a.name === "style" ? n.style.cssText : a.value}]`).sort().join("");
        let s = n.tagName.toLowerCase() + (n.id ? `#${n.id}` : "") + [...n.classList].sort().map((c) => `.${c}`).join("") + at;
        if (n.tagName === "INPUT") s += n.type === "checkbox" ? (n.checked ? ":checked" : ":unchecked") : `=${JSON.stringify(n.value)}`;
        if (n.tagName === "SELECT" || n.tagName === "OPTION") s += `=${JSON.stringify(n.value)}`;
        if (n.tagName === "OPTION" && n.selected) s += ":selected";
        const c = kids(n).map(ser).filter(Boolean);
        return c.length ? `${s}(${c.join(" ")})` : s;
    };
    if (all) return Object.fromEntries(ss.map((sel) => [sel, kids(document.querySelector(sel)).map(ser).filter(Boolean)]));
    return Object.fromEntries(ss.map((sel) => [sel, [...document.querySelectorAll(`${sel} .fld`)]
        .filter((f) => !f.parentElement.closest(".fld") && !f.querySelector('[data-p="ota.ca_file"]')).map(ser)]));
}, [sels, whole]);

/** Compare @p got with the part @p name of the fixture @p file, for the selectors @p sels. With
 *  GW_WEBUI_WRITE_FIELD_DOM=1 it first writes that part (the tests of one fixture run at the same
 *  time: each one reads the file again before it writes). */
async function sameDom(file, name, got, sels) {
    if (process.env.GW_WEBUI_WRITE_FIELD_DOM) {
        const all = JSON.parse(readFileSync(file, "utf8"));
        (await import("node:fs")).writeFileSync(file, `${JSON.stringify({ ...all, [name]: got }, null, 1)}\n`);
    }
    const want = JSON.parse(readFileSync(file, "utf8"))[name];
    for (const sel of sels) assert.deepEqual(got[sel], want[sel], sel);
}
/* GW_WEBUI_WRITE_FIELD_DOM=1 writes the part of @p name of the fixture (the two tests below run at
 * the same time: each one reads the file again before it writes) */
for (const [name, doc] of [["full", () => undefined], ["defaults", () => JSON.stringify(fieldDefaults())]]) {
    test(`the cards with fields only keep the DOM of main: labels, controls, values, hints (${name}, #328)`, async () => {
        await open({ config: doc() });
        await tab("config");
        const got = await fieldDom(FIELD_CARDS);
        got["#w-nets"] = await page.evaluate(() => { const n = document.getElementById("w-nets"); return [n.className, n.getAttribute("role"), n.getAttribute("aria-label"), n.childElementCount]; });
        await noChanges();
        await sameDom(FIELD_DOM, name, got, [...FIELD_CARDS, "#w-nets"]);
    });
}

/** The summaries of the closed cards: the full configuration, after the changes of the test below, without the optional keys. */
const SUMS_FULL = {
    gw: "Line 3 gateway · Hall B, panel 4", net: "Static · 192.168.1.50", wifi: "Backup · plant", v6: "On · SLAAC · 2001:db8::50",
    mqtt: "192.168.1.10:8883 · TLS · MQTT 5 · 1 backup broker", spb: "Group Plant1 · Edge Node GW01 · naming sparkplug",
    ota: "Update from MQTT: on · CA ca.pem", web: "HTTPS · port 443 · user admin", mbtcp: "port 502 · 1 allowed client · local unit 100",
    rs485: "19200 baud · 8E1",
};
const SUMS_CHANGED = {
    ...SUMS_FULL, gw: "GW-X · Hall B, panel 4", net: "DHCP · gw01", wifi: "Primary · plant", v6: "On · 2001:db8::50",
    spb: "Group Plant1 · Edge Node GW01 · naming umh", ota: "Update from MQTT: off · CA ca.pem", web: "HTTPS · port 8443 · user admin",
    rs485: "19200 baud · 8O1",
};
const SUMS_DEFAULTS = {
    gw: "No name", net: "DHCP", wifi: "Off", v6: "Off", mqtt: "192.168.1.10:8883 · TLS · 1 backup broker",
    spb: "Group Plant1 · Edge Node GW01 · naming sparkplug", ota: "Update from MQTT: off", web: "HTTPS · port 443 · user admin",
    mbtcp: "Off", rs485: "9600 baud · 8N1",
};
/** The summaries of the closed cards with fields only, by data-cc. */
async function fieldSums() {
    const cc = ["gw", "net", "wifi", "v6", "mqtt", "spb", "ota", "web", "mbtcp", "rs485"];
    for (const c of cc) await page.click(`.card.cc[data-cc="${c}"] > h2.ch > button.coll`);
    const s = await page.$$eval(".card.cc", (cs) => Object.fromEntries(cs.map((c) => [c.dataset.cc, c.querySelector(":scope>h2.ch>.tsum").textContent])));
    for (const c of cc) await page.click(`.card.cc[data-cc="${c}"] > h2.ch > button.coll`);
    return Object.fromEntries(cc.map((c) => [c, s[c]]));
}

test("the cards with fields only write their keys; the summaries of the closed cards follow (#222, #328)", async () => {
    await open();
    await tab("config");
    assert.deepEqual(await fieldSums(), SUMS_FULL);
    await page.fill('[data-p="gateway.name"]', "GW-X");
    await page.check('[data-p="network.dhcp"]');
    await page.fill('[data-p="network.ip"]', " 192.168.001.051 ");
    await page.selectOption('[data-p="network.wifi.role"]', "primary");
    await page.uncheck('[data-p="network.ipv6.slaac"]');
    await page.fill('[data-p="mqtt.keepalive_s"]', "45");
    await page.fill('[data-p="mqtt.primary_return_s"]', "");
    await page.selectOption('[data-p="sparkplug.naming"]', "umh");
    await page.uncheck('[data-p="ota.mqtt"]');
    await page.fill('[data-p="web.https_port"]', "8443");
    await page.uncheck('[data-p="modbus_tcp.local_writes"]');
    await page.selectOption('[data-p="rs485.parity"]', "odd");
    assert.equal(await page.inputValue('[data-p="network.ip"]'), "192.168.1.51", "the IPv4 normalization (#226)");
    assert.deepEqual(await fieldSums(), SUMS_CHANGED);
    await waitText("#b-chg", /^12 changes, not saved$/);
    await tab("json");
    const j = await rawJson();
    const want = exported();
    Object.assign(want.gateway, { name: "GW-X" });
    Object.assign(want.network, { dhcp: true, ip: "192.168.1.51" });
    want.network.wifi.role = "primary";
    want.network.ipv6.slaac = false;
    want.mqtt.keepalive_s = 45;
    delete want.mqtt.primary_return_s;
    want.sparkplug.naming = "umh";
    want.ota.mqtt = false;
    want.web.https_port = 8443;
    want.modbus_tcp.local_writes = false;
    want.rs485.parity = "odd";
    for (const k of ["gateway", "network", "mqtt", "sparkplug", "ota", "web", "modbus_tcp", "rs485"]) assert.deepEqual(j[k], want[k], k);
    await tab("config");
    await save();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    assert.deepEqual([saved().network.ip, saved().rs485.parity, "primary_return_s" in saved().mqtt], ["192.168.1.51", "odd", false]);
});

test("without their optional keys the cards with fields only add no key, also after a typed and cleared value (#310, #328)", async () => {
    await open({ config: JSON.stringify(fieldDefaults()) });
    await tab("json");
    const before = await rawJson();
    await tab("config");
    assert.deepEqual(await fieldSums(), SUMS_DEFAULTS);
    for (const [p, v] of [["gateway.name", "x"], ["mqtt.port", "1"], ["network.wifi.ssid", "a"], ["web.https_port", "1"]]) {
        await page.fill(`[data-p="${p}"]`, v);
        await page.fill(`[data-p="${p}"]`, "");
    }
    await page.check('[data-p="ota.mqtt"]');
    await page.uncheck('[data-p="ota.mqtt"]');
    await page.selectOption('[data-p="sparkplug.naming"]', "umh");
    await page.selectOption('[data-p="sparkplug.naming"]', "sparkplug");
    await noChanges();
    await tab("json");
    assert.deepEqual(await rawJson(), before, "no new key and no empty object");
});

test("an error of a card with fields only shows at its field; a refused option shows as (invalid value) (#167, #191, #328)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="web.https_port"]', "70000");
    await check();
    const e = page.locator('[data-p="web.https_port"] + .ferr');
    await e.waitFor();
    assert.match(await e.textContent(), /^Value 70000 out of range/);
    assert.equal(await page.getAttribute('[data-p="web.https_port"]', "aria-invalid"), "true");
    assert.equal(await page.getAttribute('[data-p="web.https_port"]', "aria-describedby"), await e.getAttribute("id"));
    assert.match(await page.textContent("#msg"), /^1 error: Web interface · HTTPS port · /);
    assert.equal(await page.textContent('.card.cc[data-cc="web"] > h2.ch > .ebadge'), "1 error");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "web.https_port");
    await page.fill('[data-p="web.https_port"]', "8443");
    assert.equal(await check(), true);
    assert.equal(await page.locator('.card.cc[data-cc="web"] .ferr').count(), 0);
    assert.equal(await page.getAttribute('[data-p="web.https_port"]', "aria-invalid"), null);

    await validateWith((j) => { j.rs485.parity = "mark"; });
    await page.locator('[data-p="rs485.parity"] + .ferr').waitFor();
    assert.equal(await page.$eval('[data-p="rs485.parity"]', (s) => s.selectedOptions[0].textContent), "(invalid value)");
    assert.equal(await page.textContent('.card.cc[data-cc="rs485"] > h2.ch > .ebadge'), "1 error");
});

/** The answers of GET /api/wifi/scan for the test of the Wi-Fi scan: 202 for ?new=1 and @p busy polls, then @p last. */
async function wifiRoute(last, busy = 1) {
    const seen = [];
    await page.route("**/api/wifi/scan*", (r) => {
        seen.push(new URL(r.request().url()).search);
        const run = seen.length <= busy + 1;
        return r.fulfill({ status: run ? 202 : last.status, contentType: "application/json",
            body: JSON.stringify(run ? { state: "running" } : last.body) });
    });
    return seen;
}
const NETS = [
    { ssid: "Plant-IoT", rssi: -48, security: "WPA2", supported: true },
    { ssid: "plant", rssi: -70, security: "WPA2/WPA3", supported: true },
    { ssid: "Plant-Corp", rssi: -80, security: "WPA2-Enterprise", supported: false },
];
/** The rows of the list of the Wi-Fi networks: [SSID, signal, security, the last column, class, aria-pressed, aria-disabled]. */
const wifiRows = () => page.$$eval("#w-nets button.net", (bs) => bs.map((b) => [
    b.querySelector(".ss").textContent, b.querySelector(".sg").textContent, b.querySelector(".sec").textContent,
    b.querySelector(".use").textContent, b.className, b.getAttribute("aria-pressed"), b.getAttribute("aria-disabled"),
    b.querySelectorAll(".bars i.f").length]));

test("Find networks shows the Wi-Fi networks; a click puts the SSID into the field (#208, #328)", async () => {
    await open(undefined, (p) => p.clock.install());
    await tab("config");
    const seen = await wifiRoute({ status: 200, body: { state: "done", simulated: true, networks: NETS } });
    const b = page.locator("#w-find");
    assert.equal(await b.getAttribute("aria-expanded"), "false");
    await b.click();
    await waitText("#w-find", /^Finding networks…$/);
    assert.equal(await b.isDisabled(), true);
    assert.equal(await b.getAttribute("aria-expanded"), "true");
    assert.match(await page.textContent("#w-nets"), /^The gateway looks for Wi-Fi networks\. This takes approximately 3 s\.$/);
    await page.clock.runFor(3000);
    await page.locator("#w-nets button.net").first().waitFor();
    assert.deepEqual(seen, ["?new=1", "", ""]);
    assert.equal(await b.textContent(), "Find networks");
    assert.equal(await b.isDisabled(), false);
    assert.equal(await page.textContent("#w-nets .nhd"),
        "3 networks near the gateway" + "Strongest first. 2.4 GHz only. Simulated list: QEMU has no radio." + "Click a network to put its SSID into the field.");
    assert.deepEqual(await page.$$eval("#w-nets .nth span", (s) => s.map((x) => x.textContent)), ["SSID", "Signal", "Security", ""]);
    assert.deepEqual(await wifiRows(), [
        ["Plant-IoT", "-48 dBm", "WPA2", "", "net ncol", "false", null, 4],
        ["plant", "-70 dBm", "WPA2/WPA3", "In the field", "net ncol on", "true", null, 2],
        ["Plant-Corp", "-80 dBm", "WPA2-Enterprise", "Not supported", "net ncol no", null, "true", 1],
    ]);
    // a network that the gateway does not support: no change
    await page.click("#w-nets button.net.no", { force: true });
    assert.equal(await page.inputValue('[data-p="network.wifi.ssid"]'), "plant");
    await page.click("#w-nets button.net >> nth=0");
    assert.equal(await page.inputValue('[data-p="network.wifi.ssid"]'), "Plant-IoT");
    assert.deepEqual((await wifiRows()).map((r) => [r[3], r[5]]), [["In the field", "true"], ["", "false"], ["Not supported", null]]);
    await page.clock.runFor(300);
    await waitText("#b-chg", /^1 change, not saved$/);
    assert.equal((await fieldSums()).wifi, "Backup · Plant-IoT", "the summary of the card follows the pick");
    // a typed SSID marks its network; the list stays after a new draw of the form
    await page.fill('[data-p="network.wifi.ssid"]', "plant");
    assert.deepEqual((await wifiRows()).map((r) => r[3]), ["", "In the field", "Not supported"]);
    // a network that the gateway does not support keeps the mark of the SSID in the field
    await page.fill('[data-p="network.wifi.ssid"]', "Plant-Corp");
    assert.deepEqual((await wifiRows())[2], ["Plant-Corp", "-80 dBm", "WPA2-Enterprise", "Not supported", "net ncol no on", null, "true", 1]);
    await page.fill('[data-p="network.wifi.ssid"]', "plant");
    await tab("json");
    await tab("config");
    assert.equal(await b.getAttribute("aria-expanded"), "true");
    assert.equal((await wifiRows()).length, 3);
    await tab("json");
    assert.equal((await rawJson()).network.wifi.ssid, "plant");
});

test("Find networks gives the error of the scan; a phone gets Tap; an SSID with < stays text (#208, #328)", async () => {
    await open();
    await tab("config");
    await wifiRoute({ status: 409, body: { error: "the Wi-Fi interface is off" } }, 0);
    await page.click("#w-find");
    await waitText("#w-nets", /^No list of the networks \(409\): the Wi-Fi interface is off$/);
    assert.equal(await page.getAttribute("#w-nets .bad", "class"), "bad");
    assert.equal(await page.textContent("#w-find"), "Find networks");
    await page.unroute("**/api/wifi/scan*");
    await wifiRoute({ status: 200, body: { state: "done", networks: [{ ssid: "<b>x</b>", rssi: -60, security: "open", supported: true }] } }, 0);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.click("#w-find");
    await page.locator("#w-nets button.net").waitFor();
    assert.equal(await page.textContent("#w-nets .nhd"), "1 network near the gateway" + "Strongest first. 2.4 GHz only." + "Tap a network to put its SSID into the field.");
    assert.equal(await page.textContent("#w-nets .ss"), "<b>x</b>");
    assert.equal(await page.locator("#w-nets .ss b").count(), 0);
});

test("the warnings of web.enabled and web.https show at their fields while they are off, as the descriptions of their checkboxes (#193, #221, #328, #377)", async () => {
    await open();
    await tab("config");
    // #377: the aria-describedby of the two checkboxes, when each of its ids has an element (else undefined);
    // #405: it can have two ids (a note, then the warning)
    const desc = () => page.evaluate(() => ["web.enabled", "web.https"].map((p) => {
        const d = document.getElementById(`i-${p}`).getAttribute("aria-describedby");
        return d && (d.split(" ").every((id) => document.getElementById(id)) ? d : undefined);
    }));
    assert.equal(await page.locator("#f-web .lwarn").count(), 0);
    assert.deepEqual(await desc(), [null, null], "on: no description");
    await page.uncheck('[data-p="web.enabled"]');
    const w = page.locator('[id="lw-web.enabled"]');
    assert.equal(await w.textContent(), "After the restart, the web UI stops. To turn it on again, push the BOOT button for 2 to 10 s (1 beep). How to turn it on again");
    assert.deepEqual(await w.locator("a").evaluate((a) => [a.getAttribute("href"), a.target, a.rel]),
        ["https://mijail.ar/mqtt-rs485-gateway/how-to/recover-the-gateway/#the-web-interface-is-off", "_blank", "noopener"]);
    assert.equal(await w.evaluate((e) => [e.className, e.parentElement.contains(document.getElementById("i-web.enabled"))].join()), "lwarn,true");
    assert.deepEqual(await desc(), ["lw-web.enabled", null], "Enabled off: its warning describes it");
    await page.uncheck('[data-p="web.https"]');
    assert.equal(await page.textContent('[id="lw-web.https"]'), "Plain HTTP: the password and the configuration go over the network as clear text.");
    assert.deepEqual(await desc(), ["lw-web.enabled", "lw-web.https"], "HTTPS off: its warning describes it");
    await page.check('[data-p="web.enabled"]');
    assert.equal(await page.locator('[id="lw-web.enabled"]').count(), 0);
    assert.deepEqual(await desc(), [null, "lw-web.https"], "Enabled on again: no description");
    // a new draw of the form keeps the warning of a key that is off
    await tab("json");
    await tab("config");
    assert.deepEqual(await page.$$eval("#f-web .lwarn", (ws) => ws.map((w) => w.id)), ["lw-web.https"]);
    assert.deepEqual(await desc(), [null, "lw-web.https"], "after a new draw");
    // #377: a change in the JSON tab changes the descriptions
    await editJson((j) => { j.web.enabled = false; j.web.https = true; });
    assert.deepEqual(await desc(), ["lw-web.enabled", null], "after an edit in the JSON tab");
});

test("a stored web.enabled and web.https of false describe their checkboxes at the load; an error of a check describes the checkbox while it shows (#377)", async () => {
    await open({ config: fullWith((d) => { d.web.enabled = false; d.web.https = false; }) });
    await tab("config");
    const by = (p) => page.getAttribute(`[data-p="${p}"]`, "aria-describedby");
    assert.deepEqual([await by("web.enabled"), await by("web.https")], ["lw-web.enabled", "lw-web.https"], "no click: the stored values");
    assert.equal(await page.locator('#f-web .lwarn').count(), 2);
    // an error of a check at web.https: it describes the checkbox, and the element exists
    await page.route((u) => u.pathname === "/api/config" && u.search === "?dry_run=1", (r) => r.fulfill({
        status: 400, contentType: "application/json", body: JSON.stringify({ error: "web.https: an error", path: "web.https" }),
    }));
    await page.fill('[data-p="mqtt.keepalive_s"]', "31");
    assert.equal(await check(), false);
    const e = page.locator('[data-p="web.https"] ~ .ferr');
    await e.waitFor();
    // #405: the error first, then the warning (its element: "the warning stays" below)
    const eid = await e.getAttribute("id");
    assert.equal(await by("web.https"), `${eid} lw-web.https`, "the error first, then the warning");
    assert.equal(await page.locator(`[id="${eid}"]`).count(), 1);
    assert.equal(await page.getAttribute('[data-p="web.https"]', "aria-invalid"), "true");
    assert.equal(await page.locator('[id="lw-web.https"]').count(), 1, "the warning stays");
    assert.equal(await by("web.enabled"), "lw-web.enabled");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a note and the hint of a field both describe its control, the note first; the notes and the hint stay as they are (#405)", async () => {
    await open({ config: fullWith((d) => { d.ota.mqtt = "yes"; d.mqtt.keepalive_s = "30"; }) });
    await tab("config");
    const o = '[data-p="ota.mqtt"]', k = '[data-p="mqtt.keepalive_s"]';
    // a stored value of a wrong type: its note, then the hint of the field
    assert.equal(await page.getAttribute(o, "aria-describedby"), "tn-ota.mqtt h-otamqtt");
    assert.deepEqual(await notesAt("ota.mqtt"), [["fwarn", BOOL373("yes")]], "the note shows as before");
    assert.equal(await page.getAttribute("#h-otamqtt", "class"), "hint", "the hint shows as before");
    // a field without a hint: only its note (no space, no empty id)
    assert.equal(await page.getAttribute(k, "aria-describedby"), "tn-mqtt.keepalive_s");
    // a value of the right type: only the hint
    await page.check(o);
    assert.equal(await page.getAttribute(o, "aria-describedby"), "h-otamqtt");
});

test("two notes and the hint of a field: the first note, then the hint; without the error, the note of the type, then the hint (#405)", async () => {
    await open({ config: fullWith((d) => { d.ota.mqtt = "yes"; }) });
    await tab("config");
    const o = '[data-p="ota.mqtt"]';
    const dry = (status, body) => page.route((u) => u.pathname === "/api/config" && u.search === "?dry_run=1",
        (r) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) }));
    await dry(400, { error: "ota.mqtt: an error", path: "ota.mqtt" });
    await page.fill('[data-p="mqtt.keepalive_s"]', "31");
    assert.equal(await check(), false);
    await page.locator(`${o} ~ .ferr`).waitFor();
    assert.deepEqual(await notesAt("ota.mqtt"), [["ferr", "An error"], ["fwarn", BOOL373("yes")]]);
    // only the first note (the error), then the hint: not the note of the type
    assert.equal(await page.getAttribute(o, "aria-describedby"), `${await page.$eval(`${o} ~ .ferr`, (e) => e.id)} h-otamqtt`);
    assert.equal(await page.getAttribute(o, "aria-invalid"), "true");
    await page.unrouteAll({ behavior: "ignoreErrors" });
    // a check without the error (the mock refuses the text "yes"): no aria-invalid
    await dry(200, { ok: true, saved: false });
    assert.equal(await check(), true);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    assert.deepEqual(await notesAt("ota.mqtt"), [["fwarn", BOOL373("yes")]]);
    assert.equal(await page.getAttribute(o, "aria-describedby"), "tn-ota.mqtt h-otamqtt");
    assert.equal(await page.getAttribute(o, "aria-invalid"), null);
    // a new draw of the form: the same order
    await tab("json");
    await tab("config");
    assert.equal(await page.getAttribute(o, "aria-describedby"), "tn-ota.mqtt h-otamqtt", "after a new draw");
});

/** #409: the warning of Enabled off, without the text of its link (the text of the live region) */
const WEBOFF409 = "After the restart, the web UI stops. To turn it on again, push the BOOT button for 2 to 10 s (1 beep).";
test("a change of Enabled or HTTPS by the user puts its warning in a live region; a load and an edit in the JSON tab do not (#409)", async () => {
    await open({ config: fullWith((d) => { d.web.https = false; }) });
    await tab("config");
    const said = () => page.textContent("#web-said");
    assert.equal(await page.getAttribute("#web-said", "role"), "status");
    assert.equal(await page.getAttribute("#web-said", "class"), "vh", "visually hidden: no line in the card");
    assert.equal(await said(), "", "the load: an empty region, also with the warning of HTTPS");
    const http = await page.textContent('[id="lw-web.https"]');
    // the keyboard: Space clears Enabled
    await page.focus('[data-p="web.enabled"]');
    await page.keyboard.press("Space");
    assert.equal(await said(), WEBOFF409,
        "Enabled off: its warning, without the text of the link");
    assert.equal(await page.getAttribute('[data-p="web.enabled"]', "aria-describedby"), "lw-web.enabled", "the description of #377 stays");
    await page.check('[data-p="web.https"]');
    assert.equal(await said(), "", "HTTPS on: the region is empty");
    await page.uncheck('[data-p="web.https"]');
    assert.equal(await said(), http, "HTTPS off: its warning");
    // another field and a check do not change the region: only a checkbox of the card, and no draw
    await page.fill('[data-p="web.port"]', "8080");
    assert.equal(await said(), http, "a typed port");
    await check();
    assert.equal(await said(), http, "after a check");
    // a tab switch draws the form again: an empty region, the warnings at their fields
    await tab("status");
    await tab("config");
    assert.equal(await said(), "", "after Status and back");
    assert.equal(await page.locator("#f-web .lwarn").count(), 2, "the warnings stay");
    // Discard draws the form again: an empty region, the stored HTTPS off shows its warning
    await page.check('[data-p="web.https"]');
    await page.uncheck('[data-p="web.https"]');
    assert.equal(await said(), http);
    await discard();
    assert.equal(await said(), "", "after Discard");
    assert.equal(await page.locator("#f-web .lwarn").count(), 1);
    // an edit in the JSON tab draws the form again: an empty region, the warnings at their fields
    await editJson((j) => { j.web.enabled = false; j.web.https = false; });
    assert.equal(await said(), "", "after an edit in the JSON tab");
    assert.equal(await page.locator("#f-web .lwarn").count(), 2);
});

test("a stored web.enabled of a wrong type: a click on gives an empty region, a click off its warning (#409)", async () => {
    await open({ config: fullWith((d) => { d.web.enabled = 0; }) });
    await tab("config");
    const said = () => page.textContent("#web-said");
    assert.equal(await page.evaluate(() => document.querySelector('[data-p="web.enabled"]').indeterminate), true);
    assert.equal(await said(), "", "the load: no warning, an empty region");
    // the mouse: the first click sets the checkbox, the second clears it
    await page.click('[data-p="web.enabled"]');
    assert.equal(await page.isChecked('[data-p="web.enabled"]'), true);
    assert.equal(await said(), "", "on: the region is empty");
    await page.click('[data-p="web.enabled"]');
    assert.equal(await said(), WEBOFF409,
        "off: its warning");
    assert.equal(await page.locator('[id="lw-web.enabled"]').count(), 1);
});

/** #396: the badge of the header of the card @p cc: [text, classes] */
const badge396 = (cc) => page.$eval(BADGE(cc), (b) => [b.textContent, b.className]);
test("a summary shows a boolean of a wrong type as \"?\" with the data of the value on, and a closed card counts the notes of a wrong type (#396, #422)", async () => {
    await open({ config: fullWith((d) => {
        d.network.dhcp = "no"; d.network.wifi.enabled = "yes"; d.network.wifi.role = "primary"; d.network.ipv6.enabled = 1; d.web.enabled = 0; d.web.https = "false";
        d.mqtt.tls.enabled = "no"; delete d.mqtt.port; d.ota.mqtt = "on"; d.modbus_tcp.enabled = "x";
    }) });
    await tab("config");
    const sums = await fieldSums();
    // #422: the "?" first, then the data of the summary for the value on; a nested boolean keeps its own "?"
    assert.equal(sums.net, "DHCP ? · gw01");
    assert.equal(sums.wifi, "Wi-Fi ? · Primary · plant");
    assert.equal(sums.v6, "IPv6 ? · SLAAC · 2001:db8::50");
    assert.equal(sums.web, "Enabled ? · HTTPS ? · user admin", "an unknown Enabled and an unknown HTTPS");
    assert.equal(sums.mqtt, "192.168.1.10:1883 · TLS ? · MQTT 5 · 1 backup broker", "only a stored true is TLS on: port 1883, as the row of the primary broker");
    assert.equal(sums.ota, "Update from MQTT: ? · CA ca.pem");
    assert.equal(sums.mbtcp, "Enabled ? · port 502 · 1 allowed client · local unit 100");
    // the header counts the notes of a wrong type: a warning, not an error
    assert.deepEqual(await badge396("net"), ["1 warning", "ebadge w"]);
    assert.deepEqual(await badge396("web"), ["2 warnings", "ebadge w"]);
    // a value of the right type: the summary and the count follow
    await page.check('[data-p="network.dhcp"]');
    await page.waitForFunction((s) => document.querySelector(s).classList.contains("hidden"), BADGE("net"));
    assert.deepEqual([await page.textContent(SUM("net")), await badge396("net")], ["DHCP · gw01", ["", "ebadge hidden"]]);
    // TLS of a wrong type is not TLS: the port of the primary broker and the CA of the image download
    assert.equal(await page.textContent("#bk-p"), "1883");
    assert.equal(await page.textContent('[data-p="ota.ca_file"] option[value=""]'), "(empty: the public root CAs)");
    await tab("json");
    const j = await rawJson();
    assert.deepEqual([j.network.wifi.enabled, j.web.https, j.mqtt.tls.enabled], ["yes", "false", "no"], "the form changes no stored value (#310)");
});

test("an unknown Enabled of Web interface keeps the data of its summary; off stays \"Off\" (#422)", async () => {
    // values that are not the defaults: the data comes from the stored keys
    await open({ config: fullWith((d) => { d.web.enabled = "no"; d.web.https_port = 8443; d.web.username = "ops"; }) });
    await tab("config");
    assert.equal((await fieldSums()).web, "Enabled ? · HTTPS · port 8443 · user ops");
    await editJson((j) => {
        assert.equal(j.web.enabled, "no", "the form changes no stored value (#310)");
        j.web.enabled = false;
    });
    assert.equal((await fieldSums()).web, "Off");
});

test("an unknown boolean of a card keeps the defaults and the empty data of its summary, and the summary follows a fix (#422)", async () => {
    await open({ config: fullWith((d) => {
        d.network.dhcp = "no"; delete d.network.hostname; d.network.wifi.enabled = "yes"; delete d.network.wifi.role;
        d.network.ipv6.enabled = 1; d.network.ipv6.slaac = "on";
        d.modbus_tcp.enabled = "x"; delete d.modbus_tcp.allowed_clients; d.modbus_tcp.local_unit_id = 0; d.modbus_tcp.port = 1502;
    }) });
    await tab("config");
    let sums = await fieldSums();
    assert.equal(sums.net, "DHCP ?", "no hostname: only the \"?\", without an empty item");
    assert.equal(sums.wifi, "Wi-Fi ? · Backup · plant", "the default role");
    assert.equal(sums.v6, "IPv6 ? · SLAAC ? · 2001:db8::50", "a nested boolean of a wrong type keeps its own \"?\"");
    assert.equal(sums.mbtcp, "Enabled ? · port 1502 · any client", "no allowed clients and local unit 0");
    // a value of the right type: the summary of the value on, then of the value off
    await page.check('[data-p="network.dhcp"]');
    await page.check('[data-p="modbus_tcp.enabled"]');
    sums = await fieldSums();
    assert.deepEqual([sums.net, sums.mbtcp], ["DHCP", "port 1502 · any client"]);
    await page.uncheck('[data-p="network.dhcp"]');
    await page.uncheck('[data-p="modbus_tcp.enabled"]');
    sums = await fieldSums();
    assert.deepEqual([sums.net, sums.mbtcp], ["Static · 192.168.1.50", "Off"]);
});

test("a device prefix that is not a text shows the note of a wrong type, and the header of the card counts it (#396)", async () => {
    await open({ config: fullWith((d) => { d.sparkplug.device_prefix = 5; }) });
    await tab("config");
    const NOTE = "The stored value is the number 5, not a text. Add a level with + level and type it.";
    assert.equal(await page.textContent('[id="tn-sparkplug.device_prefix"]'), NOTE);
    assert.equal(await page.getAttribute("[data-add-lvl]", "aria-describedby"), "tn-sparkplug.device_prefix", "the note describes + level");
    assert.equal(await page.locator("[data-lvl]").count(), 0, "no levels");
    assert.equal(await page.locator('#f-pfx[role="group"] [id="tn-sparkplug.device_prefix"]').count(), 1, "the note is in the group of the levels");
    assert.deepEqual(await badge396("spb"), ["1 warning", "ebadge w"]);
    // a check: one error at the group, with the text of the note; the note hides, and the header counts one error
    await page.fill('[data-p="mqtt.keepalive_s"]', "31");
    assert.equal(await check(), false);
    await page.locator("#f-pfx + .ferr").waitFor();
    assert.equal(await page.textContent("#f-pfx + .ferr"), NOTE);
    assert.equal(await page.isVisible('[id="tn-sparkplug.device_prefix"]'), false, "the note hides while the error shows");
    assert.deepEqual(await badge396("spb"), ["1 error", "ebadge"]);
    await tab("json");
    assert.equal((await rawJson()).sparkplug.device_prefix, 5, "the form changes no stored value (#310)");
    await tab("config");
    // a new level replaces the value: the note goes
    await page.click("[data-add-lvl]");
    await page.fill('[data-lvl="0"]', "acme");
    await page.locator('[id="tn-sparkplug.device_prefix"]').waitFor({ state: "detached" });
    await tab("json");
    assert.equal((await rawJson()).sparkplug.device_prefix, "acme");
});

/* #396: the badge counts the errors and the notes of a wrong type of a card together, and only the
   notes that show: a note in a tag row of a closed card counts, a note in a detail field of a tag
   that does not apply (.fld.hidden) does not. A draw from the JSON tab updates the counts. */
test("the header of a card counts its errors and its notes of a wrong type together, only the notes that show (#396)", async () => {
    await open({ config: fullWith((d) => {
        d.network.dhcp = "no"; d.network.hostname = 5; d.network.ipv6.slaac = "yes"; d.ota.mqtt = {};
        /* Voltage is a float32 tag: Length and Bit offset do not apply, and an empty text or list shows no value */
        Object.assign(d.devices[0].tags[0], { units: 5, length: [], bit_offset: " " });
    }) });
    await tab("config");
    const sums = await fieldSums();
    assert.equal(sums.v6, "On · SLAAC ? · 2001:db8::50", "SLAAC of a wrong type in an enabled IPv6");
    assert.equal(sums.ota, "Update from MQTT: ? · CA ca.pem", "an object is not on");
    assert.deepEqual(await badge396("net"), ["2 warnings", "ebadge w"]);
    // the notes of the detail fields that do not apply are in the page, but not counted
    assert.equal(await page.locator('.fld.hidden [id="tn-devices.0.tags.0.length"], .fld.hidden [id="tn-devices.0.tags.0.bit_offset"]').count(), 2);
    await page.click(COLL("dev"));
    await page.locator("#f-dev").waitFor({ state: "hidden" });
    assert.deepEqual(await badge396("dev"), ["1 warning", "ebadge w"], "a closed card: only the note of Units of the tag row");
    // a draw from the JSON tab: a new note counts, a corrected value removes its count
    assert.deepEqual(await badge396("web"), ["", "ebadge hidden"]);
    await editJson((j) => { j.web.https = "no"; j.devices[0].tags[0].units = "V"; });
    assert.deepEqual(await badge396("web"), ["1 warning", "ebadge w"]);
    assert.equal(await page.textContent(SUM("web")), "HTTPS ? · user admin");
    assert.deepEqual(await badge396("dev"), ["", "ebadge hidden"]);
    // a check: an error and a warning in one card, in the color of the errors
    await check();
    await page.locator(".ferr").first().waitFor({ state: "attached" });
    assert.equal(await page.textContent("#msg"), "1 error: Network (Ethernet) · Hostname · Go to the field");
    assert.deepEqual(await badge396("net"), ["1 error · 1 warning", "ebadge"]);
});

test("the hint of Update from MQTT follows the group and the Edge Node of Sparkplug, also from the JSON tab (#223, #328)", async () => {
    await open();
    await tab("config");
    const h = "#h-otamqtt";
    assert.equal(await page.getAttribute('[data-p="ota.mqtt"]', "aria-describedby"), "h-otamqtt");
    assert.equal(await page.textContent(h), "Off by default. Turn it on only when the broker lets only your Sparkplug host publish to spBv1.0/Plant1/NCMD/GW01.");
    await page.fill('[data-p="sparkplug.group_id"]', "Hall<2>");
    await page.fill('[data-p="sparkplug.edge_node_id"]', "");
    assert.equal(await page.textContent(h), "Off by default. Turn it on only when the broker lets only your Sparkplug host publish to spBv1.0/Hall<2>/NCMD/.");
    await editJson((j) => { j.sparkplug.group_id = "G3"; j.sparkplug.edge_node_id = "E3"; });
    assert.equal(await page.textContent(h), "Off by default. Turn it on only when the broker lets only your Sparkplug host publish to spBv1.0/G3/NCMD/E3.");
});

test("the second field of a new web password goes and is empty again when the password field has the mask (#194, #328)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="web.password"]', "new-password-1");
    await page.fill("#i-pw2", "new-password-1");
    await page.fill('[data-p="web.password"]', "********");
    assert.equal(await page.isVisible("#pw2-f"), false);
    await page.fill('[data-p="web.password"]', "new-password-2");
    assert.equal(await page.isVisible("#pw2-f"), true);
    assert.equal(await page.inputValue("#i-pw2"), "", "the second field is empty again");
    assert.equal(await page.getAttribute("#i-pw2", "maxlength"), "63");
});

test("a card with fields only keeps a stored value of a wrong type when the form only shows it (A1, #328)", async () => {
    const doc = JSON.parse(readFileSync(FULL_CONFIG, "utf8"));
    doc.gateway.name = 5;
    doc.rs485.baud = "19200";
    doc.web.https_port = "443";
    doc.mqtt.protocol = 5;
    await open({ config: JSON.stringify(doc) });
    await tab("config");
    await noChanges();
    await tab("json");
    const j = await rawJson();
    assert.deepEqual([j.gateway.name, j.rs485.baud, j.web.https_port, j.mqtt.protocol], [5, "19200", "443", 5], "the stored values stay");
    await tab("config");
    assert.equal(await page.inputValue('[data-p="gateway.name"]'), "5");
    assert.equal(await page.$eval('[data-p="mqtt.protocol"]', (s) => s.selectedOptions[0].textContent), "(invalid value)");
});

/* #328: more tests of the behaviour that the move keeps */
test("a Wi-Fi scan that does not end stops after 20 s with its message (#208, #328)", async () => {
    await open(undefined, (p) => p.clock.install());
    await tab("config");
    const seen = await wifiRoute({ status: 200, body: { state: "done", networks: NETS } }, 1000);
    await page.click("#w-find");
    // the page sets the limit after the first answer, then polls each 1 s: one step of the fake
    // clock for each poll, and a wait for the request of that poll (none after the limit)
    const ended = async () => (await page.locator("#w-nets").filter({ hasText: /^No list/ }).count()) > 0;
    for (let i = 0; i < 40 && !(await ended()); i++) {
        const k = seen.length;
        await page.clock.runFor(1000);
        await until(() => seen.length > k, "the next poll", 1000).catch(() => {});
    }
    await waitText("#w-nets", /^No list of the networks \(202\): the search did not end$/);
    assert.equal(seen[0], "?new=1");
    assert.ok(seen.length <= 21, String(seen.length));
    assert.equal(await page.isDisabled("#w-find"), false);
});

test("the row of the primary broker follows the Broker and the Port of the card MQTT (#250, #328)", async () => {
    await open();
    await tab("config");
    assert.deepEqual([await page.textContent("#bk-h"), await page.textContent("#bk-p")], ["192.168.1.10", "8883"]);
    await page.fill('[data-p="mqtt.host"]', " 010.000.000.001 ");
    await page.focus('[data-p="mqtt.port"]');
    assert.equal(await page.inputValue('[data-p="mqtt.host"]'), "10.0.0.1");
    assert.equal(await page.textContent("#bk-h"), "10.0.0.1");
    await page.fill('[data-p="mqtt.port"]', "1884");
    assert.equal(await page.textContent("#bk-p"), "1884");
    assert.equal(await page.getAttribute('[data-p="mqtt.backup_brokers.0.port"]', "placeholder"), "1884");
    await page.fill('[data-p="mqtt.port"]', "");
    assert.equal(await page.textContent("#bk-p"), "8883");
    assert.equal((await fieldSums()).mqtt, "10.0.0.1:8883 · TLS · MQTT 5 · 1 backup broker");
});

test("the IPv4 form of a Wi-Fi field that gives the stored value adds no change (#226, #328)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="network.wifi.dns"]', " 192.168.002.001 ");
    await page.fill('[data-p="network.wifi.netmask"]', "255.255.255.000");
    await page.focus('[data-p="network.wifi.ip"]');
    assert.equal(await page.inputValue('[data-p="network.wifi.dns"]'), "192.168.2.1");
    assert.equal(await page.inputValue('[data-p="network.wifi.netmask"]'), "255.255.255.0");
    await noChanges();
});

test("the topics of the devices follow the group and the Edge Node, also from the JSON tab (#170, #328)", async () => {
    await open();
    await tab("config");
    const t = () => page.textContent('[data-topic="0"]');
    assert.equal(await t(), "Sparkplug: spBv1.0/Plant1/DDATA/GW01/acme:berlin:Meter1 (18 bytes)UMH: umh.v1.acme.berlin.Meter1._raw.Voltage");
    await page.fill('[data-p="sparkplug.group_id"]', "G2");
    await page.fill('[data-p="sparkplug.edge_node_id"]', "");
    assert.match(await t(), /^Sparkplug: spBv1\.0\/G2\/DDATA\/\/acme:berlin:Meter1 /);
    await editJson((j) => { j.sparkplug.group_id = "G3"; j.sparkplug.edge_node_id = "E3"; });
    assert.match(await t(), /^Sparkplug: spBv1\.0\/G3\/DDATA\/E3\//);
    assert.match(await page.textContent('[data-topic="1"]'), /^Sparkplug: spBv1\.0\/G3\/DDATA\/E3\/acme:berlin:Pump1 \(17 bytes\)UMH: umh\.v1\.acme\.berlin\.Pump1\._raw\.Speed$/);
});

test("two different web passwords: the error at the second field opens its card and gets the focus (#191, #194, #328)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-close");
    await page.click('.card.cc[data-cc="web"] > h2.ch > button.coll');
    await page.fill('[data-p="web.password"]', "new-password-1");
    await page.fill("#i-pw2", "nope");
    await page.click('.card.cc[data-cc="web"] > h2.ch > button.coll');
    await page.click("#b-save");
    const e = page.locator("#i-pw2 + .ferr");
    await e.waitFor();
    assert.equal(await page.textContent("#msg"), "1 error: Web interface · Confirm the password · Go to the field");
    assert.equal(await e.textContent(), "The two passwords are not the same. Type the new password again in the two fields.");
    assert.equal(await page.isVisible("#i-pw2"), true);
    assert.equal(await page.evaluate(() => document.activeElement.id), "i-pw2");
    assert.equal(await page.getAttribute("#i-pw2", "aria-invalid"), "true");
    assert.equal(await page.getAttribute("#i-pw2", "aria-describedby"), await e.getAttribute("id"));
    assert.equal(await page.textContent('.card.cc[data-cc="web"] > h2.ch > .ebadge'), "1 error");
    await page.fill("#i-pw2", "new-password-1");
    assert.equal(await check(), true);
    assert.equal(await page.locator("#f-web .ferr").count(), 0);
    assert.equal(await page.getAttribute("#i-pw2", "aria-invalid"), null);
});

test("Discard resets the card Web interface: no warning, no second password field (#193, #194, #328)", async () => {
    await open();
    await tab("config");
    await page.uncheck('[data-p="web.enabled"]');
    await page.uncheck('[data-p="web.https"]');
    await page.fill('[data-p="web.password"]', "new-password-1");
    await page.fill("#i-pw2", "new-password-1");
    await page.fill('[data-p="network.wifi.ssid"]', "other");
    await waitText("#b-chg", /^4 changes, not saved$/);
    await page.click("#b-disc");
    await (await dialog("Discard the 4 changes?")).click();
    await noChanges();
    assert.equal(await page.locator("#f-web .lwarn").count(), 0);
    assert.equal(await page.isChecked('[data-p="web.enabled"]'), true);
    assert.equal(await page.isVisible("#pw2-f"), false);
    assert.equal(await page.inputValue('[data-p="web.password"]'), "********");
    assert.equal(await page.inputValue("#i-pw2"), "");
    assert.equal(await page.inputValue('[data-p="network.wifi.ssid"]'), "plant");
});

test("an error from the JSON tab at a field of the card Wi-Fi and at Update from MQTT (#191, #328)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-close");
    await tab("json");
    let j = await rawJson();
    j.network.wifi.ip = "300.1.1.1";
    await page.fill("#raw", JSON.stringify(j, null, 2));
    await check();
    await page.locator("#msg").getByText(/^1 error: Wi-Fi · IP: '300\.1\.1\.1' is not a valid IPv4 address · Show in the form$/).waitFor();
    await page.locator("#msg a").getByText("Show in the form").click();
    const f = '[data-p="network.wifi.ip"]';
    await page.locator(`${f} + .ferr`).waitFor();
    assert.equal(await page.isVisible(f), true);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "network.wifi.ip");
    assert.equal(await page.getAttribute(f, "aria-invalid"), "true");
    assert.equal(await page.textContent('.card.cc[data-cc="wifi"] > h2.ch > .ebadge'), "1 error");
    await tab("json");
    j = await rawJson();
    j.network.wifi.ip = "192.168.2.50";
    j.ota.mqtt = "yes";
    await page.fill("#raw", JSON.stringify(j, null, 2));
    await check();
    await page.locator("#msg").getByText(/^1 error: Firmware updates · Update from MQTT: Expected true or false · Show in the form$/).waitFor();
    await page.locator("#msg a").getByText("Show in the form").click();
    const o = '[data-p="ota.mqtt"]';
    const e = page.locator(`${o} + .ferr`);
    await e.waitFor();
    // #405: the error first, then the hint of the field
    assert.equal(await page.getAttribute(o, "aria-describedby"), `${await e.getAttribute("id")} h-otamqtt`);
    assert.equal(await page.getAttribute(o, "aria-invalid"), "true");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "ota.mqtt");
});

test("+ client keeps the typed values of the cards with fields only (#328)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="gateway.name"]', "GW-X");
    await page.fill('[data-p="mqtt.keepalive_s"]', "045");
    await page.selectOption('[data-p="sparkplug.naming"]', "umh");
    await page.uncheck('[data-p="web.https"]');
    await page.fill('[data-p="web.password"]', "new-password-1");
    await page.fill("#i-pw2", "new-password-1");
    await page.click('[data-ladd="mbc"]');
    assert.equal(await page.inputValue('[data-p="gateway.name"]'), "GW-X");
    assert.equal(await page.inputValue('[data-p="mqtt.keepalive_s"]'), "45");
    assert.equal(await page.inputValue('[data-p="sparkplug.naming"]'), "umh");
    assert.equal(await page.isChecked('[data-p="web.https"]'), false);
    assert.equal(await page.locator('[id="lw-web.https"]').count(), 1);
    assert.equal(await page.isVisible("#pw2-f"), true);
    assert.equal(await page.inputValue("#i-pw2"), "");
    await waitText("#b-chg", /^6 changes, not saved$/);
});

/* Issue #329: the lists and groups (the card Time, the allowed clients of Modbus TCP, the backup
 * brokers, the device prefix, store & forward) move to Preact components. These tests examine the
 * behaviour on main (d2052e9): the move must keep it. */
const LIST_CARDS = ["#f-ntp", "#f-mbc", "#f-bk", "#f-pfx", "#f-sf"];
const LIST_DOM = join(ROOT, "idf/test/web/fixtures/list-cards.json");
/** The documents of the DOM test: the full configuration with changes of the lists. */
/** The full configuration of the tests, changed by @p change, as a JSON text. */
function fullWith(change) {
    const d = JSON.parse(readFileSync(FULL_CONFIG, "utf8"));
    change(d);
    return JSON.stringify(d);
}
const LIST_DOCS = {
    full: () => undefined,
    none: () => fullWith((d) => {
        delete d.ntp; delete d.modbus_tcp.allowed_clients; delete d.mqtt.backup_brokers;
        delete d.sparkplug.device_prefix; delete d.sparkplug.store_forward;
    }),
    max: () => fullWith((d) => {
        d.ntp = { servers: ["a", "b", "a"] };
        d.modbus_tcp.allowed_clients = ["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4", "10.0.0.5", "10.0.0.6", "10.0.0.7", "10.0.0.7"];
        d.mqtt.backup_brokers = [{ host: "b1" }, { host: "b2", port: 1884 }, { host: "b3", port: 1885 }];
        d.mqtt.tls.enabled = false;
        d.sparkplug.device_prefix = "a:b<c>:d";
        d.sparkplug.store_forward = { enabled: false, sd: { enabled: true, max_kb: 1024 } };
    }),
    sf: () => fullWith((d) => { d.sparkplug.store_forward = { enabled: true, sd: { enabled: false, max_kb: 2048 } }; }),
};
for (const [name, doc] of Object.entries(LIST_DOCS)) {
    test(`the lists and groups keep the DOM of main (${name}, #329)`, async () => {
        await open({ config: doc() });
        await tab("config");
        const got = await fieldDom(LIST_CARDS, true);
        await noChanges();
        await sameDom(LIST_DOM, name, got, LIST_CARDS);
    });
}

const MBC = '[data-ladd="mbc"]';
const mbcRows = () => page.$$eval('[data-p^="modbus_tcp.allowed_clients."]', (is) => is.map((i) => i.value));

test("+ client adds an empty row with the focus, up to 8; x removes a row; a duplicate stays (#216, #310, #329)", async () => {
    await open();
    await tab("config");
    assert.deepEqual(await mbcRows(), ["192.168.1.0/24"]);
    await page.click(MBC);
    assert.deepEqual(await mbcRows(), ["192.168.1.0/24", ""]);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "modbus_tcp.allowed_clients.1");
    await page.fill('[data-p="modbus_tcp.allowed_clients.1"]', "010.000.000.000/8");
    await page.focus('[data-p="modbus_tcp.local_unit_id"]');
    assert.equal(await page.inputValue('[data-p="modbus_tcp.allowed_clients.1"]'), "10.0.0.0/8", "the IPv4 normalization of a network (#226)");
    for (let i = 2; i < 8; i++) await page.click(MBC);
    assert.equal(await page.isDisabled(MBC), true, "8 clients at most");
    await page.click('[data-ldel="mbc.7"]');
    await page.fill('[data-p="modbus_tcp.allowed_clients.2"]', "192.168.1.0/24");
    assert.equal(await page.isDisabled(MBC), false);
    // an empty row is an error at its field (#191); a duplicate item stays (#310)
    await check();
    const e = page.locator('[data-p="modbus_tcp.allowed_clients.3"] + .ferr');
    await e.waitFor();
    assert.equal(await page.getAttribute('[data-p="modbus_tcp.allowed_clients.3"]', "aria-invalid"), "true");
    for (let i = 6; i >= 3; i--) await page.click(`[data-ldel="mbc.${i}"]`);
    assert.deepEqual(await mbcRows(), ["192.168.1.0/24", "10.0.0.0/8", "192.168.1.0/24"]);
    await tab("json");
    assert.deepEqual((await rawJson()).modbus_tcp.allowed_clients, ["192.168.1.0/24", "10.0.0.0/8", "192.168.1.0/24"]);
    await tab("config");
    assert.equal((await fieldSums()).mbtcp, "port 502 · 3 allowed clients · local unit 100");
    for (let i = 2; i >= 0; i--) await page.click(`[data-ldel="mbc.${i}"]`);
    await tab("json");
    assert.equal("allowed_clients" in (await rawJson()).modbus_tcp, false, "the last x removes the key");
});

test("+ broker adds a backup broker with the focus on its host, up to 3; the port of the primary is the placeholder (#216, #250, #329)", async () => {
    await open();
    await tab("config");
    await page.click('[data-ladd="bk"]');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "mqtt.backup_brokers.1.host");
    await page.fill('[data-p="mqtt.backup_brokers.1.host"]', "10.0.0.2");
    await page.click('[data-ladd="bk"]');
    assert.equal(await page.isDisabled('[data-ladd="bk"]'), true, "3 backup brokers at most");
    assert.deepEqual(await page.$$eval("#f-bk td.bko", (t) => t.map((x) => x.textContent)), ["Backup 1", "Backup 2", "Backup 3"]);
    assert.equal(await page.getAttribute('[data-p="mqtt.backup_brokers.2.port"]', "placeholder"), "8883");
    await page.fill('[data-p="mqtt.port"]', "");
    await page.uncheck('[data-p="mqtt.tls.enabled"]');
    assert.equal(await page.textContent("#bk-p"), "1883", "without TLS the default port is 1883");
    assert.equal(await page.getAttribute('[data-p="mqtt.backup_brokers.2.port"]', "placeholder"), "1883");
    await page.fill('[data-p="mqtt.backup_brokers.0.port"]', "");
    await page.fill('[data-p="mqtt.backup_brokers.2.host"]', "10.0.0.3");
    await page.fill('[data-p="mqtt.backup_brokers.2.port"]', "1885");
    await tab("json");
    assert.deepEqual((await rawJson()).mqtt.backup_brokers, [{ host: "192.168.1.11" }, { host: "10.0.0.2" }, { host: "10.0.0.3", port: 1885 }]);
    await tab("config");
    await page.click('[data-ldel="bk.1"]');
    assert.deepEqual(await page.$$eval('[data-p$=".host"][data-p^="mqtt.backup_brokers."]', (i) => i.map((x) => x.value)), ["192.168.1.11", "10.0.0.3"]);
    assert.equal((await fieldSums()).mqtt, "192.168.1.10:1883 · MQTT 5 · 2 backup brokers");
    // at a phone width the placeholder says where the port comes from
    await page.setViewportSize({ width: 390, height: 800 });
    await tab("json");
    await tab("config");
    assert.equal(await page.getAttribute('[data-p="mqtt.backup_brokers.0.port"]', "placeholder"), "1883 (the port of the primary broker)");
});

test("an error of a backup broker shows at its field; an error of the list at the list (#191, #329)", async () => {
    await open();
    await tab("config");
    await page.click('[data-ladd="bk"]');
    await check();
    const f = '[data-p="mqtt.backup_brokers.1.host"]';
    await page.locator(`${f} + .ferr`).waitFor();
    assert.equal(await page.getAttribute(f, "aria-invalid"), "true");
    assert.match(await page.textContent("#msg"), /^1 error: MQTT · Host of backup broker 2 · /);
    await page.click('[data-ldel="bk.1"]');
    assert.equal(await page.locator("#f-bk .ferr").count(), 0);
    await validateWith((j) => { j.mqtt.backup_brokers = [{ host: "a" }, { host: "b" }, { host: "c" }, { host: "d" }]; });
    await page.locator("#f-bk + .ferr").waitFor();
    assert.equal(await page.textContent('.card.cc[data-cc="mqtt"] > h2.ch > .ebadge'), "1 error");
});

const LEVEL = (i) => `[data-lvl="${i}"]`;
const topic0 = () => page.textContent('[data-topic="0"]');

test("the levels of the device prefix are a group; each x has the number of its level and is not a submit button (#379)", async () => {
    await open({ config: fullWith((d) => { d.sparkplug.device_prefix = "acme:berlin"; }) });
    await tab("config");
    const g = page.getByRole("group", { name: "Device prefix (location)", exact: true });
    assert.equal(await g.count(), 1, "the group has the heading as its name, without the (?) button");
    assert.deepEqual(await names("[data-del-lvl]"), ["Remove the level 1", "Remove the level 2"]);
    assert.deepEqual(await g.locator("[data-del-lvl]").evaluateAll((bs) => bs.map((b) => [b.type, b.title === b.getAttribute("aria-label")])),
        [["button", true], ["button", true]], "not a submit button; the tooltip is the name");
    await page.click("[data-add-lvl]");
    assert.equal(await g.getByRole("button", { name: "Remove the level 3", exact: true }).count(), 1, "a new level");
    await page.click('[data-del-lvl="0"]');
    assert.deepEqual(await names("[data-del-lvl]"), ["Remove the level 1", "Remove the level 2"], "the numbers follow a removal");
    // a new draw of the levels from the JSON tab gives the numbers again
    await editJson((j) => { j.sparkplug.device_prefix = "a:b:c"; });
    assert.deepEqual(await names("[data-del-lvl]"), ["Remove the level 1", "Remove the level 2", "Remove the level 3"]);
    assert.equal(await g.getByRole("button", { name: "Remove the level 3", exact: true }).count(), 1, "in the group after a new draw");
});

test("the device prefix: + level, the levels with text go into the document, x removes a level (#172, #329)", async () => {
    await open();
    await tab("config");
    assert.deepEqual(await page.$$eval("[data-lvl]", (is) => is.map((i) => [i.value, i.placeholder, i.getAttribute("aria-label")])),
        [["acme", "level 1", "Level 1"], ["berlin", "level 2", "Level 2"]]);
    await page.click("[data-add-lvl]");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.lvl), "2");
    // an empty level stays in the form, and the document has only the levels with text
    await noChanges();
    await page.fill(LEVEL(2), " pack:ing ");
    assert.match(await topic0(), /\/acme:berlin:packing:Meter1 /);
    assert.equal(await page.inputValue(LEVEL(2)), " pack:ing ", "the field keeps the typed text");
    await page.click("[data-add-lvl]");
    assert.equal(await page.inputValue(LEVEL(2)), "packing", "a new draw of the levels shows the stored form");
    await page.fill(LEVEL(3), "line3");
    await page.fill(LEVEL(0), "");
    await tab("json");
    assert.equal((await rawJson()).sparkplug.device_prefix, "berlin:packing:line3");
    await tab("config");
    // a new view of the form draws the levels of the document
    assert.deepEqual(await page.$$eval("[data-lvl]", (is) => is.map((i) => i.value)), ["berlin", "packing", "line3"]);
    await page.click('[data-del-lvl="1"]');
    assert.deepEqual(await page.$$eval("[data-lvl]", (is) => is.map((i) => i.value)), ["berlin", "line3"]);
    for (let i = 1; i >= 0; i--) await page.click(`[data-del-lvl="${i}"]`);
    await tab("json");
    assert.equal("device_prefix" in (await rawJson()).sparkplug, false, "no level with text: no key");
    await tab("config");
    assert.match(await topic0(), /\/GW01\/Meter1 /);
});

test("an error of the device prefix shows at its levels (#172, #191, #329)", async () => {
    await open();
    await tab("config");
    await validateWith((j) => { j.sparkplug.device_prefix = "a".repeat(60) + ":" + "b".repeat(60); });
    await page.locator("#f-pfx + .ferr").waitFor();
    assert.equal(await page.getAttribute("#f-pfx", "aria-invalid"), "true");
    assert.match(await page.textContent("#msg"), /^1 error: Sparkplug · Device prefix \(location\) · /);
});

const SF = { en: "#sf-en", sd: "#sf-sd", kb: "#sf-kb" };
const sfState = () => page.evaluate(() => ["sf-en", "sf-sd", "sf-kb"].map((id) => { const e = document.getElementById(id); return e.type === "checkbox" ? [e.checked, e.disabled] : [e.value, e.disabled]; })
    .concat([[document.getElementById("sf-sd-h").className, document.getElementById("sf-sd-h").textContent], [document.getElementById("sf-kb-h").textContent.replace(/\s/g, " ")]]));

test("store & forward: the spill controls follow Keep the changes, and the form writes true, false or an object (#221, #329)", async () => {
    await open({ config: LIST_DOCS.sf() });
    await tab("config");
    assert.deepEqual(await sfState(), [[true, false], [false, false], ["2048", false], ["hidden", ""], ["= 2 MB. 64 to 4 194 304 KB."]]);
    await page.check(SF.sd);
    assert.deepEqual((await sfState())[3], ["lwarn", "The board has a pull-up on D0 (GPIO45), a strapping pin. The spill does not change its level at reset: an eFuse of the module sets the voltage of the flash. Read more"]);
    assert.equal(await page.getAttribute("#sf-sd-h a", "href"), "https://mijail.ar/mqtt-rs485-gateway/reference/store-and-forward/#the-microsd-card-and-gpio45");
    await page.fill(SF.kb, "1536");
    assert.equal((await sfState())[4][0], "= 1.5 MB. 64 to 4 194 304 KB.");
    await tab("json");
    assert.deepEqual((await rawJson()).sparkplug.store_forward, { enabled: true, sd: { enabled: true, max_kb: 1536 } });
    await tab("config");
    // back to the stored values: no change
    await page.uncheck(SF.sd);
    await page.fill(SF.kb, "2048");
    await noChanges();
    // without store & forward the spill controls are off and disabled
    await page.uncheck(SF.en);
    assert.deepEqual(await sfState(), [[false, false], [false, true], ["2048", true], ["hint", "Turn on store & forward first."], ["= 2 MB. 64 to 4 194 304 KB."]]);
    await tab("json");
    assert.deepEqual((await rawJson()).sparkplug.store_forward, { enabled: false, sd: { enabled: false, max_kb: 2048 } });
    await tab("config");
    await page.check(SF.en);
    await page.fill(SF.kb, "");
    assert.equal((await sfState())[4][0], "= 128 MB. 64 to 4 194 304 KB.");
    await tab("json");
    assert.equal((await rawJson()).sparkplug.store_forward, true, "the default spill keys give true");
});

test("an error of store & forward shows at its control (#191, #221, #329)", async () => {
    await open();
    await tab("config");
    await page.fill(SF.kb, "10");
    await check();
    const e = page.locator(`${SF.kb} + .ferr`);
    await e.waitFor();
    assert.equal(await page.getAttribute(SF.kb, "aria-invalid"), "true");
    // #405: the error first, then the hint of the field
    assert.equal(await page.getAttribute(SF.kb, "aria-describedby"), `${await e.getAttribute("id")} sf-kb-h`);
    assert.match(await page.textContent("#msg"), /^1 error: Sparkplug · Space on the card \(KB\) · /);
    await otherChange();
    await page.fill(SF.kb, "131072");
    assert.equal(await check(), true);
    assert.equal(await page.locator("#f-sf .ferr").count(), 0);
    // #405: without the error, only the hint again
    assert.equal(await page.getAttribute(SF.kb, "aria-describedby"), "sf-kb-h");
    assert.equal(await page.getAttribute(SF.kb, "aria-invalid"), null);
});

test("the lists keep a stored value of a wrong type when the form only shows it (A1, #329)", async () => {
    const doc = JSON.parse(readFileSync(FULL_CONFIG, "utf8"));
    doc.modbus_tcp.allowed_clients = [5, "10.0.0.0/8"];
    doc.mqtt.backup_brokers = [{ host: "b1", port: "1884" }];
    doc.sparkplug.device_prefix = 5;
    await open({ config: JSON.stringify(doc) });
    await tab("config");
    await noChanges();
    await tab("json");
    const j = await rawJson();
    assert.deepEqual([j.modbus_tcp.allowed_clients, j.mqtt.backup_brokers, j.sparkplug.device_prefix], [[5, "10.0.0.0/8"], [{ host: "b1", port: "1884" }], 5]);
    // the list handler of + client keeps them too
    await tab("config");
    await page.click(MBC);
    await tab("json");
    const k = await rawJson();
    assert.deepEqual([k.modbus_tcp.allowed_clients, k.mqtt.backup_brokers, k.sparkplug.device_prefix], [[5, "10.0.0.0/8", ""], [{ host: "b1", port: "1884" }], 5]);
    // + level only adds an empty level: the stored value stays (#310)
    await tab("config");
    await page.click("[data-add-lvl]");
    await tab("json");
    assert.equal((await rawJson()).sparkplug.device_prefix, 5);
});

test("+ level and x of an empty level keep a stored device prefix with an empty level (#172, #310, #329)", async () => {
    await open({ config: fullWith((d) => { d.sparkplug.device_prefix = "acme::berlin"; }) });
    await tab("config");
    assert.deepEqual(await lvls(), ["acme", "", "berlin"]);
    await page.click("[data-add-lvl]");
    await page.click('[data-del-lvl="1"]');
    assert.deepEqual(await lvls(), ["acme", "berlin", ""]);
    await noChanges();
    await page.fill(LEVEL(2), "line3");
    await tab("json");
    assert.equal((await rawJson()).sparkplug.device_prefix, "acme:berlin:line3");
});

test("the default port of the primary broker follows a TLS change from the JSON tab and from Discard (#250, #329)", async () => {
    await open({ config: fullWith((d) => { delete d.mqtt.port; }) });
    await tab("config");
    assert.equal(await page.textContent("#bk-p"), "8883");
    await editJson((j) => { j.mqtt.tls.enabled = false; });
    assert.equal(await page.textContent("#bk-p"), "1883");
    assert.equal(await page.getAttribute('[data-p="mqtt.backup_brokers.0.port"]', "placeholder"), "1883");
    await page.click("#b-disc");
    await (await dialog("Discard the 1 change?")).click();
    await noChanges();
    assert.equal(await page.textContent("#bk-p"), "8883");
});

/* #329: more behaviour of the lists and groups that the move keeps */
const lvls = () => page.$$eval("[data-lvl]", (is) => is.map((i) => i.value));
const bkHosts = () => page.$$eval('[data-p^="mqtt.backup_brokers."][data-p$=".host"]', (is) => is.map((i) => i.value));
test("the bar counts the changes of the device prefix and of store & forward (#329)", async () => {
    await open();
    await tab("config");
    await page.fill(LEVEL(0), "plant");
    await waitText("#b-chg", /^1 change, not saved$/);
    await page.uncheck("#sf-sd");                       // the object becomes true: 1 leaf
    await waitText("#b-chg", /^2 changes, not saved$/);
    await page.check("#sf-sd");                         // back to the stored object
    await waitText("#b-chg", /^1 change, not saved$/);
    await page.fill("#sf-kb", "2048");
    await waitText("#b-chg", /^2 changes, not saved$/);
    await page.fill(LEVEL(0), "acme");
    await page.fill("#sf-kb", "131072");
    await noChanges();
});

test("Discard draws each list and group again from the saved document (#329)", async () => {
    await open();
    await tab("config");
    await page.click("[data-add-lvl]");
    await page.fill(LEVEL(2), "x");
    await page.fill(LEVEL(0), "");
    await page.uncheck("#sf-en");
    await page.click(MBC);
    await page.click('[data-ladd="bk"]');
    await page.click('[data-ldel="ntp.0"]');
    await waitText("#b-chg", /^6 changes, not saved$/);
    await page.click("#b-disc");
    await (await dialog("Discard the 6 changes?")).click();
    await noChanges();
    assert.deepEqual(await lvls(), ["acme", "berlin"]);
    const sf = await sfState();
    assert.deepEqual([...sf.slice(0, 3), sf[3][0], sf[4]], [[true, false], [true, false], ["131072", false], "lwarn", ["= 128 MB. 64 to 4 194 304 KB."]]);
    assert.deepEqual(await mbcRows(), ["192.168.1.0/24"]);
    assert.deepEqual(await bkHosts(), ["192.168.1.11"]);
    assert.deepEqual((await ntpRows()).map((r) => r.value), ["pool.ntp.org", "192.168.1.1"]);
    assert.match(await topic0(), /\/acme:berlin:Meter1 /);
    await tab("json");
    assert.deepEqual(await rawJson(), exported());
});

test("the JSON tab draws each list and group again (#329)", async () => {
    await open();
    await tab("config");
    await editJson((j) => {
        j.sparkplug.device_prefix = "x:y:z";
        j.sparkplug.store_forward = { enabled: true, sd: { enabled: false, max_kb: 4096 } };
        j.modbus_tcp.allowed_clients = ["10.0.0.1", "10.0.0.2"];
        j.mqtt.backup_brokers = [{ host: "h1" }, { host: "h2", port: 1 }];
        j.ntp.servers = ["n1"];
    });
    assert.deepEqual(await lvls(), ["x", "y", "z"]);
    assert.deepEqual((await sfState()).slice(0, 3), [[true, false], [false, false], ["4096", false]]);
    assert.deepEqual(await mbcRows(), ["10.0.0.1", "10.0.0.2"]);
    assert.deepEqual(await bkHosts(), ["h1", "h2"]);
    assert.deepEqual((await ntpRows()).map((r) => r.value), ["n1"]);
    assert.match(await topic0(), /\/x:y:z:Meter1 /);
});

test("Save and restart sends the device prefix and store & forward of the form (#329)", async () => {
    await open();
    await tab("config");
    await page.click("[data-add-lvl]");
    await page.fill(LEVEL(2), " li:ne ");
    await page.click("[data-add-lvl]");                 // an empty level: not in the document
    await page.fill("#sf-kb", "1024");
    await save();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    const s = saved();
    assert.equal(s.sparkplug.device_prefix, "acme:berlin:line");
    assert.deepEqual(s.sparkplug.store_forward, { enabled: true, sd: { enabled: true, max_kb: 1024 } });
});

test("store & forward with a wrong type: no change; the checkbox writes true, then the stored value (#329)", async () => {
    await open({ config: fullWith((d) => { d.sparkplug.store_forward = "yes"; }) });
    await tab("config");
    await noChanges();
    assert.deepEqual((await sfState()).slice(0, 3), [[false, false], [false, true], ["131072", true]]);
    await page.check("#sf-en");
    await waitText("#b-chg", /^1 change, not saved$/);
    await page.uncheck("#sf-en");
    await noChanges();
    await tab("json");
    assert.equal((await rawJson()).sparkplug.store_forward, "yes");
    await tab("config");
    await page.check("#sf-en");
    await tab("json");
    assert.equal((await rawJson()).sparkplug.store_forward, true);
});

test("store & forward off, the JSON tab, on again and the spill again: no change (#329)", async () => {
    await open();
    await tab("config");
    await page.uncheck("#sf-en");
    await tab("json");
    assert.equal((await rawJson()).sparkplug.store_forward, false);
    await tab("config");
    assert.deepEqual((await sfState()).slice(0, 3), [[false, false], [false, true], ["131072", true]]);
    await page.check("#sf-en");
    await page.check("#sf-sd");
    await noChanges();
    await tab("json");
    assert.deepEqual((await rawJson()).sparkplug.store_forward, exported().sparkplug.store_forward);
});

test("the errors of store & forward at Keep the changes, at the spill and at the group (#329)", async () => {
    await open();
    await tab("config");
    await validateWith((j) => { j.sparkplug.store_forward = { enabled: "x" }; });
    await page.locator("#sf-en + .ferr").waitFor();
    assert.equal(await page.getAttribute("#sf-en", "aria-invalid"), "true");
    assert.match(await page.textContent("#msg"), /^1 error: Sparkplug · Keep the changes without a session · /);
    await validateWith((j) => { j.sparkplug.store_forward = { enabled: true, sd: { enabled: "y" } }; });
    await page.locator("#sf-sd + .ferr").waitFor();
    assert.equal(await page.getAttribute("#sf-sd", "aria-invalid"), "true");
    // #405: the error first, then the hint of the checkbox
    assert.equal(await page.getAttribute("#sf-sd", "aria-describedby"), `${await page.getAttribute("#sf-sd + .ferr", "id")} sf-sd-h`);
    await validateWith((j) => { j.sparkplug.store_forward = 5; });
    await page.locator("#f-sf + .ferr").waitFor();
    assert.match(await page.textContent("#f-sf + .ferr"), /^Expected true, false or an object/);
});

test("the placeholder of a backup port follows the phone width and mqtt.port without a new draw (#329)", async () => {
    await open();
    await tab("config");
    await page.setViewportSize({ width: 390, height: 800 });
    await page.waitForFunction(() => document.querySelector('[data-p="mqtt.backup_brokers.0.port"]').placeholder === "8883 (the port of the primary broker)");
    await page.fill('[data-p="mqtt.port"]', "1884");
    assert.equal(await page.getAttribute('[data-p="mqtt.backup_brokers.0.port"]', "placeholder"), "1884 (the port of the primary broker)");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForFunction(() => document.querySelector('[data-p="mqtt.backup_brokers.0.port"]').placeholder === "1884");
});

test("the summaries of Time, MQTT and Modbus TCP follow + and x of the lists (#329)", async () => {
    await open();
    await tab("config");
    await page.click('[data-ladd="bk"]');
    await page.click(MBC);
    await page.fill('[data-p="modbus_tcp.allowed_clients.1"]', "10.0.0.9");
    await page.click('[data-ldel="ntp.0"]');
    const s = await fieldSums();
    assert.equal(s.mqtt, "192.168.1.10:8883 · TLS · MQTT 5 · 2 backup brokers");
    assert.equal(s.mbtcp, "port 502 · 2 allowed clients · local unit 100");
    await page.click('.card.cc[data-cc="ntp"] > h2.ch > button.coll');
    assert.equal(await page.textContent('.card.cc[data-cc="ntp"] > h2.ch > .tsum'), "192.168.1.1");
});

test("the IPv4 form of a backup host and the change that it gives (#329)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="mqtt.backup_brokers.0.host"]', " 192.168.001.011 ");
    await page.focus('[data-p="mqtt.backup_brokers.0.port"]');
    assert.equal(await page.inputValue('[data-p="mqtt.backup_brokers.0.host"]'), "192.168.1.11");
    await noChanges();
    await page.fill('[data-p="mqtt.backup_brokers.0.host"]', "010.000.000.002");
    await page.focus('[data-p="mqtt.backup_brokers.0.port"]');
    assert.equal(await page.inputValue('[data-p="mqtt.backup_brokers.0.host"]'), "10.0.0.2");
    await waitText("#b-chg", /^1 change, not saved$/);
    await tab("json");
    assert.equal((await rawJson()).mqtt.backup_brokers[0].host, "10.0.0.2");
});

test("an error of an allowed client sent from the JSON tab links to its row (#329)", async () => {
    await open();
    await tab("config");
    await tab("json");
    const j = await rawJson();
    j.modbus_tcp.allowed_clients = ["192.168.1.0/24", "300.1.1.1"];
    await page.fill("#raw", JSON.stringify(j, null, 2));
    await check();
    await page.locator("#msg").getByText(/^1 error: Modbus TCP · Allowed client 2: /).waitFor();
    await page.locator("#msg a").getByText("Show in the form").click();
    await page.locator('[data-p="modbus_tcp.allowed_clients.1"] + .ferr').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "modbus_tcp.allowed_clients.1");
    assert.equal(await page.inputValue('[data-p="modbus_tcp.allowed_clients.1"]'), "300.1.1.1");
});

test("an error of store & forward sent from the JSON tab links to its control (#329)", async () => {
    await open();
    await tab("config");
    await tab("json");
    const j = await rawJson();
    j.sparkplug.store_forward.sd.max_kb = 10;
    await page.fill("#raw", JSON.stringify(j, null, 2));
    await check();
    await page.locator("#msg").getByText(/^1 error: Sparkplug · Space on the card \(KB\): /).waitFor();
    await page.locator("#msg a").getByText("Show in the form").click();
    await page.locator("#sf-kb + .ferr").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), "sf-kb");
    assert.equal(await page.inputValue("#sf-kb"), "10");
});

test("the keyboard: Enter on x of a level and Space on + level (#329)", async () => {
    await open();
    await tab("config");
    await page.focus('[data-del-lvl="0"]');
    await page.keyboard.press("Enter");
    assert.deepEqual(await lvls(), ["berlin"]);
    await page.focus("[data-add-lvl]");
    await page.keyboard.press("Space");
    assert.deepEqual(await lvls(), ["berlin", ""]);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.lvl), "1");
    await page.keyboard.type("hall");
    await tab("json");
    assert.equal((await rawJson()).sparkplug.device_prefix, "berlin:hall");
});

test("an empty level and a typed level stay after + client and + broker (#329)", async () => {
    await open();
    await tab("config");
    await page.click("[data-add-lvl]");
    await page.fill(LEVEL(1), " ber:lin ");
    await page.click(MBC);
    assert.deepEqual(await lvls(), ["acme", "berlin", ""]);
    await page.click('[data-ladd="bk"]');
    assert.deepEqual(await lvls(), ["acme", "berlin", ""]);
    await page.fill(LEVEL(2), "x");
    await page.click('[data-ldel="bk.1"]');
    assert.deepEqual(await lvls(), ["acme", "berlin", "x"]);
    assert.match(await topic0(), /\/acme:berlin:x:Meter1 /);
});

test("the last x of a backup broker removes the key; + broker adds {host: \"\"} (#329)", async () => {
    await open();
    await tab("config");
    await page.click('[data-ladd="bk"]');
    await tab("json");
    assert.deepEqual((await rawJson()).mqtt.backup_brokers, [{ host: "192.168.1.11", port: 8883 }, { host: "" }]);
    await tab("config");
    await page.click('[data-ldel="bk.1"]');
    await page.click('[data-ldel="bk.0"]');
    assert.equal(await page.locator("#f-bk tr").count(), 2, "the header and the primary");
    await tab("json");
    assert.equal("backup_brokers" in (await rawJson()).mqtt, false);
});

test("a not-a-number space on the card: no MB, and the document gets null (#329)", async () => {
    await open();
    await tab("config");
    await page.fill("#sf-kb", "abc");
    assert.equal((await sfState())[4][0], "64 to 4 194 304 KB.");
    await waitText("#b-chg", /^1 change, not saved$/);
    await tab("json");
    assert.deepEqual((await rawJson()).sparkplug.store_forward, { enabled: true, sd: { enabled: true, max_kb: null } });
});

test("store & forward keeps its typed values after + client (#329)", async () => {
    await open();
    await tab("config");
    await page.uncheck("#sf-sd");
    await page.fill("#sf-kb", "4096");
    await page.click(MBC);
    assert.deepEqual((await sfState()).slice(0, 3), [[true, false], [false, false], ["4096", false]]);
    await tab("json");
    assert.deepEqual((await rawJson()).sparkplug.store_forward, { enabled: true, sd: { enabled: false, max_kb: 4096 } });
});

test("an error at the device prefix stays at + level, x, an input and + client (#329)", async () => {
    await open();
    await tab("config");
    await validateWith((j) => { j.sparkplug.device_prefix = "a".repeat(60) + ":" + "b".repeat(60); });
    await page.locator("#f-pfx + .ferr").waitFor();
    await page.click("[data-add-lvl]");
    await page.click('[data-del-lvl="2"]');
    assert.equal(await page.locator("#f-pfx + .ferr").count(), 1, "the error of the prefix stays");
    assert.equal(await page.getAttribute("#f-pfx", "aria-invalid"), "true");
    await page.fill(LEVEL(0), "short");
    assert.equal(await page.locator("#f-pfx + .ferr").count(), 1, "an input does not remove it");
    await page.click(MBC);
    assert.equal(await page.locator("#f-pfx + .ferr").count(), 1, "a new draw of the form does not remove it");
});

test("the row of the primary broker and the backup placeholder show the typed text of the port (#329)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="mqtt.port"]', "18x");
    assert.equal(await page.textContent("#bk-p"), "18x");
    assert.equal(await page.getAttribute('[data-p="mqtt.backup_brokers.0.port"]', "placeholder"), "18x");
});

test("the row of the primary broker shows the typed text of a zero-padded port (#329)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="mqtt.host"]', " h1 ");
    await page.fill('[data-p="mqtt.port"]', "01884");
    assert.deepEqual([await page.textContent("#bk-h"), await page.textContent("#bk-p")], ["h1", "01884"], "the host loses its spaces at the blur (#226); the port stays as typed");
});

test("a typed backup port that is not a number: null in the JSON tab; the error at the field (#329)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="mqtt.backup_brokers.0.port"]', "abc");
    await tab("json");
    const port = (await rawJson()).mqtt.backup_brokers[0].port;
    await tab("config");
    assert.equal(port, null, "NaN gives null in the JSON tab");
    assert.equal(await page.inputValue('[data-p="mqtt.backup_brokers.0.port"]'), "");
    await page.fill('[data-p="mqtt.backup_brokers.0.port"]', "abc");
    await check();
    await page.locator('[data-p="mqtt.backup_brokers.0.port"] + .ferr').waitFor();
    assert.match(await page.textContent("#msg"), /^1 error: MQTT · Port of backup broker 1 · /);
});

/* Issue #330: the file fields (mqtt.tls.*_file, ota.ca_file) and the card Certificates move to
 * Preact components. These tests examine the behaviour on main (cc15b89): the move must keep it.
 * The mock has no writes of files: the tests answer them with page.route(). */
const FILE_DOM = join(ROOT, "idf/test/web/fixtures/file-cards.json");
const FILE_SELS = ["#f-tls", "#f-ota", "#wc", "#pf"];
const FILES0 = () => fixture("GET /api/files"), WCERT0 = () => fixture("GET /api/web/certificate");
/** Open the Configuration tab after the files and the certificate are drawn; @p files and @p wcert
 *  replace the answers of GET /api/files and GET /api/web/certificate (null: status 500); @p now
 *  is the fixed clock of the page (the days until an expiry do not change with the date of a run). */
async function openFiles({ config, files, wcert, now = "2026-12-04T12:00:00Z" } = {}) {
    await open({ config }, async (p) => {
        await p.clock.setFixedTime(new Date(now));
        if (files !== undefined) mock.answer("GET /api/files", files ?? { error: "no" }, files === null ? 500 : 200);
        if (wcert !== undefined) mock.answer("GET /api/web/certificate", wcert ?? { error: "no" }, wcert === null ? 500 : 200);
    });
    await tab("config");
    await page.locator("#pf").filter({ hasNotText: /^Reading…$/ }).waitFor();
    await page.locator("#wc").filter({ hasNotText: /^Reading…$/ }).waitFor();
}
const FILE_DOCS = {
    full: {},
    nofiles: { files: null, wcert: null },
    other: {
        now: "2026-12-04T12:00:00Z",
        config: fullWith((d) => { d.mqtt.tls.ca_file = "old.pem"; d.mqtt.tls.enabled = false; delete d.ota.ca_file; }),
        files: { ...FILES0(), config_known: false, count: 16, files: FILES0().files.map((f) => ({ ...f, used_by: [] })).concat([
            { name: "two.pem", size: 2000, kind: "certificates", count: 2, certs: [{ subject: "CN=Old", not_after: "2020-01-01", ca: true }, { subject: "CN=Soon", not_after: "2027-01-03", ca: true }], used_by: [] },
            { name: "x.bin", size: 10, kind: "other", used_by: [] }]) },
        wcert: { ...WCERT0(), https: false, current: { ...WCERT0().current, source: "loaded", self_signed: false, issuer: "CN=ACME CA", hostname_in_sans: false, sans: "" },
            pending: { subject: "CN=gw01, O=New", issuer: "CN=ACME CA", self_signed: false, not_after: "2030-01-01" } },
    },
    empty: { files: { ...FILES0(), files: [], count: 0, total_bytes: 0 }, wcert: { ...WCERT0(), current: null } },
};
for (const [name, d] of Object.entries(FILE_DOCS)) {
    test(`the file fields and the card Certificates keep the DOM of main (${name}, #330)`, async () => {
        await openFiles(d);
        const got = await fieldDom(FILE_SELS, true);
        await noChanges();
        await sameDom(FILE_DOM, name, got, FILE_SELS);
    });
}

const CA = '[data-p="mqtt.tls.ca_file"]', OCA = '[data-p="ota.ca_file"]';
const opts = (sel) => page.$$eval(`${sel} option`, (os) => os.map((o) => [o.value, o.textContent, o.selected]));

test("a file field shows the files of its kind and the facts of the selected file (#221, #330)", async () => {
    await openFiles();
    assert.deepEqual(await opts(CA), [["", "(none: public root CAs)", false], ["ca.pem", "ca.pem", true], ["gw01.crt", "gw01.crt", false]]);
    assert.deepEqual(await opts('[data-p="mqtt.tls.key_file"]'), [["", "(none)", false], ["gw01.key", "gw01.key", true]]);
    assert.equal(await page.textContent('[id="fi-mqtt.tls.ca_file"]'), "CN=ACME Plant Root CA · until 2034-03-01");
    assert.equal(await page.textContent('[id="fi-mqtt.tls.key_file"]'), "Private key, EC P-256 · agrees with gw01.crt");
    await page.selectOption(CA, "gw01.crt");
    assert.equal(await page.textContent('[id="fi-mqtt.tls.ca_file"]'), "CN=gw01 · until 2030-01-01");
    await page.selectOption('[data-p="mqtt.tls.cert_file"]', "");
    assert.equal(await page.textContent('[id="fi-mqtt.tls.key_file"]'), "Private key, EC P-256");
    // the empty option of ota.ca_file names the CA that the download uses
    assert.equal((await opts(OCA))[0][1], "(empty: the MQTT CA file, gw01.crt)");
    await page.selectOption(CA, "");
    assert.equal((await opts(OCA))[0][1], "(empty: the public root CAs)");
    await page.selectOption(CA, "ca.pem");
    await page.uncheck('[data-p="mqtt.tls.enabled"]');
    assert.equal((await opts(OCA))[0][1], "(empty: the public root CAs)");
    await page.selectOption(OCA, "");
    await tab("json");
    const j = await rawJson();
    // the empty option removes the key
    assert.deepEqual([j.mqtt.tls.ca_file, "cert_file" in j.mqtt.tls, j.mqtt.tls.enabled, "ca_file" in j.ota], ["ca.pem", false, false, false]);
});

/** Answer the writes of the files: @p put(query, body) gives {status, body} of PUT /api/files (it
 *  can wait), @p del(path) of DELETE, and GET /api/files gives the list @p list (changed by the test). */
async function filesRoute(list, put, del = () => ({ status: 200, body: { ok: true } })) {
    const seen = [];
    await page.route("**/api/files**", async (r) => {
        const u = new URL(r.request().url()), m = r.request().method();
        seen.push(`${m} ${u.pathname}${u.search}`);
        if (m === "GET") return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(list()) });
        const a = m === "PUT" ? await put(u.searchParams, r.request().postData()) : m === "DELETE" ? del(u.pathname) : null;
        if (a) return r.fulfill({ status: a.status, contentType: "application/json", body: JSON.stringify(a.body) });
        return r.continue();
    });
    return seen;
}
const PEM = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";
/* #443: the refusal of the gateway when the PEM files together are above GW_PEM_TOTAL_MAX_BYTES */
const TOTAL_ERR = "after the load, the PEM files have 393300 bytes and the maximum for all files together is 393216: remove a file first";
const newCa = { name: "new-ca.pem", size: 1200, kind: "certificates", count: 1, certs: [{ subject: "CN=New CA", not_after: "2035-01-01", ca: true }], used_by: [] };

test("Load a file… of a file field loads the PEM file and selects it (#221, #330)", async () => {
    await openFiles();
    let files = FILES0();
    await filesRoute(() => files, (q) => {
        if (q.get("name") === "ca.pem") return { status: 409, body: { error: "exists" } };
        if (q.get("name") === "full.pem") return { status: 507, body: { error: TOTAL_ERR } };
        files = { ...files, files: [...files.files, { ...newCa, name: q.get("name") }], count: 4 };
        return { status: 201, body: { file: { ...newCa, name: q.get("name"), kind: q.get("name").endsWith(".key") ? "key" : "certificates" } } };
    });
    const load = (sel, name, text) => choose(sel, name, text);
    const btn = '[data-load="mqtt.tls.ca_file"]';
    assert.deepEqual(await page.$eval(btn, (b) => [b.textContent, b.dataset.kind, b.getAttribute("aria-label")]), ["Load a file…", "certificates", "Load a file for CA file"]);
    await load(btn, "new-ca.pem");
    await waitText("#tls-msg", /^new-ca\.pem is in the gateway\. The field CA file shows it\. Select Save and restart to use it\.$/, "attached");
    assert.equal(await page.inputValue(CA), "new-ca.pem");
    assert.equal(await page.textContent('[id="fi-mqtt.tls.ca_file"]'), "CN=New CA · until 2035-01-01");
    assert.ok((await opts(OCA)).some(([v]) => v === "new-ca.pem"), "the other file field shows the new file at once");
    await waitText("#b-chg", /^1 change, not saved$/);
    // a file of the other kind: loaded, not selected
    await load(btn, "my.key");
    await waitText("#tls-msg", /^my\.key is in the gateway, but it is a private key\. The field CA file does not show it\.$/, "attached");
    assert.equal(await page.inputValue(CA), "new-ca.pem");
    // a file with the same name: refused (409)
    await load(btn, "ca.pem");
    await waitText("#tls-msg", /^ca\.pem is already in the gateway\. Replace it in the card Certificates, or give the file another name\.$/, "attached");
    // #443: a file at the limit goes to the gateway
    await load('[data-load="ota.ca_file"]', "atmax.pem", "x".repeat(32768));
    await waitText("#ota-msg", /^atmax\.pem is in the gateway\. The field .+ shows it\. Select Save and restart to use it\.$/);
    // the total of the PEM files: the error of the gateway at the field (#191)
    await load('[data-load="ota.ca_file"]', "full.pem", PEM);
    await waitText("#ota-msg", new RegExp(`^full\\.pem is not loaded \\(507\\): ${TOTAL_ERR}$`));
    // too large
    await load('[data-load="ota.ca_file"]', "big.pem", "x".repeat(32769));
    await waitText("#ota-msg", /^big\.pem: 32769 B\. The maximum is 32768 B\.$/);
    await tab("json");
    assert.equal((await rawJson()).mqtt.tls.ca_file, "new-ca.pem");
});

const PF = "#pf";
const pfRows = () => page.$$eval("#pf .pf-t tr", (rs) => rs.slice(1).map((r) => [...r.cells].map((c) => c.textContent)));

/** The PEM files of the mock and an unused CA spare.pem */
const FILES_SPARE = () => ({ ...FILES0(), files: [...FILES0().files, { ...newCa, name: "spare.pem" }], count: 4 });
test("Replace and Remove of a PEM file have its name; Remove of a file in use keeps the focus and gives its reason (#379)", async () => {
    await openFiles({ files: FILES_SPARE() });
    assert.deepEqual(await names("#pf .pf-t [data-pfrep], #pf .pf-t [data-pfrm]"), ["Replace ca.pem", "Remove ca.pem", "Replace gw01.crt", "Remove gw01.crt",
        "Replace gw01.key", "Remove gw01.key", "Replace spare.pem", "Remove spare.pem"]);
    const rm = page.locator("#pf .pf-t").getByRole("button", { name: "Remove ca.pem", exact: true });
    assert.deepEqual([await rm.getAttribute("aria-disabled"), await rm.getAttribute("aria-describedby"), await rm.evaluate((b) => b.disabled)],
        ["true", "pf-note", false], "a file in use: aria-disabled and its reason");
    assert.match(await page.textContent("#pf-note"), /^You cannot remove a file that the saved configuration uses\./);
    // Tab reaches it, and Enter opens no dialog (ask() of pfRemove opens it at once)
    await page.focus('#pf .pf-t [data-pfrep="ca.pem"]');
    await page.keyboard.press("Tab");
    assert.equal(await hasFocus('#pf .pf-t [data-pfrm="ca.pem"]'), true, "Tab reaches Remove of a file in use");
    await page.keyboard.press("Enter");
    assert.equal(await page.locator("#dlg[open]").count(), 0, "no dialog for a file in use");
    assert.equal(await page.getAttribute('#pf .pf-t [data-pfrm="spare.pem"]', "aria-disabled"), null, "an unused file");
});

test("the phone list of the PEM files has the same names; without the saved configuration each Remove gives its reason (#379)", async () => {
    await openFiles({ files: { ...FILES_SPARE(), config_known: false } });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#pf .pf-l").waitFor();
    assert.deepEqual(await names("#pf .pf-l [data-pfrep], #pf .pf-l [data-pfrm]"), ["Replace ca.pem", "Remove ca.pem", "Replace gw01.crt", "Remove gw01.crt",
        "Replace gw01.key", "Remove gw01.key", "Replace spare.pem", "Remove spare.pem"]);
    assert.equal(await page.getByRole("button", { name: "Remove spare.pem", exact: true }).count(), 1, "the computed name; the table is hidden");
    // the gateway cannot read the saved configuration: also Remove of an unused file has aria-disabled and the reason
    assert.deepEqual(await page.$$eval("#pf [data-pfrm]", (bs) => bs.map((b) => [b.disabled, b.getAttribute("aria-disabled"), b.getAttribute("aria-describedby")])),
        Array(8).fill([false, "true", "pf-note"]), "the table and the phone list");
    assert.match(await page.textContent("#pf-note"), / The gateway cannot read the saved configuration, so it removes no file\.$/);
    await page.focus('#pf .pf-l [data-pfrep="spare.pem"]');
    await page.keyboard.press("Tab");
    assert.equal(await hasFocus('#pf .pf-l [data-pfrm="spare.pem"]'), true, "Tab reaches Remove in the phone list");
    await page.keyboard.press("Enter");
    assert.equal(await page.locator("#dlg[open]").count(), 0, "no dialog");
    assert.equal(await hasFocus('#pf .pf-l [data-pfrm="spare.pem"]'), true, "the focus stays");
});

test("the card Certificates lists the PEM files; Remove asks first and removes an unused file (#221, #330)", async () => {
    let files = FILES_SPARE();
    await openFiles({ files });
    assert.deepEqual(await pfRows(), [
        ["ca.pem", "CA certificate", "CN=ACME Plant Root CA", "2034-03-01", "MQTT · CA fileFirmware updates · CA file", "Replace Remove"],
        ["gw01.crt", "Certificate", "CN=gw01", "2030-01-01", "MQTT · Client certificate", "Replace Remove"],
        ["gw01.key", "Private key, EC P-256", "Agrees with gw01.crt", "—", "MQTT · Client key", "Replace Remove"],
        ["spare.pem", "CA certificate", "CN=New CA", "2035-01-01", "Not used", "Replace Remove"],
    ]);
    // #379: a file in use has aria-disabled (Tab reaches its Remove), not disabled
    assert.deepEqual(await page.$$eval("#pf .pf-t [data-pfrm]", (bs) => bs.map((b) => [b.disabled, b.getAttribute("aria-disabled")])),
        [[false, "true"], [false, "true"], [false, "true"], [false, null]]);
    assert.match(await page.textContent(PF), /4 files · 2\.6 KB/, "the count and the size of GET /api/files");
    const seen = await filesRoute(() => files, () => ({ status: 500, body: {} }));
    await page.click('#pf .pf-t [data-pfrm="spare.pem"]');
    await dialog("Remove spare.pem?");
    assert.equal(await page.textContent("#dlg .fact"), "CA certificate · CN=New CA · until 2035-01-01 · not used");
    await page.click("#dlg-no");
    assert.equal(seen.filter((x) => x.startsWith("DELETE")).length, 0, "Cancel sends nothing");
    files = { ...FILES0() };
    await page.click('#pf .pf-t [data-pfrm="spare.pem"]');
    await (await dialog("Remove spare.pem?")).click();
    await waitText("#pf-msg", /^spare\.pem removed\.$/);
    assert.ok(seen.includes("DELETE /api/files/spare.pem"));
    assert.equal((await pfRows()).length, 3);
    assert.ok(!(await opts(CA)).some(([v]) => v === "spare.pem"), "the file fields show the new list at once");
});

/** Click @p sel and choose the file @p name with the text @p text in the file chooser. */
async function choose(sel, name, text = PEM) {
    const fc = page.waitForEvent("filechooser");
    await page.click(sel);
    await (await fc).setFiles({ name, mimeType: "application/x-pem-file", buffer: Buffer.from(text) });
}
/** Choose @p name in the file picker @p id of the open dialog. */
const pick = (id, name, text) => choose(`#dlg [data-pick="${id}"]`, name, text);

test("Load a file… of the card Certificates examines the file first, then loads it (#221, #330)", async () => {
    await openFiles();
    let files = FILES0();
    const seen = await filesRoute(() => files, (q) => {
        const n = q.get("name");
        if (n === "ca.pem") return { status: 409, body: { error: "exists" } };
        if (q.get("key_name") === "bad.key") return { status: 400, body: { error: "the key does not agree with the certificate: the key is EC P-256" } };
        const fl = [{ ...newCa, name: n }].concat(q.get("key_name") ? [{ name: q.get("key_name"), kind: "key", key_type: "EC P-256" }] : []);
        if (q.get("dry_run") === "1") return { status: 200, body: { files: fl } };
        files = { ...files, files: [...files.files, ...fl], count: files.count + fl.length };
        return { status: 201, body: { files: fl } };
    });
    await page.click("#pf-load");
    await dialog("Load a file");
    assert.equal(await page.textContent("#dlg .fact"), "A CA file, or a client certificate with its key. PEM only.");
    assert.equal(await page.isDisabled("#dlg-ok"), true);
    await pick("f", "not.pem", "hello");
    await waitText("#pf-ex", /^Not loaded: the file is not PEM\./);
    assert.match(await page.textContent("#pf-ex"), /openssl x509 -inform der -in not\.pem -out not\.pem/);
    await pick("f", "ca.pem");
    assert.equal(await page.inputValue("#pf-n"), "not.pem", "the name of the first file stays");
    await page.fill("#pf-n", "ca.pem");
    await waitText("#pf-ex", /^Not loaded: a file with this name is in the gateway\./);
    await page.fill("#pf-n", "bad/name");
    await waitText("#pf-ex", /^Not loaded: the name is not correct\./);
    await page.fill("#pf-n", "plant-ca.pem");
    await waitText("#pf-ex", /^The gateway examined the file\.CA certificate · CN=New CA · until 2035-01-01A new file\./);
    assert.equal(await page.isDisabled("#dlg-ok"), false);
    assert.equal(await page.textContent("#dlg-ok"), "Load the file");
    // a certificate with its key: the name field of the key shows
    await pick("k", "bad.key", "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n");
    // the browser reads the chosen file before the dialog uses it
    await page.waitForFunction(() => document.getElementById("pf-kn").value === "bad.key");
    assert.equal(await page.isVisible("#pf-kf"), true);
    await waitText("#pf-ex", /^Not loaded: the key does not agree with the certificate\.The key is EC P-256$/);
    await page.fill("#pf-kn", "plant.key");
    await waitText("#pf-ex", /^The gateway examined the files\./);
    await page.click("#dlg-ok");
    await waitText("#pf-msg", /^plant-ca\.pem and plant\.key loaded\. Select it in the card MQTT or Firmware updates, and save\.$/);
    assert.ok(seen.some((x) => x.startsWith("PUT /api/files?name=plant-ca.pem&key_name=plant.key") && !x.includes("dry_run")));
    assert.ok((await opts(CA)).some(([v]) => v === "plant-ca.pem"), "the file fields show the new file at once");
    assert.ok((await opts('[data-p="mqtt.tls.key_file"]')).some(([v]) => v === "plant.key"));
    await noChanges();
});

test("Replace of a file keeps its name; a certificate in use can come with its key (#221, #330)", async () => {
    await openFiles();
    const files = FILES0();
    const seen = await filesRoute(() => files, (q) => {
        const fl = [{ ...files.files[1], replaced: true, used_by: ["mqtt.tls.cert_file"] }].concat(q.get("key_name") ? [{ ...files.files[2], replaced: true }] : []);
        return { status: q.get("dry_run") === "1" ? 200 : 201, body: { files: fl } };
    });
    await page.click('#pf .pf-t [data-pfrep="gw01.crt"]');
    await dialog("Replace gw01.crt");
    assert.equal(await page.textContent("#dlg .fact"), "MQTT · Client certificate · now CN=gw01 · until 2030-01-01");
    assert.equal(await page.textContent("#pn-k"), "No file: keep gw01.key");
    await pick("f", "new.crt");
    await waitText("#pf-ex", /^The gateway examined the file\./);
    assert.equal(await page.textContent("#pf-names"), "The name stays gw01.crt. The MQTT connection uses the new file after the next restart.");
    await pick("k", "new.key", "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n");
    await waitText("#dlg-t", /^Replace gw01\.crt and gw01\.key$/);
    assert.equal(await page.textContent("#dlg-ok"), "Replace the files");
    assert.equal(await page.textContent("#pf-names"), "The names stay gw01.crt and gw01.key. The MQTT connection uses the new files after the next restart.");
    await waitText("#pf-ex", /^The gateway examined the files\./);
    await page.click("#dlg-ok");
    await waitText("#pf-msg", /^gw01\.crt and gw01\.key replaced\. MQTT uses the new file after the next restart \(Save and restart, or Restart\)\.$/);
    assert.ok(seen.some((x) => x === "PUT /api/files?name=gw01.crt&key_name=gw01.key&replace=1"));
});

/** Answer the writes of the HTTPS certificate with @p ans[route] = {status, body}. */
async function certRoute(ans, get) {
    const seen = [];
    await page.route("**/api/web/certificate**", async (r) => {
        const u = new URL(r.request().url()), m = r.request().method(), k = `${m} ${u.pathname}${u.search}`;
        seen.push(k);
        if (m === "GET") return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(get()) });
        const a = ans[k] ?? { status: 500, body: { error: "no" } };
        return r.fulfill({ status: a.status, contentType: "application/json", body: JSON.stringify(a.body) });
    });
    return seen;
}

test("the HTTPS certificate: a new self-signed certificate, Discard and Restart now ask first or send (#205, #330)", async () => {
    await openFiles();
    let w = WCERT0();
    const pend = { subject: "CN=gw01", issuer: "CN=gw01", self_signed: true, not_after: "2099-12-31" };
    const seen = await certRoute({
        "POST /api/web/certificate/new": { status: 201, body: { ok: true } },
        "DELETE /api/web/certificate/pending": { status: 200, body: { ok: true } },
    }, () => w);
    assert.match(await page.textContent("#wc"), /SourceSelf-signed by the gateway \(first boot\)SubjectCN=gw01, O=RS485 Sparkplug gatewaySANsDNS:gw01\.local, DNS:gw01Valid until2099-12-31KeyEC P-384SHA-256A7:3C:15/);
    await page.click("#wc-new");
    await dialog("Make a new self-signed certificate?");
    assert.equal(await page.textContent("#dlg .fact"), "Now: CN=gw01 · self-signed · until 2099-12-31");
    await page.click("#dlg-no");
    assert.deepEqual(seen.filter((x) => !x.startsWith("GET")), []);
    w = { ...w, pending: pend };
    await page.click("#wc-new");
    await (await dialog("Make a new self-signed certificate?")).click();
    await waitText("#wc-msg", /^A new self-signed certificate waits for the restart\.$/);
    assert.match(await page.textContent("#wc .pend"), /^A new certificate waits for the restart\.CN=gw01 · self-signed · until 2099-12-31Until the restart, this page uses the certificate below\./);
    await page.click("#wc-rst");
    await dialog("Restart the gateway?");
    await page.click("#dlg-no");
    w = { ...w, pending: null };
    await page.click("#wc-dis");
    await waitText("#wc-msg", /^The new certificate is discarded\. The gateway keeps the current certificate\.$/);
    assert.equal(await page.locator("#wc .pend").count(), 0);
    assert.deepEqual(seen.filter((x) => !x.startsWith("GET")), ["POST /api/web/certificate/new", "DELETE /api/web/certificate/pending"]);
});

test("Load a certificate… examines the certificate and its key first, then loads them (#205, #330)", async () => {
    await openFiles();
    let w = WCERT0();
    const e = { subject: "CN=gw01, O=ACME", issuer: "CN=ACME CA, O=ACME", chain: 2, not_after: "2027-06-30", sans: "DNS:gw01.local,DNS:gw01", hostname_in_sans: true };
    const seen = await certRoute({
        "PUT /api/web/certificate?dry_run=1": { status: 200, body: { certificate: e } },
        "PUT /api/web/certificate": { status: 201, body: { ok: true } },
    }, () => w);
    await page.click("#wc-load");
    await dialog("Load the HTTPS certificate of the plant");
    assert.equal(await page.textContent("#dlg .fact"), "Now: self-signed · CN=gw01 · until 2099-12-31");
    await pick("c", "gw01.crt");
    assert.equal(await page.isDisabled("#dlg-ok"), true, "the key is still missing");
    await pick("k", "gw01.key", "x".repeat(4000));
    await waitText("#wc-ex", /^Not loaded: gw01\.key has 4000 bytes\./);
    await pick("k", "gw01.key", "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n");
    await waitText("#wc-ex", /^The gateway examined the files\.CN=gw01, O=ACMEIssuer CN=ACME CA · chain of 2 certificates · until 2027-06-30DNS:gw01\.local, DNS:gw01The key agrees with the certificate\.$/);
    w = { ...w, pending: { ...e, self_signed: false } };
    await page.click("#dlg-ok");
    await waitText("#wc-msg", /^The certificate of the plant waits for the restart\.$/);
    assert.match(await page.textContent("#wc .pend"), /issuer CN=ACME CA · until 2027-06-30/);
    assert.deepEqual(seen.filter((x) => x.startsWith("PUT")), ["PUT /api/web/certificate?dry_run=1", "PUT /api/web/certificate"]);
});

test("the file fields keep a stored file name that is not in the gateway, and a value of a wrong type (A1, #330)", async () => {
    await openFiles({ config: fullWith((d) => { d.mqtt.tls.ca_file = "gone.pem"; d.mqtt.tls.cert_file = 5; }) });
    assert.deepEqual((await opts(CA)).at(-1), ["gone.pem", "gone.pem (not in the gateway)", true]);
    await noChanges();
    await tab("json");
    const j = await rawJson();
    assert.deepEqual([j.mqtt.tls.ca_file, j.mqtt.tls.cert_file], ["gone.pem", 5]);
});

/* #330: more behaviour of the file fields and the card Certificates: summaries, loads that end in
 * another tab, errors, dialogs and the focus */
const CSUM = '.card.cc[data-cc="certs"] > h2.ch > .tsum', OSUM = '.card.cc[data-cc="ota"] > h2.ch > .tsum';
const KEYPEM = "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n";
const withNew = (n) => ({ ...FILES0(), files: [...FILES0().files, { ...newCa, name: n }], count: 4 });
test("the summary of the card Certificates follows a load, a removal, a new and a discarded certificate (#330)", async () => {
    await openFiles();
    assert.equal(await page.textContent(CSUM), "HTTPS self-signed · 3 PEM files · first expiry 2030-01-01");
    let files = FILES0();
    await filesRoute(() => files, (q) => {
        const fl = [{ ...newCa, name: q.get("name"), certs: [{ subject: "CN=New CA", not_after: "2028-05-05", ca: true }] }];
        if (q.get("dry_run") !== "1") files = { ...files, files: [...files.files, ...fl], count: 4 };
        return { status: q.get("dry_run") === "1" ? 200 : 201, body: { files: fl } };
    });
    await page.click("#pf-load");
    await dialog("Load a file");
    await pick("f", "n.pem");
    await waitText("#pf-ex", /^The gateway examined the file\./);
    await page.click("#dlg-ok");
    await waitText("#pf-msg", /loaded\./);
    await waitText(CSUM, /^HTTPS self-signed · 4 PEM files · first expiry 2028-05-05$/, "attached");
    files = FILES0();
    await page.click('#pf .pf-t [data-pfrm="n.pem"]');
    await (await dialog("Remove n.pem?")).click();
    await waitText("#pf-msg", /removed\./);
    await waitText(CSUM, /^HTTPS self-signed · 3 PEM files · first expiry 2030-01-01$/, "attached");
    let w = WCERT0();
    await certRoute({ "POST /api/web/certificate/new": { status: 201, body: {} }, "DELETE /api/web/certificate/pending": { status: 200, body: {} } }, () => w);
    w = { ...w, pending: { subject: "CN=gw01", issuer: "CN=gw01", self_signed: true, not_after: "2099-12-31" } };
    await page.click("#wc-new");
    await (await dialog("Make a new self-signed certificate?")).click();
    await waitText(CSUM, /^HTTPS self-signed \(new one waits for the restart\) · 3 PEM files/, "attached");
    w = { ...w, pending: null };
    await page.click("#wc-dis");
    await waitText(CSUM, /^HTTPS self-signed · 3 PEM files/, "attached");
});

test("the summary of the card Certificates after Load a file… of a file field (#330)", async () => {
    await openFiles();
    let files = FILES0();
    await filesRoute(() => files, (q) => { files = withNew(q.get("name")); return { status: 201, body: { file: { ...newCa, name: q.get("name") } } }; });
    await choose('[data-load="ota.ca_file"]', "new-ca.pem");
    await waitText("#ota-msg", /shows it/);
    await waitText(CSUM, /^HTTPS self-signed · 4 PEM files · first expiry 2030-01-01$/, "attached");
    await waitText(OSUM, /^Update from MQTT: on · CA new-ca\.pem$/, "attached");
});

/* #427: an answer of the upload after the debounce of the last click (150 ms): the summary of the
   closed card shows the new file all the same. Without the fix of #427 this test fails */
test("the summary of a closed card shows the file of Load a file… of a field after a late answer (#427)", async () => {
    await openFiles();
    let files = FILES0();
    const h = deferred();
    await filesRoute(() => files, async (q) => { await h.p; files = withNew(q.get("name")); return { status: 201, body: { file: { ...newCa, name: q.get("name") } } }; });
    // evidence of the debounce: each input, change or click empties the summary first (capture);
    // before the answer only the debounce of the last event draws it again, with the earlier file
    await page.evaluate((s) => ["input", "change", "click"].forEach((t) => document.addEventListener(t, () => { document.querySelector(s).textContent = ""; }, true)), OSUM);
    try {
        await choose('[data-load="ota.ca_file"]', "new-ca.pem");
        await waitText(OSUM, /^Update from MQTT: on · CA ca\.pem$/, "attached");
    } finally { h.release(); }
    await waitText("#ota-msg", /shows it/);
    await waitText(OSUM, /^Update from MQTT: on · CA new-ca\.pem$/, "attached");
});

test("a field load that ends in the JSON tab writes the key into the JSON text and keeps the other edits (#330)", async () => {
    await openFiles();
    let files = FILES0();
    const h = deferred();
    await filesRoute(() => files, async (q) => { await h.p; files = withNew(q.get("name")); return { status: 201, body: { file: { ...newCa, name: q.get("name") } } }; });
    await choose('[data-load="mqtt.tls.ca_file"]', "new-ca.pem");
    await waitText("#tls-msg", /^Loading new-ca\.pem…$/, "attached");
    await tab("json");
    const j = await rawJson();
    j.gateway.name = "GWX";
    await page.fill("#raw", JSON.stringify(j, null, 2));
    h.release();
    await page.waitForFunction(() => { try { return JSON.parse(document.getElementById("raw").value).mqtt.tls.ca_file === "new-ca.pem"; } catch { return false; } });
    const k = await rawJson();
    assert.deepEqual([k.mqtt.tls.ca_file, k.gateway.name], ["new-ca.pem", "GWX"]);
    assert.equal(await page.textContent("#tls-msg"), "new-ca.pem is in the gateway. The field CA file shows it. Select Save and restart to use it.");
    await waitText("#b-chg", /^2 changes, not saved$/);
    await tab("config");
    assert.equal(await page.inputValue(CA), "new-ca.pem");
    assert.equal(await page.inputValue('[data-p="gateway.name"]'), "GWX");
    assert.equal(await page.textContent('[id="fi-mqtt.tls.ca_file"]'), "CN=New CA · until 2035-01-01");
});

test("a field load that ends while the JSON text is not valid: the file is in the gateway, the text stays (#330)", async () => {
    await openFiles();
    let files = FILES0();
    const h = deferred();
    await filesRoute(() => files, async (q) => { await h.p; files = withNew(q.get("name")); return { status: 201, body: { file: { ...newCa, name: q.get("name") } } }; });
    await choose('[data-load="mqtt.tls.ca_file"]', "new-ca.pem");
    await waitText("#tls-msg", /^Loading/, "attached");
    await tab("json");
    await page.fill("#raw", "{ not json");
    h.release();
    await waitText("#tls-msg", /^new-ca\.pem is in the gateway\. The JSON is not valid: write "new-ca\.pem" into mqtt\.tls\.ca_file yourself\.$/, "attached");
    assert.equal(await page.getAttribute("#tls-msg", "class"), "warn");
    assert.equal(await page.inputValue("#raw"), "{ not json");
});

test("a field load that ends in the Status tab sets the key; the form shows it and the bar counts it (#330)", async () => {
    await openFiles();
    let files = FILES0();
    const h = deferred();
    await filesRoute(() => files, async (q) => { await h.p; files = withNew(q.get("name")); return { status: 201, body: { file: { ...newCa, name: q.get("name") } } }; });
    await choose('[data-load="ota.ca_file"]', "new-ca.pem");
    await waitText("#ota-msg", /^Loading/);
    await tab("status");
    h.release();
    await waitText("#ota-msg", /shows it/, "attached");
    await tab("config");
    await page.waitForFunction(() => [...document.querySelectorAll('[data-p="ota.ca_file"] option')].some((o) => o.value === "new-ca.pem"));
    assert.equal(await page.inputValue(OCA), "new-ca.pem");
    await waitText("#b-chg", /^1 change, not saved$/);
    await tab("json");
    assert.equal((await rawJson()).ota.ca_file, "new-ca.pem");
});

test("a field load: the error of the gateway and no answer (#330)", async () => {
    await openFiles();
    await filesRoute(() => FILES0(), () => ({ status: 500, body: { error: "the file system is full" } }));
    await choose('[data-load="mqtt.tls.cert_file"]', "c.pem");
    await waitText("#tls-msg", /^c\.pem is not loaded \(500\): the file system is full$/, "attached");
    assert.equal(await page.getAttribute("#tls-msg", "class"), "bad");
    await page.unroute("**/api/files**");
    await page.route("**/api/files**", (r) => (r.request().method() === "PUT" ? r.abort() : r.continue()));
    await choose('[data-load="mqtt.tls.cert_file"]', "d.pem");
    await waitText("#tls-msg", /^d\.pem is not loaded \(0\): no answer from the gateway \(/, "attached");
    assert.equal(await page.inputValue('[data-p="mqtt.tls.cert_file"]'), "gw01.crt");
    await noChanges();
});

test("Cancel and Esc of the load dialogs send no load; the next dialog starts empty (#330)", async () => {
    await openFiles();
    const seen = await filesRoute(() => FILES0(), (q) => ({ status: q.get("dry_run") === "1" ? 200 : 201, body: { files: [{ ...newCa, name: q.get("name") }] } }));
    await page.click("#pf-load");
    await dialog("Load a file");
    assert.equal(await page.evaluate(() => document.activeElement.id), "dlg-no", "the focus is on Cancel");
    await pick("f", "a.pem");
    await waitText("#pf-ex", /^The gateway examined the file\./);
    await page.keyboard.press("Escape");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => document.activeElement.id), "pf-load", "the focus goes back to the button");
    await page.click("#pf-load");
    await dialog("Load a file");
    assert.deepEqual([await page.inputValue("#pf-n"), await page.textContent("#pn-f"), await page.textContent("#pf-ex"), await page.isDisabled("#dlg-ok"), await page.$eval("#pf-kf", (e) => e.classList.contains("hidden"))],
        ["", "No file", "", true, true]);
    await page.click("#dlg-no");
    // Replace: Cancel
    await page.click('#pf .pf-t [data-pfrep="gw01.crt"]');
    await dialog("Replace gw01.crt");
    await pick("k", "k.key", KEYPEM);
    await pick("f", "n.crt");
    await waitText("#dlg-t", /^Replace gw01\.crt and gw01\.key$/);
    await page.click("#dlg-no");
    await page.click('#pf .pf-t [data-pfrep="gw01.crt"]');
    await dialog("Replace gw01.crt");
    assert.deepEqual([await page.textContent("#dlg-ok"), await page.textContent("#pn-k"), await page.textContent("#pn-f")], ["Replace the file", "No file: keep gw01.key", "No file"]);
    await page.keyboard.press("Escape");
    assert.deepEqual(seen.filter((x) => x.startsWith("PUT") && !x.includes("dry_run")), [], "no load");
    // the HTTPS certificate: Esc, then a clean dialog
    const cs = await certRoute({ "PUT /api/web/certificate?dry_run=1": { status: 200, body: { certificate: { subject: "CN=x", issuer: "CN=y", chain: 1, not_after: "2030-01-01", sans: "DNS:gw01.local", hostname_in_sans: true } } } }, () => WCERT0());
    await page.click("#wc-load");
    await dialog("Load the HTTPS certificate of the plant");
    await pick("c", "c.crt");
    await pick("k", "c.key", KEYPEM);
    await waitText("#wc-ex", /^The gateway examined the files\./);
    await page.keyboard.press("Escape");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    await page.click("#wc-load");
    await dialog("Load the HTTPS certificate of the plant");
    assert.deepEqual([await page.textContent("#pn-c"), await page.textContent("#pn-k"), await page.textContent("#wc-ex"), await page.isDisabled("#dlg-ok")], ["No file", "No file", "", true]);
    await page.click("#dlg-no");
    assert.deepEqual(cs.filter((x) => x === "PUT /api/web/certificate"), []);
});

test("a dialog after a load dialog shows only its own content (#330)", async () => {
    const files = { ...FILES0(), files: [...FILES0().files, { ...newCa, name: "spare.pem" }], count: 4 };
    await openFiles({ files });
    await filesRoute(() => files, () => ({ status: 200, body: { files: [newCa] } }));
    await page.click("#pf-load");
    await dialog("Load a file");
    await pick("f", "a.pem");
    await waitText("#pf-ex", /^The gateway examined the file\./);
    await page.click("#dlg-no");
    await page.click('#pf .pf-t [data-pfrm="spare.pem"]');
    await dialog("Remove spare.pem?");
    assert.equal(await page.textContent("#dlg-b"), "CA certificate · CN=New CA · until 2035-01-01 · not usedThe gateway deletes the file from its flash. You cannot get it back from the gateway.");
    assert.deepEqual([await page.textContent("#dlg-ok"), await page.isDisabled("#dlg-ok")], ["Remove the file", false]);
    await page.click("#dlg-no");
    // a confirmation of the page (Restart of the Status tab) after a load dialog
    await page.click("#wc-load");
    await dialog("Load the HTTPS certificate of the plant");
    await page.click("#dlg-no");
    await page.click("#wc-new");
    await dialog("Make a new self-signed certificate?");
    assert.equal(await page.locator("#dlg-b [data-pick], #dlg-b #wc-ex, #dlg-b .cl").count(), 0);
    assert.equal(await page.isDisabled("#dlg-ok"), false);
    await page.click("#dlg-no");
    await tab("status");
    await page.click("#rr-restart");
    await dialog("Restart the gateway?");
    assert.equal(await page.textContent("#dlg-b"), "The gateway disconnects from MQTT, stops the polling and starts again. This page shows the state again after the restart.");
    await page.click("#dlg-no");
});

test("an error of a file select from the validation shows at the select with its attributes; a field load (#330)", async () => {
    await openFiles();
    await page.selectOption('[data-p="mqtt.tls.cert_file"]', "");
    assert.equal(await check(), false);
    const s = '[data-p="mqtt.tls.cert_file"]';
    await page.locator(`${s} + .ferr`).waitFor();
    const a = await page.$eval(s, (e) => [e.getAttribute("aria-invalid"), e.classList.contains("err"), document.getElementById(e.getAttribute("aria-describedby"))?.textContent]);
    assert.deepEqual(a, ["true", true, "Set cert_file and key_file together (mutual TLS)"]);
    assert.match(await page.textContent("#msg"), /^1 error: MQTT · Client certificate/);
    assert.equal(await page.textContent('.card.cc[data-cc="mqtt"] > h2.ch > .ebadge'), "1 error");
});

test("an error of a file key sent from the JSON tab shows at its select (#330)", async () => {
    await openFiles();
    await validateWith((d) => { delete d.mqtt.tls.key_file; });
    const s = '[data-p="mqtt.tls.key_file"]';
    await page.locator(`${s} + .ferr`).waitFor();
    assert.deepEqual(await page.$eval(s, (e) => [e.value, e.getAttribute("aria-invalid"), document.getElementById(e.getAttribute("aria-describedby")).textContent]), ["", "true", "Set cert_file and key_file together (mutual TLS)"]);
    assert.match(await page.textContent("#msg"), /^1 error: MQTT · Client key/);
});

test("an error at a file select after the field load of another file field (#330)", async () => {
    await openFiles();
    let files = FILES0();
    await filesRoute(() => files, (q) => { files = withNew(q.get("name")); return { status: 201, body: { file: { ...newCa, name: q.get("name") }, files: [{ ...newCa, name: q.get("name") }] } }; });
    await page.selectOption('[data-p="mqtt.tls.cert_file"]', "");
    assert.equal(await check(), false);
    await page.locator('[data-p="mqtt.tls.cert_file"] + .ferr').waitFor();
    await choose('[data-load="mqtt.tls.ca_file"]', "new-ca.pem");
    await waitText("#tls-msg", /shows it/, "attached");
    // the error stays at its select until the next check, as at the other fields
    assert.equal(await page.locator("#f-tls .ferr").count(), 1);
    assert.equal(await page.textContent('.card.cc[data-cc="mqtt"] > h2.ch > .ebadge'), "1 error");
});

test("the empty option of ota.ca_file: TLS on after the CA, and the CA after TLS on (#330)", async () => {
    await openFiles({ config: fullWith((d) => { d.mqtt.tls.enabled = false; delete d.mqtt.tls.ca_file; delete d.mqtt.tls.cert_file; delete d.mqtt.tls.key_file; }) });
    assert.equal((await opts(OCA))[0][1], "(empty: the public root CAs)");
    await page.selectOption(CA, "ca.pem");
    assert.equal((await opts(OCA))[0][1], "(empty: the public root CAs)");
    await page.check('[data-p="mqtt.tls.enabled"]');
    assert.equal((await opts(OCA))[0][1], "(empty: the MQTT CA file, ca.pem)");
    await page.selectOption(CA, "gw01.crt");
    assert.equal((await opts(OCA))[0][1], "(empty: the MQTT CA file, gw01.crt)");
    await editJson((j) => { j.mqtt.tls.enabled = false; });
    assert.equal((await opts(OCA))[0][1], "(empty: the public root CAs)");
    await page.click("#b-disc");
    await page.locator("#dlg[open]").waitFor();
    await page.click("#dlg-ok");
    await noChanges();
    assert.equal((await opts(OCA))[0][1], "(empty: the public root CAs)");
    assert.equal(await page.inputValue(CA), "");
});

test("Load a certificate…: the key does not agree, too large, not PEM, and an error at the final load (#330)", async () => {
    await openFiles();
    const seen = await certRoute({
        "PUT /api/web/certificate?dry_run=1": { status: 400, body: { error: "the key does not agree with the certificate CN=gw01, O=ACME" } },
        "PUT /api/web/certificate": { status: 500, body: { error: "NVS is full" } },
    }, () => WCERT0());
    await page.click("#wc-load");
    await dialog("Load the HTTPS certificate of the plant");
    await pick("c", "big.crt", "-----BEGIN CERTIFICATE-----\n" + "x".repeat(4000));
    await pick("k", "gw01.key", KEYPEM);
    await waitText("#wc-ex", /^Not loaded: big\.crt has \d+ bytes\.The gateway keeps 3999 bytes at most for the certificate with its chain, and for the key\.$/);
    await pick("c", "der.crt", "0\x82\x01");
    await waitText("#wc-ex", /^Not loaded: the file is not PEM\./);
    await pick("c", "gw01.crt");
    await waitText("#wc-ex", /^Not loaded: the key does not agree with the certificate\.[Gg]w01\.key is not the key of CN=gw01, O=ACME\. Choose the key that the plant CA sent with this certificate\.$/);
    assert.equal(await page.isDisabled("#dlg-ok"), true);
    await page.unroute("**/api/web/certificate**");
    const seen2 = await certRoute({
        "PUT /api/web/certificate?dry_run=1": { status: 200, body: { certificate: { subject: "CN=gw01", issuer: "CN=CA", chain: 1, not_after: "2030-01-01", sans: "", hostname_in_sans: false } } },
        "PUT /api/web/certificate": { status: 500, body: { error: "NVS is full" } },
    }, () => WCERT0());
    await pick("k", "gw01b.key", KEYPEM);
    await waitText("#wc-ex", /^The gateway examined the files\.CN=gw01Issuer CN=CA · chain of 1 certificate · until 2030-01-01no SANsThe key agrees with the certificate\.The SANs do not contain the hostname gw01\.$/);
    await page.click("#dlg-ok");
    await waitText("#wc-ex", /^Not loaded: NVS is full$/);
    assert.equal(await page.locator("#dlg[open]").count(), 1, "the dialog stays open");
    assert.equal(await page.isDisabled("#dlg-ok"), false, "OK can try again");
    assert.equal(await page.textContent("#wc-msg"), "");
    await page.click("#dlg-no");
    assert.ok(seen.length >= 1 && seen2.includes("PUT /api/web/certificate"));
});

test("Load a file… of the card: an error at the final load keeps the dialog open; Remove gets 409 (#330)", async () => {
    const files = { ...FILES0(), files: [...FILES0().files, { ...newCa, name: "spare.pem" }], count: 4 };
    await openFiles({ files });
    await page.route("**/api/files**", async (r) => {
        const u = new URL(r.request().url()), m = r.request().method();
        if (m === "GET") return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(files) });
        if (m === "DELETE") return r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "the saved configuration uses the file" }) });
        const dry = u.searchParams.get("dry_run") === "1";
        return r.fulfill({ status: dry ? 200 : 507, contentType: "application/json", body: JSON.stringify(dry ? { files: [newCa] } : { error: "no space" }) });
    });
    await page.click("#pf-load");
    await dialog("Load a file");
    await pick("f", "a.pem");
    await waitText("#pf-ex", /^The gateway examined the file\./);
    await page.click("#dlg-ok");
    await waitText("#pf-ex", /^Not loaded: no space$/);
    assert.equal(await page.locator("#dlg[open]").count(), 1);
    assert.equal(await page.isDisabled("#dlg-ok"), false);
    await page.click("#dlg-no");
    assert.equal(await page.textContent("#pf-msg"), "");
    await page.click('#pf .pf-t [data-pfrm="spare.pem"]');
    await (await dialog("Remove spare.pem?")).click();
    await waitText("#pf-msg", /^spare\.pem is not removed \(409\): the saved configuration uses the file$/);
    assert.equal(await page.getAttribute("#pf-msg", "class"), "bad");
});

test("the card shows each certificate of a CA file for a migration (18 certificates), also at 390 px (#443)", async () => {
    const f0 = FILES0();
    // the old CA, 16 intermediate CAs and the new CA; the soonest expiry is not in the first four,
    // and the long subjects wrap in the column Subject
    const long = (i) => `CN=ACME Plant Issuing Certification Authority ${i + 1}, OU=Operational Technology, O=ACME Corporation, C=DE`;
    const certs = Array.from({ length: 18 }, (_, i) => ({ subject: i % 3 === 1 ? long(i) : `CN=ACME CA ${i + 1}, O=ACME`, not_after: i === 16 ? "2027-01-10" : i === 4 ? "2026-01-01" : "2035-01-01", ca: true }));
    const big = { name: "migration.pem", size: 32768, kind: "certificates", count: 18, certs, used_by: [] };
    await openFiles({ files: { ...f0, files: [...f0.files, big], count: 4 } });
    const row = (await pfRows()).find((r) => r[0] === "migration.pem");
    assert.equal(row[1], "18 CA certificates");
    for (const c of certs) assert.ok(row[2].includes(c.subject), c.subject);
    // option 1b of the product owner: one line for each certificate, its date on the first line of
    // its subject (a wrapped subject moves no date), each date under the header Valid until, the
    // first line of each cell at the top of the row; the colour of an expiry on its date
    const geo = await page.evaluate(() => {
        const tr = [...document.querySelectorAll("#pf .pf-t tr")].find((r) => r.cells[0].textContent === "migration.pem");
        const th = [...document.querySelectorAll("#pf .pf-t th")].find((h) => h.textContent === "Valid until");
        const pad = parseFloat(getComputedStyle(th).paddingLeft);
        const lines = [...tr.querySelectorAll(".cr")].map((cr) => {
            const [s, d] = cr.children, sr = s.getClientRects(), dr = d.getBoundingClientRect();
            return { sTop: sr[0].top, sLines: sr.length === 1 ? Math.round(s.getBoundingClientRect().height / parseFloat(getComputedStyle(s).lineHeight || 16)) : sr.length,
                     sBottom: s.getBoundingClientRect().bottom, dTop: dr.top, dLeft: dr.left, cls: d.querySelector("span") ? d.querySelector("span").className : "" };
        });
        const name = document.createRange();
        name.selectNodeContents(tr.cells[0]);
        return { lines, dateX: th.getBoundingClientRect().left + pad, nameTop: name.getClientRects()[0].top, cells: tr.cells.length };
    });
    assert.equal(geo.cells, 5, "one cell over Subject and Valid until");
    assert.equal(geo.lines.length, 18);
    assert.ok(geo.lines.some((l) => l.sLines > 1), "a long subject wraps");
    geo.lines.forEach((l, i) => {
        assert.ok(Math.abs(l.dTop - l.sTop) <= 3, `certificate ${i + 1}: date at ${l.dTop}, subject at ${l.sTop}`);
        assert.ok(Math.abs(l.dLeft - geo.dateX) <= 1, `certificate ${i + 1}: date at x ${l.dLeft}, header at ${geo.dateX}`);
        if (i > 0) assert.ok(l.sTop >= geo.lines[i - 1].sBottom - 1, `certificate ${i + 1} under certificate ${i}`);
    });
    assert.ok(Math.abs(geo.lines[0].sTop - geo.nameTop) <= 1, `the first subject (${geo.lines[0].sTop}) on the line of the file name (${geo.nameTop})`);
    assert.equal(geo.lines[4].cls, "bad");
    assert.equal(geo.lines[16].cls, "warn");
    assert.ok(row[3].includes("2027-01-10 (in 36 days)") || row[2].includes("2027-01-10 (in 36 days)"));
    // a file of one certificate keeps its two cells
    const one = await page.$$eval("#pf .pf-t tr", (rs) => rs.filter((r) => r.cells[0].textContent === "ca.pem").map((r) => [r.cells.length, r.className]));
    assert.deepEqual(one, [[6, ""]]);
    // the list of a phone: one line for each certificate, and no tab scrolls to the side
    await page.setViewportSize({ width: 390, height: 844 });
    const items = await page.$$eval("#pf .pf-l .fi", (fs) => fs.filter((f) => f.querySelector(".fn").textContent === "migration.pem").map((f) => [...f.querySelectorAll(":scope > .mut")].map((d) => d.textContent))[0]);
    assert.equal(items.length, 18);
    assert.equal(items[16], `${long(16)} · until 2027-01-10 (in 36 days)`);
    assert.ok((await pageWidth()) <= 390, `page width ${await pageWidth()}`);
});

test("Load a file… of the card is disabled at max_total_bytes (#443)", async () => {
    await openFiles({ files: { ...FILES0(), count: 12, total_bytes: 393216 } });
    assert.equal(await page.isDisabled("#pf-load"), true);
    assert.match(await page.textContent("#pf"), /12 files · 384\.0 KB/);
});

test("Load a file… of the card is disabled at max_files (#330)", async () => {
    await openFiles({ files: { ...FILES0(), count: 16, max_files: 16 } });
    assert.equal(await page.isDisabled("#pf-load"), true);
    assert.match(await page.textContent("#pf"), /16 files · 2\.6 KB/);
});

test("Load a file… of the card refuses a file too large and a bad key name (#330)", async () => {
    await openFiles();
    await filesRoute(() => FILES0(), (q) => (q.get("name") === "full.pem" ? { status: 507, body: { error: TOTAL_ERR } } : { status: 200, body: { files: [newCa] } }));
    await page.click("#pf-load");
    await dialog("Load a file");
    // #443: a file at the limit goes to the examination of the gateway
    const head = "-----BEGIN CERTIFICATE-----\n";
    await pick("f", "atmax.pem", head + "x".repeat(32768 - head.length));
    await waitText("#pf-ex", /^The gateway examined the file\./);
    // the total of the PEM files: the refusal of the gateway in the dialog
    await page.fill("#pf-n", "full.pem");
    await waitText("#pf-ex", new RegExp(`^Not loaded: ${TOTAL_ERR}$`));
    await pick("f", "big.pem", "-----BEGIN CERTIFICATE-----\n" + "x".repeat(32800));
    await waitText("#pf-ex", /^Not loaded: big\.pem has \d+ bytes\.The maximum is 32768 bytes\.$/);
    await pick("f", "a.pem");
    await pick("k", "a.key", KEYPEM);
    await page.waitForFunction(() => document.getElementById("pf-kn").value === "a.key");
    await page.fill("#pf-kn", ".hidden");
    await waitText("#pf-ex", /^Not loaded: the name is not correct\./);
    await page.fill("#pf-kn", "config.json");
    await waitText("#pf-ex", /^Not loaded: the name is not correct\./);
    await page.click("#dlg-no");
});

test("the facts of a file near its expiry: an expired certificate and one in 89 days, in a field and in the card (#330)", async () => {
    const f0 = FILES0();
    const files = { ...f0, files: [
        { ...f0.files[0], certs: [{ subject: "CN=ACME Plant Root CA", not_after: "2026-01-01", ca: true }] },
        { ...f0.files[1], certs: [{ subject: "CN=gw01", not_after: "2027-03-04", ca: false }] }, f0.files[2]] };
    await openFiles({ files, now: "2026-12-04T12:00:00Z" });
    const fact = (p) => page.$eval(`[id="fi-${p}"]`, (e) => [e.textContent, [...e.querySelectorAll(".bad,.warn")].map((x) => x.className)]);
    assert.deepEqual(await fact("mqtt.tls.ca_file"), ["CN=ACME Plant Root CA · until 2026-01-01 (expired)", ["bad"]]);
    await page.selectOption(CA, "gw01.crt");
    assert.deepEqual(await fact("mqtt.tls.ca_file"), ["CN=gw01 · until 2027-03-04 (in 89 days)", ["warn"]]);
    assert.deepEqual(await fact("mqtt.tls.cert_file"), ["CN=gw01 · until 2027-03-04 (in 89 days)", ["warn"]]);
    assert.deepEqual(await pfRows().then((r) => r.map((x) => x[3])), ["2026-01-01 (expired)", "2027-03-04 (in 89 days)", "—"]);
});

test("Discard after a field load: the select and its facts come back; the new file stays a choice (#330)", async () => {
    await openFiles();
    let files = FILES0();
    await filesRoute(() => files, (q) => { files = withNew(q.get("name")); return { status: 201, body: { file: { ...newCa, name: q.get("name") } } }; });
    await choose('[data-load="mqtt.tls.ca_file"]', "new-ca.pem");
    await waitText("#b-chg", /^1 change, not saved$/);
    await page.click("#b-disc");
    await (await dialog("Discard the 1 change?")).click();
    await noChanges();
    assert.equal(await page.inputValue(CA), "ca.pem");
    assert.equal(await page.textContent('[id="fi-mqtt.tls.ca_file"]'), "CN=ACME Plant Root CA · until 2034-03-01");
    assert.ok((await opts(CA)).some(([v]) => v === "new-ca.pem"));
    await page.selectOption(CA, "new-ca.pem");
    await waitText("#b-chg", /^1 change, not saved$/);
    await page.selectOption(CA, "ca.pem");
    await noChanges();
});

test("the focus after a field load and after a load in the card (#330)", async () => {
    await openFiles();
    let files = FILES0();
    await filesRoute(() => files, (q) => {
        if (q.get("dry_run") === "1") return { status: 200, body: { files: [{ ...newCa, name: q.get("name") }] } };
        files = withNew(q.get("name"));
        return { status: 201, body: { file: { ...newCa, name: q.get("name") }, files: [{ ...newCa, name: q.get("name") }] } };
    });
    await page.focus('[data-load="mqtt.tls.ca_file"]');
    await choose('[data-load="mqtt.tls.ca_file"]', "new-ca.pem");
    await waitText("#tls-msg", /shows it/, "attached");
    const f1 = await page.evaluate(() => document.activeElement.dataset.load || document.activeElement.tagName);
    await page.click("#pf-load");
    await dialog("Load a file");
    await pick("f", "b.pem");
    await waitText("#pf-ex", /^The gateway examined the file\./);
    await page.click("#dlg-ok");
    await waitText("#pf-msg", /loaded\./);
    const f2 = await page.evaluate(() => document.activeElement.id || document.activeElement.tagName);
    // record of the focus: [after a field load, after a load in the card]
    assert.deepEqual([f1, f2], ["mqtt.tls.ca_file", "pf-load"]);
});

/* Issue #331: the card Local I/O moves to Preact components. These tests examine the behaviour on
 * main (d4ed81f): the move must keep it. */
const LIO_SELS = ["#f-lio", "#lio-fastn", "#lio-di", "#lio-do", "#f-bz"];
const LIO_DOM = join(ROOT, "idf/test/web/fixtures/lio-card.json");
/** The control @p k (data-lio) of the channel @p i (from 0) of the table @p t ("di" or "do"). */
const lio = (t, i, k) => `#lio-${t} tr[data-i="${i}"] [data-lio="${k}"]`;
const LIO_SUM = '.card.cc[data-cc="lio"] > h2.ch > .tsum';
const LIO_DOCS = {
    full: () => undefined,
    none: () => fullWith((d) => { delete d.local_io; }),
    odd: () => fullWith((d) => {
        d.local_io.di[1] = { invert: "yes", debounce_ms: "20" };
        d.local_io.do_failsafe = ["off", 5, "hold"];
        d.local_io.do_pulse_ms = [0, "7", 500];
        d.local_io.rules = [{ di: "1", do: 1 }, { di: 3, do: 1 }, { di: 4, do: 2, mode: "bad" }, { di: 5, do: 9 }];
        d.local_io.fast_counters = [{ di: 1 }, { di: 2, glitch_ns: 500 }, { di: 3 }, { di: 4 }, { di: 5 }, { di: 3, glitch_ns: 7 }];
        d.local_io.run_hours = ["DI/1", "DO/8", "DI/9", 4, "DI/1"];
        d.local_io.buzzer = { alarms: ["mqtt_down", "x", 3] };
    }),
};
for (const [name, doc] of Object.entries(LIO_DOCS)) {
    test(`the card Local I/O keeps the DOM of main (${name}, #331)`, async () => {
        await open({ config: doc() });
        await tab("config");
        const got = await fieldDom(LIO_SELS, true);
        await noChanges();
        await sameDom(LIO_DOM, name, got, LIO_SELS);
    });
}

test("each control of Local I/O writes its key of the document (#331)", async () => {
    await open();
    await tab("config");
    await page.check(lio("di", 1, "inv"));
    await page.fill(lio("di", 1, "deb"), "50");
    await page.selectOption(lio("di", 3, "cnt"), "fast");
    await page.fill(lio("di", 3, "gl"), "2000");
    await page.check(lio("di", 4, "rh"));
    await page.selectOption(lio("do", 0, "rule"), "0");
    await page.uncheck(lio("do", 1, "rh"));
    await page.selectOption(lio("do", 2, "rule"), "5");
    await page.selectOption(lio("do", 2, "mode"), "toggle");
    await page.selectOption(lio("do", 3, "safe"), "hold");
    await page.fill(lio("do", 4, "pulse"), "100");
    await page.uncheck('[data-lio-al="config_error"]');
    await page.check('[data-lio-al="device_offline"]');
    await page.fill('[data-p="local_io.failsafe_s"]', "90");
    await waitText("#lio-fastn", /^Fast counters: 2 of 4 \(PCNT units\)$/, "attached");
    // the cells that depend on another cell
    assert.equal(await page.isVisible(lio("di", 3, "gl")), true, "the glitch filter of a fast counter");
    assert.equal(await page.isVisible(lio("do", 0, "mode")), false, "no mode without a rule");
    assert.equal(await page.isVisible(lio("do", 2, "mode")), true, "the mode of a rule");
    await tab("json");
    const want = structuredClone(exported().local_io);
    want.di[1] = { invert: true, debounce_ms: 50 };
    want.failsafe_s = 90;
    want.do_failsafe = ["off", "on", "off", "hold"];
    want.do_pulse_ms = [0, 0, 500, 0, 100];
    want.fast_counters = [{ di: 3, glitch_ns: 1000 }, { di: 4, glitch_ns: 2000 }];
    want.run_hours = ["DI/1", "DI/5"];
    want.rules = [{ di: 5, do: 3, mode: "toggle" }];
    want.buzzer.alarms = ["mqtt_down", "device_offline"];
    assert.deepEqual((await rawJson()).local_io, want);
    // the summary of the card
    await tab("config");
    await page.click('.card.cc[data-cc="lio"] > h2.ch > button.coll');
    await waitText(LIO_SUM, /^8 DI · 8 DO · 1 rule · 2 fast counters$/, "attached");
});

test("a change of Local I/O and its undo give no change (#331)", async () => {
    await open();
    await tab("config");
    await page.check(lio("di", 1, "inv"));
    await page.uncheck(lio("di", 1, "inv"));
    await page.selectOption(lio("di", 3, "cnt"), "fast");
    await page.selectOption(lio("di", 3, "cnt"), "deb");
    await page.selectOption(lio("do", 0, "rule"), "5");
    await page.selectOption(lio("do", 0, "rule"), "2");
    await page.selectOption(lio("do", 0, "mode"), "follow");
    await page.selectOption(lio("do", 0, "mode"), "invert");
    await page.check(lio("do", 4, "rh"));
    await page.uncheck(lio("do", 4, "rh"));
    await page.check('[data-lio-al="device_offline"]');
    await page.uncheck('[data-lio-al="device_offline"]');
    await page.fill(lio("do", 2, "pulse"), "1");
    await page.fill(lio("do", 2, "pulse"), "500");
    await noChanges();
    await tab("json");
    assert.deepEqual(await rawJson(), exported());
});

test("a second rule of a DO, a second fast counter of a DI and an unknown alarm stay (#331)", async () => {
    await open();
    await editJson((j) => {
        j.local_io.rules = [{ di: 2, do: 1, mode: "invert" }, { di: 3, do: 1 }];
        j.local_io.fast_counters = [{ di: 3, glitch_ns: 1000 }, { di: 3, glitch_ns: 500 }];
        j.local_io.buzzer.alarms = ["x", "mqtt_down"];
    });
    await page.selectOption(lio("do", 0, "mode"), "toggle");
    await page.fill(lio("di", 2, "gl"), "800");
    await page.uncheck('[data-lio-al="mqtt_down"]');
    await tab("json");
    let l = (await rawJson()).local_io;
    assert.deepEqual(l.rules, [{ di: 2, do: 1, mode: "toggle" }, { di: 3, do: 1 }]);
    assert.deepEqual(l.fast_counters, [{ di: 3, glitch_ns: 800 }, { di: 3, glitch_ns: 500 }]);
    assert.deepEqual(l.buzzer.alarms, ["x"]);
    // without its rule, the DO keeps the second one
    await tab("config");
    await page.selectOption(lio("do", 0, "rule"), "0");
    await page.selectOption(lio("di", 2, "cnt"), "deb");
    await tab("json");
    l = (await rawJson()).local_io;
    assert.deepEqual(l.rules, [{ di: 3, do: 1 }]);
    assert.deepEqual(l.fast_counters, [{ di: 3, glitch_ns: 500 }]);
});

test("a rule and a fast counter that the form adds get the error path of their item (#191, #331)", async () => {
    await open();
    await tab("config");
    await page.selectOption(lio("do", 2, "rule"), "5");
    await page.selectOption(lio("di", 5, "cnt"), "fast");
    await page.check(lio("do", 6, "rh"));
    await check();
    assert.equal(await page.getAttribute(lio("do", 2, "rule"), "data-perr"), "local_io.rules.1");
    assert.equal(await page.getAttribute(lio("do", 2, "mode"), "data-perr"), "local_io.rules.1.mode");
    assert.equal(await page.getAttribute(lio("di", 5, "cnt"), "data-perr"), "local_io.fast_counters.1");
    assert.equal(await page.getAttribute(lio("di", 5, "gl"), "data-perr"), "local_io.fast_counters.1.glitch_ns");
    assert.equal(await page.getAttribute(lio("do", 6, "rh"), "data-perr"), "local_io.run_hours.2");
    assert.equal(await page.getAttribute(lio("do", 0, "rule"), "data-perr"), "local_io.rules.0");
});

for (const [what, change, sel] of [
    ["a debounce out of range", (j) => { j.local_io.di[0].debounce_ms = 99999; }, lio("di", 0, "deb")],
    ["a pulse out of range", (j) => { j.local_io.do_pulse_ms[2] = 99999999; }, lio("do", 2, "pulse")],
    ["a mode of a rule that the parser refuses", (j) => { j.local_io.rules[0].mode = "bad"; }, lio("do", 0, "mode")],
    ["a glitch filter out of range", (j) => { j.local_io.fast_counters[0].glitch_ns = 99999999; }, lio("di", 2, "gl")],
    ["a fifth fast counter", (j) => { j.local_io.fast_counters = [1, 2, 3, 4, 5].map((di) => ({ di })); }, lio("di", 4, "cnt")],
    ["a safe state that the parser refuses", (j) => { j.local_io.do_failsafe[1] = "x"; }, lio("do", 1, "safe")],
]) {
    test(`${what} shows at its control in Local I/O (#191, #331)`, async () => {
        await open();
        await validateWith(change);
        await page.locator(`${sel} ~ .ferr`).waitFor();
        assert.equal(await page.getAttribute(sel, "aria-invalid"), "true");
        assert.match(await page.textContent("#msg"), /^1 error: Local I\/O · /);
    });
}

test("a typed text that is not a number in Local I/O shows an error at its field (#191, #331)", async () => {
    await open();
    await tab("config");
    await page.fill(lio("di", 0, "deb"), "abc");
    await check();
    await page.locator(`${lio("di", 0, "deb")} ~ .ferr`).waitFor();
    assert.equal(await page.inputValue(lio("di", 0, "deb")), "abc", "the field keeps the typed text");
});

const LIO_BADGE = '.card.cc[data-cc="lio"] > h2.ch > .ebadge';
/** The changes of the full configuration that the next tests make in the form, and their result. */
async function lioChanges() {
    await page.check(lio("di", 1, "inv"));
    await page.fill(lio("do", 2, "pulse"), "250");
    await page.check('[data-lio-al="device_offline"]');
    await page.check(lio("do", 3, "rh"));
}
function lioChanged() {
    const l = structuredClone(exported().local_io);
    l.di[1].invert = true;
    l.do_pulse_ms[2] = 250;
    l.buzzer.alarms.push("device_offline");
    l.run_hours.push("DO/4");
    return l;
}

test("the bar counts the changes of Local I/O (#290, #331)", async () => {
    await open();
    await tab("config");
    await lioChanges();
    await waitText("#b-chg", /^4 changes, not saved$/);
    await page.fill('[data-p="local_io.failsafe_s"]', "61");
    await waitText("#b-chg", /^5 changes, not saved$/);
    await page.uncheck(lio("di", 1, "inv"));
    await waitText("#b-chg", /^4 changes, not saved$/);
});

test("Save and restart sends the changes of Local I/O (#331)", async () => {
    await open();
    await tab("config");
    await lioChanges();
    await save();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    const want = exported();
    want.local_io = lioChanged();
    assert.deepEqual(saved(), want);
    assert.equal(mock.state.restarts, 1);
});

test("Discard draws the card Local I/O again from the saved document (#331)", async () => {
    await open();
    await tab("config");
    const before = await fieldDom(LIO_SELS, true);
    await lioChanges();
    await page.fill(lio("di", 0, "deb"), "abc");
    await page.selectOption(lio("di", 4, "cnt"), "fast");
    await page.selectOption(lio("do", 5, "rule"), "4");
    await waitText("#lio-fastn", /^Fast counters: 2 of 4 \(PCNT units\)$/, "attached");
    await waitText("#b-chg", /^\d+ changes, not saved$/);
    await discard();
    await noChanges();
    // each control, the hidden cells and the number of fast counters of the saved document
    assert.deepEqual(await fieldDom(LIO_SELS, true), before);
    // a change after Discard starts from the saved document
    await page.check(lio("do", 6, "rh"));
    await tab("json");
    const want = exported();
    want.local_io.run_hours.push("DO/7");
    assert.deepEqual(await rawJson(), want);
});

test("a typed text in Local I/O stays when another control changes; the next draw shows the document (#331)", async () => {
    const TYPED = [lio("di", 0, "deb"), lio("do", 4, "pulse"), lio("di", 2, "gl"), '[data-p="local_io.failsafe_s"]'];
    await open();
    await tab("config");
    await page.fill(lio("di", 0, "deb"), "05");
    await page.uncheck(lio("di", 0, "inv"));
    await page.fill(lio("do", 4, "pulse"), "0100");
    await page.selectOption(lio("do", 4, "rule"), "3");
    await page.fill(lio("di", 2, "gl"), "0900");
    await page.check(lio("di", 2, "rh"));
    await page.fill('[data-p="local_io.failsafe_s"]', "061");
    await page.check('[data-lio-al="device_offline"]');
    await page.check(lio("di", 1, "inv"));
    assert.deepEqual(await shownAll(TYPED),
        ["05", "0100", "0900", "061"], "the typed texts stay");
    await tab("json");
    const l = (await rawJson()).local_io;
    assert.deepEqual(l.di.slice(0, 2), [{ invert: false, debounce_ms: 5 }, { invert: true, debounce_ms: 20 }]);
    assert.deepEqual(l.do_pulse_ms, [0, 0, 500, 0, 100]);
    assert.deepEqual(l.rules, [{ di: 2, do: 1, mode: "invert" }, { di: 3, do: 5, mode: "follow" }]);
    assert.deepEqual(l.fast_counters, [{ di: 3, glitch_ns: 900 }]);
    assert.equal(l.failsafe_s, 61);
    await tab("config");
    assert.deepEqual(await shownAll(TYPED),
        ["5", "100", "900", "61"], "the values of the document after the JSON tab");
});

test("the fields of Local I/O and the table writes keep each other's values (#331)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="local_io.failsafe_s"]', "90");
    await page.fill('[data-p="local_io.counter_save_s"]', "");
    await page.fill('[data-p="local_io.buzzer.alarm_after_s"]', "45");
    await page.check(lio("di", 4, "inv"));
    await page.selectOption(lio("do", 2, "rule"), "6");
    await page.uncheck('[data-lio-al="config_error"]');
    await page.uncheck('[data-lio-al="mqtt_down"]');
    await tab("json");
    const want = structuredClone(exported().local_io);
    want.failsafe_s = 90;
    delete want.counter_save_s;
    want.buzzer = { alarm_after_s: 45 };
    want.di[4] = { invert: true };
    want.di[2] = want.di[3] = {};
    want.rules.push({ di: 6, do: 3, mode: "follow" });
    assert.deepEqual((await rawJson()).local_io, want);
    // without its last key, the buzzer object of the saved document stays
    await tab("config");
    await page.fill('[data-p="local_io.buzzer.alarm_after_s"]', "");
    await tab("json");
    assert.deepEqual((await rawJson()).local_io.buzzer, {});
});

test("a document without local_io: the form adds values and removes them, and no local_io stays (#331)", async () => {
    await open({ config: LIO_DOCS.none() });
    await tab("config");
    const add = async () => {
        await page.check(lio("di", 0, "inv"));
        await page.selectOption(lio("do", 0, "rule"), "2");
        await page.check('[data-lio-al="mqtt_down"]');
        await page.check(lio("do", 1, "rh"));
        await page.fill(lio("do", 2, "pulse"), "7");
    };
    const removeTable = async () => {
        await page.uncheck(lio("di", 0, "inv"));
        await page.selectOption(lio("do", 0, "rule"), "0");
        await page.uncheck('[data-lio-al="mqtt_down"]');
        await page.uncheck(lio("do", 1, "rh"));
        await page.fill(lio("do", 2, "pulse"), "0");
    };
    const fields = async (v) => {
        await page.fill('[data-p="local_io.failsafe_s"]', v);
        await page.fill('[data-p="local_io.buzzer.alarm_after_s"]', v);
    };
    // no draw of the form between the changes: the reference document stays without local_io.
    // The table goes first, then the fields
    await add();
    await fields("5");
    await waitText("#b-chg", /^1 change, not saved$/);
    await removeTable();
    await waitText("#b-chg", /^1 change, not saved$/);
    await fields("");
    await noChanges();
    await tab("json");
    assert.equal("local_io" in await rawJson(), false, "first the table: no empty local_io");
    // the fields go first, then the table
    await tab("config");
    await fields("5");
    await add();
    await fields("");
    await waitText("#b-chg", /^1 change, not saved$/);
    await removeTable();
    await noChanges();
    await tab("json");
    assert.equal("local_io" in await rawJson(), false, "first the fields: no empty local_io");
    // the values that the form adds
    await tab("config");
    await add();
    await fields("5");
    await tab("json");
    assert.deepEqual((await rawJson()).local_io, {
        di: [{ invert: true }], rules: [{ di: 2, do: 1, mode: "follow" }], run_hours: ["DO/2"], do_pulse_ms: [0, 0, 7],
        failsafe_s: 5, buzzer: { alarms: ["mqtt_down"], alarm_after_s: 5 },
    });
});

test("an empty pulse on a key that the document has becomes 0 (#331)", async () => {
    await open();
    await tab("config");
    await page.fill(lio("do", 2, "pulse"), "");
    await waitText("#b-chg", /^1 change, not saved$/);
    await tab("json");
    assert.deepEqual((await rawJson()).local_io.do_pulse_ms, [0, 0, 0]);
    await tab("config");
    assert.equal(await page.inputValue(lio("do", 2, "pulse")), "0");
});

// decision A1 of #310: a stored value of a wrong type stays when another control of its channel changes
test("a value that the parser refuses stays when another control of its channel changes (#331)", async () => {
    await open({ config: LIO_DOCS.odd() });
    await tab("config");
    await tab("json");
    const l0 = (await rawJson()).local_io;
    await tab("config");
    await page.check(lio("di", 1, "rh"));
    await page.selectOption(lio("do", 1, "rule"), "6");
    await page.selectOption(lio("do", 0, "mode"), "toggle");
    await page.selectOption(lio("do", 2, "safe"), "on");
    await tab("json");
    let l = (await rawJson()).local_io;
    const want = structuredClone(l0);
    want.run_hours.push("DI/2");
    want.rules[0] = { di: "1", do: 1, mode: "toggle" };
    want.rules[2] = { di: 6, do: 2, mode: "bad" };
    want.do_failsafe[2] = "on";
    assert.deepEqual(l, want);
    assert.deepEqual(l.di[1], { invert: "yes", debounce_ms: "20" }, "invert \"yes\" and debounce \"20\" stay");
    // a change of the control itself writes it, and the other value of the channel stays
    await tab("config");
    await page.fill(lio("di", 1, "deb"), "35");
    await page.fill(lio("do", 1, "pulse"), "8");
    await tab("json");
    l = (await rawJson()).local_io;
    assert.deepEqual(l.di[1], { invert: "yes", debounce_ms: 35 });
    assert.deepEqual([l.do_failsafe[1], l.do_pulse_ms[1]], [5, 8]);
    await tab("config");
    // #373: the checkbox of the text "yes" shows neither (indeterminate): a click sets it on, a second click off
    assert.deepEqual(await boxState(lio("di", 1, "inv")), [false, true]);
    await page.check(lio("di", 1, "inv"));
    await page.uncheck(lio("di", 1, "inv"));
    await tab("json");
    assert.deepEqual((await rawJson()).local_io.di[1], { invert: false, debounce_ms: 35 });
});

test("the option (invalid value) of Local I/O stays until the next draw, and a selection of it gives the value back (#167, #331)", async () => {
    await open();
    await editJson((j) => { j.local_io.do_failsafe[1] = 5; });
    const S = lio("do", 1, "safe");
    const shown = async () => (await opts(S)).map(([, t, on]) => [t, on]);
    await page.selectOption(S, "off");
    assert.deepEqual(await shown(), [["(invalid value)", false], ["off", true], ["on", false], ["hold", false]]);
    await page.selectOption(S, { label: "(invalid value)" });
    await tab("json");
    assert.equal((await rawJson()).local_io.do_failsafe[1], 5, "the stored value again");
    await tab("config");
    assert.deepEqual(await shown(), [["(invalid value)", true], ["off", false], ["on", false], ["hold", false]]);
    await page.selectOption(S, "on");
    await tab("json");
    assert.equal((await rawJson()).local_io.do_failsafe[1], "on");
    await tab("config");
    assert.deepEqual(await shown(), [["off", false], ["on", true], ["hold", false]], "no (invalid value) after the draw");
});

test("the summary of the closed card Local I/O follows the JSON tab and Discard (#222, #331)", async () => {
    await open();
    await tab("config");
    await page.click('.card.cc[data-cc="lio"] > h2.ch > button.coll');
    await waitText(LIO_SUM, /^8 DI · 8 DO · 1 rule · 1 fast counter$/, "attached");
    // a rule with an invalid DI counts; a rule with DI 0 is no rule
    await editJson((j) => {
        j.local_io.rules = [{ di: "1", do: 1 }, { di: 0, do: 2 }, { di: 3, do: 3 }, { di: 4, do: 4 }];
        j.local_io.fast_counters = [{ di: 1 }, { di: 2 }, { di: 5 }];
    });
    await waitText(LIO_SUM, /^8 DI · 8 DO · 3 rules · 3 fast counters$/, "attached");
    await discard();
    await noChanges();
    await waitText(LIO_SUM, /^8 DI · 8 DO · 1 rule · 1 fast counter$/, "attached");
});

/* #428 (decision of the product owner, 2026-12-06): when the form gives the saved document again, the
   results of the last check go: the note at the field, aria-invalid, the count of the card header and the
   message of the bar. While the form has changes, a note stays until the next check (#310) */
/** Open the page, and check a document with DI 1 · Debounce 99999 (saved: 30): its error shows at the
 *  field and in the header of Local I/O. Returns the selector of the field. */
async function lioDebError() {
    await open();
    await validateWith((j) => { j.local_io.di[0].debounce_ms = 99999; });
    const D = lio("di", 0, "deb");
    await page.locator(`${D} ~ .ferr`).waitFor();
    assert.equal(await page.textContent(LIO_BADGE), "1 error");
    return D;
}
test("the results of a check go when the form gives the saved document again (#428)", async () => {
    const D = await lioDebError();
    // a change that is not the saved value: the note stays (#310)
    await page.fill(D, "31");
    await waitText("#b-chg", /^1 change, not saved$/);
    assert.equal(await page.locator(`${D} ~ .ferr`).count(), 1, "a note stays while the form has changes");
    assert.equal(await page.getAttribute(D, "aria-invalid"), "true");
    // the saved value again (30): no change, so the bar closes and the results of the check go
    await page.fill(D, "30");
    await page.locator("#bar.hidden").waitFor({ state: "attached" });
    assert.equal(await page.locator("#tab-config .ferr").count(), 0, "no note of the check");
    assert.equal(await page.getAttribute(D, "aria-invalid"), null);
    assert.equal(await page.textContent(LIO_BADGE), "");
    assert.equal(await page.textContent("#msg"), "");
    // a later change and a check give the result of the new document only
    await page.fill(D, "99999");
    assert.equal(await check(), false);
    await page.locator(`${D} ~ .ferr`).waitFor();
    assert.equal(await page.textContent(LIO_BADGE), "1 error");
    // the saved value again, then the Status tab before the debounce (150 ms), in one task of the page,
    // and back: the results go too
    await page.$eval(D, (e) => {
        e.value = "30";
        e.dispatchEvent(new Event("input", { bubbles: true }));
        document.querySelector('nav button[data-tab="status"]').click();
    });
    await tab("config");
    await page.locator("#bar.hidden").waitFor({ state: "attached" });
    assert.deepEqual([await page.locator("#tab-config .ferr").count(), await page.getAttribute(D, "aria-invalid"), await page.textContent(LIO_BADGE), await page.textContent("#msg")],
        [0, null, "", ""], "after the Status tab");
});

test("the saved document typed again in the JSON tab removes an error in the header of its card (#428)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-close");
    // an error without a control: a static note after the header of Local I/O (q3 of #310), not a note of a component
    await validateWith((j) => { j.local_io.fast_counters[0].di = 9; });
    const H = '#tab-config .card.cc[data-cc="lio"] > h2.ch + .ferr';
    await page.locator(H).waitFor();
    assert.equal(await page.textContent(LIO_BADGE), "1 error");
    // the saved document again in the JSON tab: no change, so the bar closes and the results of the check go
    await tab("json");
    await page.fill("#raw", JSON.stringify(exported(), null, 2));
    await page.locator("#bar.hidden").waitFor({ state: "attached" });
    assert.deepEqual([await page.locator(H).count(), await page.locator("#tab-config .ferr").count(), await page.textContent(LIO_BADGE), await page.textContent("#msg")],
        [0, 0, "", ""], "in the JSON tab");
    await tab("config");
    assert.equal(await page.locator("#tab-config .ferr").count(), 0, "in the form");
});

test("the saved document again keeps the note of a wrong type and removes the error of the check (#373, #428)", async () => {
    await open({ config: fullWith((d) => { d.syslog.port = "514"; }) });
    await tab("config");
    const P = '[data-p="syslog.port"]';
    assert.deepEqual(await notesAt("syslog.port"), [["fwarn", NUM373("514")]], "the note of the draw");
    // a change of another key; the check refuses the stored text, and the error has the text of the note
    const K = '[data-p="mqtt.keepalive_s"]', k0 = await page.inputValue(K);
    await otherChange();
    assert.equal(await check(), false);
    await page.locator(`${P} ~ .ferr`).waitFor();
    assert.deepEqual(await notesAt("syslog.port"), [["ferr", NUM373("514")]], "the error of the check");
    // the saved value of the other key again: the error goes, and the note of the stored value shows again
    await page.fill(K, k0);
    await page.locator("#bar.hidden").waitFor({ state: "attached" });
    assert.deepEqual(await notesAt("syslog.port"), [["fwarn", NUM373("514")]], "the note of a wrong type stays");
    assert.equal(await page.getAttribute(P, "aria-invalid"), null);
    assert.equal(await page.getAttribute(P, "aria-describedby"), "tn-syslog.port");
});

/* #428, code review: the saved document again removes only the results of the check of the form, not
   the error of the SHA-256 field of the card Firmware (Status tab) */
test("the saved document again keeps the error of the SHA-256 field of the Status tab (#428)", async () => {
    await open();
    await page.click('#fw-card [data-src="file"]');
    await page.setInputFiles("#fw-file", { name: "gw.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(4096, 0xe9) });
    await page.fill("#fw-sha", "xyz");
    await page.click("#fw-go");
    await waitText("#fw-sha-e", /^Give 64 hexadecimal characters/);
    await tab("config");
    const D = lio("di", 0, "deb");
    await page.fill(D, "31");
    await waitText("#b-chg", /^1 change, not saved$/);
    await page.fill(D, "30");
    await page.locator("#bar.hidden").waitFor({ state: "attached" });
    await tab("status");
    assert.deepEqual([await page.$eval("#fw-sha", (e) => e.classList.contains("err")), await page.getAttribute("#fw-sha", "aria-invalid"), await page.getAttribute("#fw-sha", "aria-describedby")],
        [true, "true", "fw-sha-e"], "the error of the field stays");
    assert.match(await page.textContent("#fw-sha-e"), /^Give 64 hexadecimal characters/);
});

test("an error in Local I/O goes after a fix and a new dry run, and after a draw of the form (#191, #331)", async () => {
    const D = await lioDebError();
    await otherChange();
    await page.fill(D, "30");
    assert.equal(await check(), true, "the fixed document is valid");
    assert.equal(await page.locator("#lio-card .ferr").count(), 0);
    assert.equal(await page.getAttribute(D, "aria-invalid"), null);
    assert.equal(await page.textContent(LIO_BADGE), "");
    // the next draw of the form removes a note
    await validateWith((j) => { j.local_io.do_failsafe[1] = "x"; });
    await page.locator(`${lio("do", 1, "safe")} ~ .ferr`).waitFor();
    await tab("json");
    await tab("config");
    assert.equal(await page.locator("#lio-card .ferr").count(), 0);
    assert.equal(await page.getAttribute(lio("do", 1, "safe"), "aria-invalid"), null);
});

test("the error paths of Local I/O follow the items that the form removes, and a fifth fast counter of the form (#191, #331)", async () => {
    await open();
    await tab("config");
    await page.selectOption(lio("do", 0, "rule"), "0");
    await page.selectOption(lio("do", 2, "rule"), "5");
    await page.uncheck(lio("di", 0, "rh"));
    for (const i of [0, 1, 3, 4]) await page.selectOption(lio("di", i, "cnt"), "fast");
    await waitText("#lio-fastn", /^Fast counters: 5 of 4 \(PCNT units\)$/, "attached");
    assert.equal(await check(), false, "five fast counters are an error");
    await page.locator(`${lio("di", 4, "cnt")} ~ .ferr`).waitFor();
    assert.match(await page.textContent("#msg"), /^1 error: Local I\/O · DI 5 · Counter/);
    const sels = [lio("do", 0, "rule"), lio("do", 2, "rule"), lio("di", 0, "rh"), lio("do", 1, "rh"), lio("di", 2, "cnt"), lio("di", 4, "cnt")];
    assert.deepEqual(await page.evaluate((ss) => ss.map((q) => document.querySelector(q).getAttribute("data-perr")), sels),
        [null, "local_io.rules.0", null, "local_io.run_hours.0", "local_io.fast_counters.0", "local_io.fast_counters"]);
});

test("at 390 px the card Local I/O with invalid values or an error does not scroll the page to the side (#331)", async () => {
    await open({ config: LIO_DOCS.odd() });
    await page.setViewportSize({ width: 390, height: 844 });
    await tab("config");
    assert.equal(await page.$eval(lio("do", 1, "safe"), (e) => e.selectedOptions[0].textContent), "(invalid value)");
    assert.ok(await pageWidth() <= 390, "the options (invalid value)");
    // a valid Local I/O with a fifth fast counter: the error shows in the table
    await validateWith((j) => {
        j.local_io = structuredClone(exported().local_io);
        j.local_io.fast_counters = [1, 2, 3, 4, 5].map((di) => ({ di }));
    });
    await page.locator(`${lio("di", 4, "cnt")} ~ .ferr`).waitFor();
    assert.ok(await pageWidth() <= 390, "an error in the table");
});

// the review of PR #331: the regressions that code-review found (both tests pass on main)
test("an error of a rule stays at its channel when the form adds or removes a rule, until the next check (#191, #331)", async () => {
    await open();
    await validateWith((j) => { j.local_io.rules = [{ di: 2, do: 1 }, { di: 3, do: 3, mode: "bad" }]; });
    const M = `${lio("do", 2, "mode")} ~ .ferr`;
    await page.locator(M).waitFor();
    await page.selectOption(lio("do", 0, "rule"), "0");
    await page.selectOption(lio("do", 4, "rule"), "4");
    assert.equal(await page.locator(M).count(), 1, "the error stays at DO 3");
    assert.equal(await page.locator("#lio-do .ferr").count(), 1, "no error at another DO");
});

test("the form writes new alarms in the order of the checkboxes (#331)", async () => {
    await openWithout("local_io");
    await page.check('[data-lio-al="device_offline"]');
    await page.check('[data-lio-al="mqtt_down"]');
    await tab("json");
    assert.deepEqual((await rawJson()).local_io.buzzer.alarms, ["mqtt_down", "device_offline"]);
});

/* Issue #332, part 1: the tag table (#189, #196, #202, #213) moves to a Preact component. These
 * tests examine the behaviour on main (5fe6641): the move must keep it, except the two tests of
 * decision A1 (see their comments). */
const TAG_SELS = ["#dbody-0", "#tbody-0"];
const TAG_DOM = join(ROOT, "idf/test/web/fixtures/tag-tables.json");
/** The control of the field @p f of the tag @p k of the owner @p b ("devices.0", "device_types.0"). */
const tg = (b, k, f) => `[data-p="${b}.tags.${k}.${f}"]`;
const more = (b, k) => `[data-more="${b}|${k}"]`;
/** @p n tags uint16 in holding, named T0, T1, … at the addresses 0, 1, … */
const uintTags = (n) => [...Array(n)].map((_, k) => ({ name: `T${k}`, area: "holding", address: k, type: "uint16" }));
const TAG_DOCS = {
    full: () => undefined,
    odd: () => fullWith((d) => {
        d.devices[0].tags = [
            { name: 7, area: 5, address: "1", type: "x", word_order: "BADC", scale: "x", units: "V", writable: "yes", length: 4 },
            { name: "B", area: "coil", address: 0, type: "bool", bit_offset: 20, bit_width: 0, scan: "x" },
            { name: "C", area: "input", address: 0, type: "uint16", bit_offset: 2, bit_width: 3, write_min: 1 },
            "x",
        ];
        d.device_types[0].tags = [];
    }),
    none: () => fullWith((d) => { delete d.devices[0].tags; delete d.device_types[0].tags; }),
};
for (const [name, doc] of Object.entries(TAG_DOCS)) {
    test(`the tag tables keep the DOM of main (${name}, #332)`, async () => {
        await open({ config: doc() });
        await tab("config");
        const got = await fieldDom(TAG_SELS, true);
        // the document odd has values of a wrong type: decision A1 has its own test below
        if (name !== "odd") await noChanges();
        await sameDom(TAG_DOM, name, got, TAG_SELS);
    });
}

test("each control of a tag writes its key, in a device and in a device type (#189, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    const b = "devices.0", t = "device_types.0";
    await page.fill(tg(b, 0, "name"), "Volts");
    await page.selectOption(tg(b, 0, "area"), "holding");
    await page.fill(tg(b, 0, "address"), "5");
    await page.selectOption(tg(b, 0, "type"), "int32");
    await page.selectOption(tg(b, 0, "word_order"), "big");
    await page.fill(tg(b, 0, "scale"), "2.5");
    await page.fill(tg(b, 0, "units"), "kV");
    await page.check(tg(b, 0, "writable"));
    await page.click(more(b, 0));
    await page.fill(tg(b, 0, "deadband"), "");
    await page.fill(tg(b, 0, "write_max"), "9");
    await page.selectOption(tg(b, 0, "scan"), "slow");
    await page.fill(tg(t, 0, "name"), "Rpm");
    await page.uncheck(tg(t, 0, "writable"));
    await tab("json");
    const j = await rawJson(), want = exported();
    Object.assign(want.devices[0].tags[0], { name: "Volts", area: "holding", address: 5, type: "int32", word_order: "big", scale: 2.5, units: "kV", writable: true, write_max: 9, scan: "slow" });
    delete want.devices[0].tags[0].deadband;
    Object.assign(want.device_types[0].tags[0], { name: "Rpm", writable: false });
    assert.deepEqual(j.devices[0].tags, want.devices[0].tags);
    assert.deepEqual(j.device_types[0].tags, want.device_types[0].tags);
});

test("a change of a tag and its undo give no change; an absent word order stays absent (#250, #332)", async () => {
    await open();
    await tab("config");
    const b = "devices.0";
    assert.equal(await page.$eval(tg(b, 1, "word_order"), (e) => e.selectedOptions[0].textContent), "big (default)");
    await page.selectOption(tg(b, 1, "word_order"), "little");
    await page.selectOption(tg(b, 1, "word_order"), "big");
    await page.fill(tg(b, 1, "address"), "11");
    await page.fill(tg(b, 1, "address"), "10");
    await page.uncheck(tg(b, 1, "writable"));
    await page.check(tg(b, 1, "writable"));
    await page.fill(tg(b, 0, "units"), "");
    await page.fill(tg(b, 0, "units"), "V");
    await noChanges();
    await tab("json");
    assert.deepEqual(await rawJson(), exported());
});

test("More opens the details row of a tag and counts the fields with a value (#189, #332)", async () => {
    await open();
    await tab("config");
    const b = "devices.0", m = more(b, 0), det = "#det-devices-0-0";
    assert.equal(await page.textContent(m), "▸ More (5)");
    assert.equal(await page.getAttribute(m, "aria-expanded"), "false");
    assert.equal(await page.isVisible(det), false);
    await page.click(m);
    assert.equal(await page.textContent(m), "▾ More (5)");
    assert.equal(await page.getAttribute(m, "aria-expanded"), "true");
    assert.equal(await page.isVisible(det), true);
    await page.fill(tg(b, 0, "deadband"), "");
    await waitText(m, /^▾ More \(4\)$/, "attached");
    // the row stays open when the form draws again (+ tag), and x of a tag closes all the rows
    await page.click('[data-add-tag="devices.0"]');
    assert.equal(await page.isVisible(det), true, "open after + tag");
    assert.equal(await page.textContent(more(b, 4)), "▸ More (1)", "a new tag: the Scan select counts with its default");
    await page.click('[data-del-tag="devices.0|4"]');
    assert.equal(await page.isVisible(det), false, "x closes the rows");
    await page.click(m);
    await page.click(m);
    assert.equal(await page.isVisible(det), false);
});

test("the details row shows the fields of the type of the tag, and a field with a value (#202, #332)", async () => {
    await open();
    await tab("config");
    const b = "devices.0", vis = (k) => page.$$eval(`#det-devices-0-${k} .fld`, (fs) => fs.filter((f) => !f.classList.contains("hidden")).map((f) => f.querySelector("label").textContent + (f.classList.contains("nl") ? "|nl" : "")));
    await page.click(more(b, 3));
    assert.deepEqual(await vis(3), ["Length (registers)|nl", "Scan"], "a string tag");
    await page.selectOption(tg(b, 3, "type"), "uint16");
    assert.deepEqual(await vis(3), ["Offset", "Deadband", "Eng. low", "Eng. high", "Write min", "Write max", "Bit offset|nl", "Bit width", "Length (registers)", "Scan"],
        "a uint16 tag in holding; the length keeps its value");
    await page.fill(tg(b, 3, "length"), "");
    await page.selectOption(tg(b, 3, "area"), "coil");
    assert.deepEqual(await vis(3), ["Offset", "Deadband", "Eng. low", "Eng. high", "Write min", "Write max", "Scan|nl"], "no bit fields in a coil");
});

test("Write min and Write max say if the tag is writable; Bit width gives the bits (#196, #202, #332)", async () => {
    await open();
    await tab("config");
    const b = "devices.0";
    await page.click(more(b, 2));
    assert.equal(await page.getAttribute(tg(b, 2, "write_min"), "placeholder"), "writable only");
    await page.check(tg(b, 2, "writable"));
    assert.equal(await page.getAttribute(tg(b, 2, "write_min"), "placeholder"), "no limit");
    assert.equal(await page.getAttribute(tg(b, 2, "write_max"), "placeholder"), "no limit");
    const h = "#h-i-devices\\.0\\.tags\\.2\\.bit_width";
    assert.equal(await page.textContent(h), "Bits 4 to 7: values 0 to 15");
    await page.fill(tg(b, 2, "bit_width"), "2");
    await waitText(h, /^Bits 4 to 5: values 0 to 3$/);
    await page.fill(tg(b, 2, "bit_offset"), "15");
    assert.equal(await page.isVisible(h), false, "no hint beyond bit 15");
});

test("an error in a details field opens the details row and shows at the field (#191, #332)", async () => {
    await open();
    await validateWith((j) => { j.device_types[0].tags[2].deadband = -1; });
    const f = tg("device_types.0", 2, "deadband");
    await page.locator(`${f} + .ferr`).waitFor();
    assert.equal(await page.isVisible(f), true, "the card, the type row and the details row open");
    assert.equal(await page.getAttribute(more("device_types.0", 2), "aria-expanded"), "true");
});

// decision A1 and q6 of #310: the form does not change a tag that is not an object, and its error
// shows at the list with its path. This test fails on main: readForms() writes the empty controls
// of the row into the item, so the item becomes an object and the error moves to its Name field.
test("a tag that is not an object stays, and its error and an error of the list show after the table (A1, #191, #332)", async () => {
    await open();
    await validateWith((j) => { j.devices[0].tags[1] = "x"; });
    const e = page.locator('[data-perr="devices.0.tags"] + .ferr');
    await e.waitFor();
    assert.match(await e.textContent(), /^devices\[0\]\.tags\[1\]: expected a JSON object/);
    await tab("json");
    assert.equal((await rawJson()).devices[0].tags[1], "x", "the form keeps the item");
    await validateWith((j) => {
        j.devices[0].tags = uintTags(65);
    });
    await e.waitFor();
    assert.match(await page.textContent("#msg"), /^1 error: /);
});

test("a value that the parser refuses stays in a tag select until a selection (#167, #332)", async () => {
    await open();
    await editJson((j) => { j.devices[0].tags[0].area = 5; j.devices[0].tags[0].type = "x"; });
    const a = tg("devices.0", 0, "area");
    assert.equal(await page.$eval(a, (e) => e.selectedOptions[0].textContent), "(invalid value)");
    await page.fill(tg("devices.0", 0, "units"), "kV");
    await tab("json");
    let t = (await rawJson()).devices[0].tags[0];
    assert.deepEqual([t.area, t.type], [5, "x"]);
    await tab("config");
    await page.selectOption(a, "coil");
    await tab("json");
    t = (await rawJson()).devices[0].tags[0];
    assert.deepEqual([t.area, t.type], ["coil", "x"]);
});

// decision A1 of the product owner (2026-12-03): a component does not convert a stored value of a
// wrong type when the form only shows it. This test fails on main: readForms() converts "1" to 1.
test("a stored value of a wrong type in a tag stays when the form only shows it (A1, #332)", async () => {
    await open();
    await editJson((j) => { j.devices[0].tags[0].address = "1"; j.devices[0].tags[0].scale = "2"; });
    await page.fill(tg("devices.0", 1, "units"), "x");
    await tab("json");
    const t = (await rawJson()).devices[0].tags[0];
    assert.deepEqual([t.address, t.scale], ["1", "2"]);
});

test("at a phone width the tag table scrolls in its box, with the note and the shade (#189, #332)", async () => {
    await open();
    await page.setViewportSize({ width: 390, height: 844 });
    await tab("config");
    const tw = '#dbody-0 .tw';
    await page.locator(tw).scrollIntoViewIfNeeded();
    assert.equal(await page.isVisible("#dbody-0 .tnote"), true, "the note");
    assert.equal(await page.$eval(tw, (e) => e.classList.contains("scr")), true, "the shade");
    assert.ok(await pageWidth() <= 390, "the page does not scroll to the side");
    await page.$eval(`${tw} .tbox`, (b) => { b.scrollLeft = b.scrollWidth; });
    await page.waitForFunction((s) => !document.querySelector(s).classList.contains("scr"), tw);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForFunction(() => document.querySelector("#dbody-0 .tnote").classList.contains("hidden"));
});

// the review of #332: behaviour of the moved code that the tests above do not examine
test("a num field of a tag keeps the typed text and writes its number, also after + tag (#332)", async () => {
    await open();
    await tab("config");
    const b = "devices.0", s = tg(b, 0, "scale"), d = tg(b, 0, "deadband"), a = tg(b, 1, "address");
    await page.fill(s, "");
    // each key gives a text that is not the stored number: "-", "-1", "-1.", "-1.5", "-1.50"
    await page.locator(s).pressSequentially("-1.50");
    assert.equal(await page.inputValue(s), "-1.50", "the typed text stays while the user types");
    await page.click(more(b, 0));
    await page.fill(d, "1e3");
    await page.fill(a, "0011");
    assert.deepEqual([await page.inputValue(d), await page.inputValue(a)], ["1e3", "0011"]);
    await tab("json");
    let t = (await rawJson()).devices[0].tags;
    assert.deepEqual([t[0].scale, t[0].deadband, t[1].address], [-1.5, 1000, 11]);
    // + tag draws the table again from the document: the fields show the stored numbers
    await tab("config");
    await page.click('[data-add-tag="devices.0"]');
    assert.deepEqual([await page.inputValue(s), await page.inputValue(d), await page.inputValue(a)], ["-1.5", "1000", "11"]);
    await tab("json");
    t = (await rawJson()).devices[0].tags;
    assert.deepEqual([t[0].scale, t[0].deadband, t[1].address, t.length], [-1.5, 1000, 11, 5]);
});

test("tag edits count in the bar of changes and go in the body of Save and restart (#332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    await page.fill(tg("devices.0", 0, "name"), "Volts");
    await page.click(more("device_types.0", 2));
    await page.fill(tg("device_types.0", 2, "write_max"), "80");
    await page.fill(tg("device_types.0", 1, "address"), "5");
    await waitText("#b-chg", /^3 changes, not saved$/);
    await save();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    const want = exported(), got = saved();
    want.devices[0].tags[0].name = "Volts";
    want.device_types[0].tags[2].write_max = 80;
    want.device_types[0].tags[1].address = 5;
    assert.deepEqual(got.devices[0].tags, want.devices[0].tags);
    assert.deepEqual(got.device_types[0].tags, want.device_types[0].tags);
});

test("Discard and the JSON tab draw the tag tables again; an open details row stays open (#332)", async () => {
    await open();
    await tab("config");
    const b = "devices.0", m = more(b, 0), det = "#det-devices-0-0";
    await page.click(m);
    await page.fill(tg(b, 0, "name"), "Volts");
    await page.fill(tg(b, 0, "deadband"), "");
    await waitText(m, /^▾ More \(4\)$/, "attached");
    await waitText("#b-chg", /^2 changes, not saved$/);
    await discard();
    await waitText(m, /^▾ More \(5\)$/, "attached");
    assert.equal(await page.inputValue(tg(b, 0, "name")), "Voltage");
    assert.equal(await page.inputValue(tg(b, 0, "deadband")), "0.1");
    assert.equal(await page.isVisible(det), true, "open after Discard");
    await noChanges();
    // a new tag and a new name from the JSON tab
    await editJson((j) => { j.devices[0].tags[0].name = "Amps"; j.devices[0].tags.push({ name: "New", area: "coil", address: 3, type: "bool" }); });
    assert.equal(await page.inputValue(tg(b, 0, "name")), "Amps");
    assert.equal(await page.inputValue(tg(b, 4, "name")), "New");
    assert.equal(await page.inputValue(tg(b, 4, "area")), "coil");
    assert.equal(await page.locator('[data-del-tag^="devices.0|"]').count(), 5);
    assert.equal(await page.isVisible(det), true, "open after a change in the JSON tab");
    assert.equal(await page.isVisible("#det-devices-0-4"), false, "the row of the new tag is closed");
});

test("the summaries of the device rows, the device types and the Devices card count the tags (#332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    const dsum = (i) => page.textContent(`#f-dev>[data-dev="${i}"] .dhd .tsum`);
    const tsum = () => page.textContent('#f-dt>[data-dt="0"] .dhd .tsum');
    const csum = '.card.cc[data-cc="dev"] > h2.ch > .tsum';
    assert.equal(await dsum(0), "unit 1 · 4 tags");
    assert.equal(await dsum(1), "unit 2 · type PumpType · 4 tags · disabled");
    assert.equal(await tsum(), "4 tags · used by Pump1");
    assert.equal(await page.textContent(csum), "2 devices · 8 tags");
    await page.click('[data-add-tag="devices.0"]');
    await page.click('[data-add-tag="devices.0"]');
    await page.click('[data-del-tag="device_types.0|3"]');
    // a closed device row keeps its summary
    await page.click('button.coll[data-dcc="0"]');
    assert.equal(await page.isVisible("#dbody-0"), false);
    await waitText(`#f-dev>[data-dev="0"] .dhd .tsum`, /^unit 1 · 6 tags$/, "attached");
    assert.equal(await dsum(1), "unit 2 · type PumpType · 3 tags · disabled");
    assert.equal(await tsum(), "3 tags · used by Pump1");
    await waitText(csum, /^2 devices · 9 tags$/, "attached");
});

test("Make a type from these tags and the device type select copy the tags; the new tables work (#213, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    await page.click('[data-mk-type="0"]');
    await dialog("Make a device type from the tags of Meter1");
    await page.fill("#dlg-n", "MeterType");
    await page.click("#dlg-ok");
    await page.locator('[data-p="device_types.1.tags.0.name"]').waitFor({ state: "attached" });
    await tab("json");
    let j = await rawJson();
    const tags = exported().devices[0].tags;
    assert.deepEqual(j.device_types[1], { name: "MeterType", tags });
    assert.equal(j.devices[0].type, "MeterType");
    assert.equal("tags" in j.devices[0], false);
    await tab("config");
    assert.equal(await page.locator(tg("devices.0", 0, "name")).count(), 0, "the device has no tag table");
    assert.equal(await page.locator('[data-del-tag^="device_types.1|"]').count(), 4);
    assert.equal(await page.inputValue(tg("device_types.1", 0, "word_order")), "CDAB");
    await page.fill(tg("device_types.1", 0, "units"), "kV");
    // (none) after a type gives the device a copy of the tags of the type
    await page.selectOption('[data-p="devices.0.type"]', "");
    await page.locator(tg("devices.0", 3, "name")).waitFor();
    assert.equal(await page.inputValue(tg("devices.0", 0, "units")), "kV");
    await page.fill(tg("devices.0", 1, "name"), "SP");
    await tab("json");
    j = await rawJson();
    const want = structuredClone(tags);
    want[0].units = "kV";
    assert.deepEqual(j.device_types[1].tags, want);
    want[1].name = "SP";
    assert.deepEqual(j.devices[0].tags, want);
    assert.equal("type" in j.devices[0], false);
});

test("the UMH topic follows the typed name of the first tag of a device and of its type (#170, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    await page.fill(tg("devices.0", 0, "name"), "Phase:L1");
    assert.match(await page.textContent('[data-topic="0"]'), /UMH: umh\.v1\.acme\.berlin\.Meter1\._raw\.Phase\.L1$/);
    await page.fill(tg("devices.0", 0, "name"), "");
    assert.match(await page.textContent('[data-topic="0"]'), /\._raw\._tag_$/);
    await page.fill(tg("device_types.0", 0, "name"), "Rpm");
    assert.match(await page.textContent('[data-topic="1"]'), /UMH: umh\.v1\.acme\.berlin\.Pump1\._raw\.Rpm$/);
});

test("an error in a details field of a closed device card opens the card, the row and the details row (#191, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-close");
    await validateWith((j) => { j.devices[0].tags[0].deadband = -1; });
    const f = tg("devices.0", 0, "deadband");
    await page.locator(`${f} + .ferr`).waitFor();
    assert.equal(await page.isVisible(f), true, "the card, the device row and the details row open");
    assert.equal(await page.getAttribute(more("devices.0", 0), "aria-expanded"), "true");
    assert.equal(await page.textContent(more("devices.0", 0)), "▾ More (5)");
});

test("at a phone width an error note on the tag list keeps the shade, and an open details row stays in the box (#191, #332)", async () => {
    await open();
    await page.setViewportSize({ width: 390, height: 844 });
    await tab("config");
    // more than 64 tags: an error of the list
    await validateWith((j) => {
        j.devices[0].tags = uintTags(65);
    });
    const tw = "#dbody-0 .tw";
    await page.locator(`${tw} + .ferr`).waitFor();
    assert.deepEqual(await page.$eval(tw, (e) => [e.classList.contains("err"), e.classList.contains("scr")]), [true, true], "the note and the shade");
    assert.equal(await page.isVisible("#dbody-0 .tnote"), true);
    // the details row: its grid stays in the box when the box scrolls to the side
    await page.click(more("devices.0", 0));
    await page.$eval(`${tw} .tbox`, (b) => { b.scrollLeft = b.scrollWidth; });
    await page.waitForFunction((s) => !document.querySelector(s).classList.contains("scr"), tw);
    const [g, x] = await page.$eval(`${tw} .tbox`, (b) => [b.querySelector("#det-devices-0-0 .dgrid").getBoundingClientRect(), b.getBoundingClientRect()].map((r) => [r.left, r.right]));
    assert.ok(g[0] >= x[0] && g[1] <= x[1], `the details grid ${g} is in the box ${x}`);
    assert.ok(await pageWidth() <= 390, "the page does not scroll to the side");
    assert.deepEqual(await page.$eval(tw, (e) => [e.classList.contains("err"), e.classList.contains("scr")]), [true, false]);
});

test("a document with 16 devices and 256 tags draws all the tags, and a tag field works (REL-2, #332)", async () => {
    const config = fullWith((d) => {
        d.devices = [...Array(16)].map((_, i) => ({ name: `D${i}`, unit_id: i + 1,
            tags: uintTags(16) }));
    });
    await open({ config });
    await tab("config");
    assert.equal(await page.locator("[data-del-tag^='devices.']").count(), 256);
    await page.fill(tg("devices.15", 15, "name"), "Last");
    await page.click(more("devices.15", 15));
    await page.fill(tg("devices.15", 15, "deadband"), "2");
    await waitText("#b-chg", /^2 changes, not saved$/);
    await tab("json");
    assert.deepEqual((await rawJson()).devices[15].tags[15], { name: "Last", area: "holding", address: 15, type: "uint16", deadband: 2 });
    assert.equal(await check(), true, "the result is valid");
});

test("Enter and Space on More open and close the details row (#189, #332)", async () => {
    await open();
    await tab("config");
    const m = more("devices.0", 1), det = "#det-devices-0-1";
    await page.focus(m);
    await page.keyboard.press("Enter");
    assert.equal(await page.isVisible(det), true);
    assert.equal(await page.getAttribute(m, "aria-expanded"), "true");
    await page.keyboard.press("Space");
    assert.equal(await page.isVisible(det), false);
    assert.equal(await page.getAttribute(m, "aria-expanded"), "false");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.more), "devices.0|1", "More keeps the focus");
});

test("Remove device and Remove type close the open details rows (#332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    await page.click("#add-dt");
    await page.click(more("devices.0", 0));
    await page.click(more("device_types.1", 0));
    await page.click('[data-del-dt="1"]');
    assert.equal(await page.isVisible("#det-devices-0-0"), false, "Remove type closes the rows");
    assert.equal(await page.getAttribute(more("devices.0", 0), "aria-expanded"), "false");
    await page.click(more("devices.0", 0));
    await page.click(more("device_types.0", 1));
    await page.click('[data-del-dev="1"]');
    assert.equal(await page.isVisible("#det-devices-0-0"), false, "Remove device closes the rows");
    assert.equal(await page.isVisible("#det-device_types-0-1"), false);
});

test("the controls of a tag row have the name or the number of the tag (#379)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    const row = (k) => names(`tr:has(> td > [data-del-tag="devices.0|${k}"]) :is(input, select, button)`);
    const cols = (of) => ["Area", "Address", "Type", "Word order", "Scale", "Units", "Writable"].map((l) => `${l} of ${of}`);
    assert.deepEqual(await row(1), ["Name of tag 2", ...cols("Setpoint"), "More (3) of Setpoint", "Remove the tag Setpoint"]);
    assert.equal(await page.getByRole("button", { name: "Remove the tag Setpoint", exact: true }).count(), 1, "the computed name");
    // the names follow a new name; an empty name gives the number
    await page.fill('[data-p="devices.0.tags.1.name"]', "");
    assert.deepEqual(await row(1), ["Name of tag 2", ...cols("tag 2"), "More (3) of tag 2", "Remove the tag 2"]);
    // the name of More follows the count of the details row
    await page.click(more("devices.0", 1));
    await page.fill(tg("devices.0", 1, "deadband"), "0.5");
    await waitText(more("devices.0", 1), /^▾ More \(4\)$/, "attached");
    assert.equal(await page.getAttribute(more("devices.0", 1), "aria-label"), "More (4) of tag 2");
    // the numbers follow the removal of a row above
    await page.click('[data-del-tag="devices.0|0"]');
    assert.deepEqual(await row(0), ["Name of tag 1", ...cols("tag 1"), "More (4) of tag 1", "Remove the tag 1"]);
});

test("the bar names a field of a tag, of its details row and of a parameter with its label, not with the name of its row (#379)", async () => {
    await open();
    await tab("config");
    for (const [edit, re] of [
        [(j) => { j.devices[0].tags[1].deadband = -1; }, /^1 error: Meter1 · Setpoint · Deadband(?! of)/],
        [(j) => { j.device_types[0].params[1].type = "int8"; }, /^1 error: Type \S.* · Rated kW · Type(?! of)/],
        [(j) => { j.device_types[0].params[1].name = ""; }, /^1 error: Type \S.* · Parameter(?! of)/],
    ]) {
        await tab("json");
        const j0 = await rawJson();
        await editJson(edit);
        await check();
        assert.match(await page.textContent("#msg"), re);
        await editJson((j) => Object.assign(j, j0));
    }
});

test("after several draws each card has one tag table, and its fields work (#332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    for (let n = 0; n < 3; n++) await page.click('[data-add-tag="devices.0"]');
    await page.click('[data-add-tag="device_types.0"]');
    await page.click('[data-del-tag="devices.0|0"]');
    assert.equal(await page.locator('[data-del-tag^="devices.0|"]').count(), 6, "one row for each tag");
    assert.equal(await page.locator('[data-del-tag^="device_types.0|"]').count(), 5);
    assert.equal(await page.locator('[data-del-tag^="devices.1|"]').count(), 0, "a device with a type has no table");
    assert.equal(await page.locator(tg("devices.0", 5, "name")).count(), 1, "one control for each key");
    assert.deepEqual(await page.$$eval('[data-p^="devices.0.tags."][data-p$=".name"]', (is) => is.map((i) => i.value)),
        ["Setpoint", "Status", "Serial", "Tag1", "Tag2", "Tag3"]);
    await page.fill(tg("devices.0", 5, "name"), "Z");
    await page.click(more("devices.0", 5));
    await page.fill(tg("devices.0", 5, "write_min"), "3");
    await waitText(more("devices.0", 5), /^▾ More \(2\)$/, "attached");
    await page.fill(tg("device_types.0", 4, "units"), "A");
    await tab("json");
    const j = await rawJson();
    assert.deepEqual(j.devices[0].tags[5], { name: "Z", area: "holding", address: 0, type: "uint16", write_min: 3 });
    assert.deepEqual(j.device_types[0].tags[4], { name: "Tag1", area: "holding", address: 0, type: "uint16", units: "A" });
});

/** The number of live table elements of the page after a garbage collection, with the DevTools
 *  protocol: a table that only a detached tree holds also counts. Each count has its own session:
 *  the result of the query of a session keeps the tables that it found alive. */
async function liveTables() {
    const cdp = await page.context().newCDPSession(current("page"));
    await cdp.send("HeapProfiler.collectGarbage");
    const { result: proto } = await cdp.send("Runtime.evaluate", { expression: "HTMLTableElement.prototype" });
    const { objects } = await cdp.send("Runtime.queryObjects", { prototypeObjectId: proto.objectId });
    const { result } = await cdp.send("Runtime.callFunctionOn", { objectId: objects.objectId, functionDeclaration: "function () { return this.length; }", returnByValue: true });
    await cdp.detach();
    return result.value;
}
// renderForms() replaces the device and type cards with innerHTML: unmountIn() must unmount the
// old tag tables first, else the signals of the store keep the old trees (and their tables) alive.
// Temporary: parts 2 and 3 of #332 move these cards, and then this test examines nothing new
test("a new draw of the forms frees the old tag tables (until parts 2 and 3 of #332)", async () => {
    await open();
    await tab("config");
    await page.click('[data-add-tag="devices.0"]');
    const n0 = await liveTables();
    for (let n = 0; n < 5; n++) await page.click('[data-add-tag="devices.0"]');
    const n1 = await liveTables();
    assert.ok(n1 <= n0, `live tables: ${n0} before, ${n1} after 5 draws`);
});

/* Issue #332, part 2: the card Device types (#213) with the template parameters (#276) moves to
 * Preact components. These tests examine the behaviour on main (892a847): the move must keep it,
 * except the test of decision A1 (see its comment). */
const DT_DOM = join(ROOT, "idf/test/web/fixtures/type-card.json");
const pp = (j, k, f) => `[data-p="device_types.${j}.params.${k}.${f}"]`;
const dtName = (j) => `[data-p="device_types.${j}.name"]`;
const dpar = (i, n) => keyControl(`devices.${i}.params.${n}`)[0];
/** Fill the field @p sel with @p v and leave it, so that its change event runs. */
async function commit(sel, v) { await page.fill(sel, v); await page.press(sel, "Tab"); }
const TYPE_DOCS = {
    full: () => undefined,
    none: () => fullWith((d) => { delete d.device_types; delete d.devices[1].type; delete d.devices[1].params; d.devices[1].tags = uintTags(1); }),
    two: () => fullWith((d) => {
        d.device_types.push({ name: "Spare", params: [...Array(8)].map((_, k) => ({ name: `P${k}`, type: ["string", "int64", "float64", "bool"][k % 4] })), tags: uintTags(2) });
        d.devices.push({ name: "Pump2", unit_id: 3, type: "PumpType" });
    }),
    odd: () => fullWith((d) => {
        d.device_types.unshift("x", { name: 7, params: [{ name: "P", type: "int64", default: "7" }, { name: "B", type: "bool", default: "yes" }, { name: "Q", type: "x" }, "y"], tags: [] });
    }),
};
for (const [name, doc] of Object.entries(TYPE_DOCS)) {
    test(`the card Device types keeps the DOM of main (${name}, #332)`, async () => {
        await open({ config: doc() });
        await tab("config");
        await page.click("#cc-open");
        const got = await fieldDom(["#f-dt"], true);
        got.title = await page.textContent("#dt-card > h2.ch .ct");
        got.sum = await page.$$eval("#f-dt > [data-dt] .dhd .tsum", (ss) => ss.map((x) => x.textContent));
        // the document odd has values of a wrong type: decision A1 has its own test below
        if (name !== "odd") await noChanges();
        await sameDom(DT_DOM, name, got, ["#f-dt", "title", "sum"]);
    });
}

test("a type without types: the card opens and shows the empty text; + device type adds Type1, open (#213, #332)", async () => {
    await open({ config: TYPE_DOCS.none() });
    await tab("config");
    assert.equal(await page.$eval("#dt-card", (c) => c.classList.contains("open")), true, "the card opens without types");
    assert.match(await page.textContent("#f-dt .empty"), /^No device types\./);
    await page.click("#add-dt");
    assert.equal(await page.isVisible("#tbody-0"), true, "the new type is open");
    assert.equal(await page.inputValue('[data-p="device_types.0.name"]'), "Type1");
    assert.equal(await page.textContent("#dt-card > h2.ch .ct"), "Device types (1)");
    await page.click("#add-dt");
    assert.equal(await page.inputValue('[data-p="device_types.1.name"]'), "Type2");
    await tab("json");
    assert.deepEqual((await rawJson()).device_types, [{ name: "Type1", tags: [{ name: "Tag1", area: "holding", address: 0, type: "uint16" }] },
        { name: "Type2", tags: [{ name: "Tag1", area: "holding", address: 0, type: "uint16" }] }]);
});

test("a new name of a type goes to its devices, and the row stays open (#213, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    const n = '[data-p="device_types.0.name"]';
    await page.fill(n, "Pumps");
    await page.press(n, "Tab");
    await waitText('#f-dt > [data-dt="0"] .coll .ct', /^Pumps$/, "attached");
    assert.equal(await page.isVisible("#tbody-0"), true, "the row stays open");
    assert.equal(await page.inputValue('[data-p="devices.1.type"]'), "Pumps", "the device select shows the new name");
    await tab("json");
    const j = await rawJson();
    assert.equal(j.device_types[0].name, "Pumps");
    assert.equal(j.devices[1].type, "Pumps");
});

test("Remove type is disabled while a device uses the type; an unused type goes, and the last one removes the key (#213, #332)", async () => {
    await open({ config: TYPE_DOCS.two() });
    await tab("config");
    await page.click("#cc-open");
    assert.equal(await page.isDisabled('[data-del-dt="0"]'), true);
    assert.equal(await page.textContent("#dtu-0"), "Used by 2 devices. Give them another type first.");
    assert.equal(await page.getAttribute('[data-del-dt="0"]', "aria-describedby"), "dtu-0");
    assert.match(await page.textContent('#tbody-0 .used'), /^Used by 2 devices: Pump1, Pump2$/);
    assert.equal(await page.textContent('#tbody-1 .used'), "Used by no device");
    await page.click('[data-del-dt="1"]');
    assert.equal(await page.textContent("#dt-card > h2.ch .ct"), "Device types (1)");
    await editJson((j) => { j.devices.splice(1, 2); });
    await page.click("#cc-open");
    await page.click('[data-del-dt="0"]');
    await tab("json");
    assert.equal("device_types" in (await rawJson()), false, "no empty list");
});

test("a type row opens and closes, and its state stays after a new load of the page (#213, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    await page.click("#cc-close");
    await page.click('#dt-card > h2.ch > button.coll');
    const b = '[data-tcc="0"]';
    assert.equal(await page.getAttribute(b, "aria-expanded"), "false");
    assert.equal(await page.isVisible("#tbody-0"), false);
    await page.click(b);
    assert.equal(await page.getAttribute(b, "aria-expanded"), "true");
    assert.equal(await page.textContent(`${b} .car`), "▾");
    assert.equal(await page.isVisible("#tbody-0"), true);
    assert.equal(await page.textContent('#f-dt > [data-dt="0"] .dhd .tsum'), "4 tags · used by Pump1");
    const c = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/config");
    await page.reload();
    await c;
    await tab("config");
    assert.equal(await page.$eval("#dt-card", (c) => c.classList.contains("open")), true, "the card stays open");
    assert.equal(await page.isVisible("#tbody-0"), true, "open after a new load");
    await page.click(b);
    assert.equal(await page.isVisible("#tbody-0"), false);
});

test("the summary of a type row follows a typed name of a device that uses it (#213, #332)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="devices.1.name"]', "Pump9");
    await waitText('#f-dt > [data-dt="0"] .dhd .tsum', /^4 tags · used by Pump9$/, "attached");
});

test("+ parameter adds ParamN with the focus, up to 8; a parameter without device values goes at once (#276, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    const add = '[data-add-par="0"]', cnt = '#tbody-0 .cnt';
    assert.equal(await page.textContent(cnt), "2 of 8");
    await page.click(add);
    assert.equal(await page.inputValue(pp(0, 2, "name")), "Param3");
    assert.equal(await page.evaluate(() => [document.activeElement.dataset.p, document.activeElement.selectionStart, document.activeElement.selectionEnd]).then((a) => a.join("|")),
        "device_types.0.params.2.name|0|6", "the name has the focus and is selected");
    assert.equal(await page.inputValue(pp(0, 2, "type")), "string");
    for (let n = 3; n < 8; n++) await page.click(add);
    assert.equal(await page.textContent(cnt), "8 of 8");
    assert.equal(await page.isDisabled(add), true);
    await page.click('[data-del-par="0|7"]');
    assert.equal(await page.textContent(cnt), "7 of 8");
    assert.equal(await page.locator("#dlg[open]").count(), 0, "no dialog without device values");
    await tab("json");
    const ps = (await rawJson()).device_types[0].params;
    assert.deepEqual(ps.map((q) => q.name), ["Model", "Rated kW", "Param3", "Param4", "Param5", "Param6", "Param7"]);
    assert.deepEqual(ps[2], { name: "Param3", type: "string" });
});

test("the controls of a parameter row have the name or the number of the parameter (#379)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    const row = (k) => names(`[data-p^="device_types.0.params.${k}."], [data-del-par="0|${k}"]`);
    assert.deepEqual(await row(0), ["Name of parameter 1", "Type of Model", "Default of Model", "Remove the parameter Model"]);
    assert.deepEqual(await row(1), ["Name of parameter 2", "Type of Rated kW", "Default of Rated kW", "Remove the parameter Rated kW"]);
    assert.equal(await page.getByRole("textbox", { name: "Name of parameter 2", exact: true }).count(), 1, "the computed name");
    // the names follow a new name; an empty name gives the number
    await page.fill(pp(0, 1, "name"), " Power ");
    assert.deepEqual(await row(1), ["Name of parameter 2", "Type of Power", "Default of Power", "Remove the parameter Power"]);
    await page.fill(pp(0, 1, "name"), "");
    assert.deepEqual(await row(1), ["Name of parameter 2", "Type of parameter 2", "Default of parameter 2", "Remove the parameter 2"]);
});

test("x of a parameter with a device value asks first; Cancel keeps it, OK removes the values (#193, #276, #332)", async () => {
    await open({ config: TYPE_DOCS.two() });
    await tab("config");
    await page.click("#cc-open");
    await page.click('[data-del-par="0|0"]');
    await dialog("Remove the parameter Model?");
    assert.match(await page.textContent("#dlg-b"), /Pump1 has its own value for this parameter: P-200\. The value goes away when you save\./);
    assert.match(await page.textContent("#dlg-b"), /Pump2 uses the default of the type\. It has no value to remove\./);
    await page.click("#dlg-no");
    assert.equal(await page.inputValue(pp(0, 0, "name")), "Model", "Cancel keeps the parameter");
    await page.click('[data-del-par="0|0"]');
    await (await dialog("Remove the parameter Model?")).click();
    await tab("json");
    const j = await rawJson();
    assert.deepEqual(j.device_types[0].params.map((q) => q.name), ["Rated kW"]);
    assert.equal("params" in j.devices[1], false, "the device value goes, and the empty object too");
});

test("a new name of a parameter goes to the values of the devices (#276, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    await page.fill(pp(0, 0, "name"), "Series");
    await page.press(pp(0, 0, "name"), "Tab");
    await tab("json");
    const j = await rawJson();
    assert.equal(j.device_types[0].params[0].name, "Series");
    assert.deepEqual(j.devices[1].params, { Series: "P-200" });
});

test("another type of a parameter converts the default when it can, else removes it; the default field follows (#276, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    const kind = (k) => page.getAttribute(pp(0, k, "default"), "data-k");
    assert.deepEqual([await kind(0), await kind(1)], ["str", "num"]);
    assert.equal(await page.getAttribute(pp(0, 0, "default"), "maxlength"), "63");
    await page.selectOption(pp(0, 1, "type"), "string");
    assert.equal(await kind(1), "str");
    assert.equal(await page.inputValue(pp(0, 1, "default")), "7.5");
    await page.selectOption(pp(0, 1, "type"), "bool");
    assert.equal(await page.getAttribute(pp(0, 1, "default"), "type"), "checkbox");
    await page.fill(pp(0, 0, "default"), "12");
    await page.selectOption(pp(0, 0, "type"), "int64");
    assert.equal(await page.inputValue(pp(0, 0, "default")), "12");
    await tab("json");
    const ps = (await rawJson()).device_types[0].params;
    assert.deepEqual(ps, [{ name: "Model", type: "int64", default: 12 }, { name: "Rated kW", type: "bool" }]);
});

test("errors of a type show at their fields and at the list of parameters (#191, #276, #332)", async () => {
    await open();
    await validateWith((j) => { j.device_types[0].params[0].name = ""; });
    await page.locator(`${pp(0, 0, "name")} + .ferr`).waitFor();
    assert.equal(await page.isVisible(pp(0, 0, "name")), true, "the card and the type row open");
    await validateWith((j) => { j.device_types[0].params = [...Array(9)].map((_, k) => ({ name: `P${k}`, type: "string" })); });
    await page.locator('[data-perr="device_types.0.params"] + .ferr').waitFor();
    await validateWith((j) => { j.device_types[0].params.splice(8); j.device_types.push({ name: "pumptype", tags: [] }); });
    await page.locator('[data-p="device_types.1.name"] + .ferr').waitFor();
    assert.match(await page.textContent("#msg"), /^1 error: Type pumptype · /);
});

// decision A1 of the product owner (2026-12-03): a component does not convert a stored value of a
// wrong type when the form only shows it. This test fails on main: readForms() converts "7" to 7.
test("a stored default of a wrong type stays when the form only shows it (A1, #332)", async () => {
    await open();
    await editJson((j) => { j.device_types[0].params[1].default = "7"; });
    await page.fill('[data-p="devices.0.name"]', "Meter2");
    await tab("json");
    assert.equal((await rawJson()).device_types[0].params[1].default, "7");
});

// the review of #332, part 2: behaviour of the moved card that the tests above do not examine
const dtHead = (j) => `#f-dt > [data-dt="${j}"] .coll .ct`;
const DT_SUM = '#dt-card > h2.ch > .tsum', DT_COLL = "#dt-card > h2.ch > button.coll";
test("the header of a type row and the summary of the card follow a typed name; an empty name gives Type N (#213, #332)", async () => {
    await open({ config: TYPE_DOCS.two() });
    await tab("config");
    await page.click("#cc-open");
    const n = dtName(1);
    assert.equal(await page.textContent(DT_SUM), "PumpType, Spare");
    await page.fill(n, "");
    await page.locator(n).pressSequentially("Sp2");
    await waitText(dtHead(1), /^Sp2$/);
    await page.fill(n, "");
    await waitText(dtHead(1), /^Type 2$/);
    await page.fill(n, "Reserve");
    await waitText(dtHead(1), /^Reserve$/);
    // the summary of the closed card
    await page.click("#dt-card > h2.ch > button.coll");
    await waitText(DT_SUM, /^PumpType, Reserve$/);
    // without types
    await editJson((j) => { delete j.device_types; j.devices.splice(1, 2); });
    await waitText(DT_SUM, /^No device types$/, "attached");
    assert.equal(await page.textContent("#dt-card > h2.ch .ct"), "Device types (0)");
});

test("an item of device_types that is not an object shows its error with its path after the list (#191, #332)", async () => {
    await open();
    await validateWith((j) => { j.device_types.push("x"); });
    const e = "#f-dt + .ferr";
    await page.locator(e).waitFor();
    assert.match(await page.textContent(e), /^device_types\[1\]: expected a JSON object$/);
    assert.match(await page.textContent("#msg"), /^1 error: Device types · /);
    assert.equal(await page.$eval("#dt-card", (c) => c.classList.contains("open")), true, "the card opens");
    // the error stays at the list after a new draw of the card and after a row closes
    await page.click('[data-tcc="0"]');
    await page.click('[data-add-par="0"]');
    assert.equal(await page.locator(e).count(), 1, "+ parameter: the error stays at the list");
    assert.match(await page.textContent(e), /^device_types\[1\]: /);
    await page.click('[data-tcc="0"]');
    assert.equal(await page.locator(e).count(), 1, "a closed row: the error stays at the list");
    assert.match(await page.textContent("#msg"), /^1 error: /, "the bar still counts it");
    await tab("json");
    assert.equal((await rawJson()).device_types[1], "x", "the item stays (A1)");
});

test("a rename keeps the open state of the row after Save and a new load; a closed row stays closed (#213, #332)", async () => {
    await open({ config: TYPE_DOCS.two() });
    await tab("config");
    await page.click("#cc-open");
    await page.click('[data-tcc="1"]');
    await commit(dtName(0), "Pumps");
    await waitText(dtHead(0), /^Pumps$/);
    assert.equal(await page.isVisible("#tbody-1"), false, "the closed row stays closed");
    await save();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    const c = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/config");
    await page.reload();
    await c;
    await tab("config");
    await waitText(dtHead(0), /^Pumps$/, "attached");
    assert.equal(await page.isVisible("#tbody-0"), true, "the renamed row opens after a new load");
    assert.equal(await page.isVisible("#tbody-1"), false);
});

test("+ device type, Discard and the JSON tab keep the open state of the other rows (#213, #332)", async () => {
    await open({ config: TYPE_DOCS.two() });
    await tab("config");
    await page.click("#cc-open");
    await page.click('[data-tcc="1"]');
    await page.click("#add-dt");
    assert.deepEqual([await page.isVisible("#tbody-0"), await page.isVisible("#tbody-1"), await page.isVisible("#tbody-2")], [true, false, true]);
    assert.equal(await page.getAttribute('[data-tcc="1"]', "aria-expanded"), "false");
    await page.click('[data-tcc="0"]');
    await page.click('[data-tcc="1"]');
    await waitText("#b-chg", /^1 change, not saved$/);
    await discard();
    await waitText("#dt-card > h2.ch .ct", /^Device types \(2\)$/);
    assert.deepEqual([await page.isVisible("#tbody-0"), await page.isVisible("#tbody-1")], [false, true]);
    await editJson((j) => { j.device_types[1].tags.push({ name: "X", area: "coil", address: 9, type: "bool" }); });
    assert.deepEqual([await page.isVisible("#tbody-0"), await page.isVisible("#tbody-1")], [false, true]);
    assert.equal(await page.getAttribute('[data-tcc="1"]', "aria-expanded"), "true");
    assert.equal(await page.inputValue(tg("device_types.1", 2, "name")), "X");
});

test("Go to the type of a device opens the card and the row and focuses the name (#213, #332)", async () => {
    await open();
    await tab("config");
    // all cards and rows open, then the type row and the card Device types close
    await page.click("#cc-open");
    await page.click('[data-tcc="0"]');
    await page.click("#dt-card > h2.ch > button.coll");
    assert.equal(await page.$eval("#dt-card", (c) => c.classList.contains("open")), false);
    assert.equal(await page.isVisible("#tbody-0"), false);
    await page.locator('#f-dev [data-dev="1"]').getByRole("link", { name: "Go to the type PumpType", exact: true }).click();
    assert.equal(await page.$eval("#dt-card", (c) => c.classList.contains("open")), true, "the card opens");
    assert.equal(await page.isVisible("#tbody-0"), true, "the row opens");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "device_types.0.name");
    assert.equal(await page.evaluate(() => location.hash), "", "the link does not change the address");
    // the state stays after a new draw
    await page.click('[data-add-par="0"]');
    assert.equal(await page.isVisible("#tbody-0"), true);
});

test("Make a type from these tags opens the new row; the device selects follow new, renamed and removed types (#213, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    const dtype = (i) => `[data-p="devices.${i}.type"]`;
    const types = async (i) => (await opts(dtype(i))).map((o) => o[0]);
    assert.deepEqual(await types(0), ["", "PumpType"]);
    await page.locator('#f-dev [data-dev="0"]').getByRole("button", { name: "Make a type from these tags" }).click();
    await dialog("Make a device type from the tags of Meter1");
    await page.fill("#dlg-n", "MeterType");
    await page.click("#dlg-ok");
    await page.locator("#tbody-1").waitFor();
    assert.equal(await page.isVisible("#tbody-1"), true, "the new row is open");
    assert.equal(await page.textContent(dtHead(1)), "MeterType");
    assert.deepEqual(await types(1), ["", "PumpType", "MeterType"]);
    assert.equal(await page.inputValue(dtype(0)), "MeterType");
    await commit(dtName(1), "Meters");
    await waitText(dtHead(1), /^Meters$/);
    assert.deepEqual(await types(1), ["", "PumpType", "Meters"]);
    assert.equal(await page.inputValue(dtype(0)), "Meters");
    await page.click("#add-dt");
    assert.deepEqual(await types(0), ["", "PumpType", "Meters", "Type1"]);
    await page.click('[data-del-dt="2"]');
    assert.deepEqual(await types(0), ["", "PumpType", "Meters"]);
    assert.equal(await page.textContent(DT_SUM), "PumpType, Meters");
});

test("type edits count in the bar of changes and go in the body of Save and restart (#276, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    await commit(dtName(0), "Pumps");
    await commit(pp(0, 0, "name"), "Series");
    await page.fill(pp(0, 0, "default"), "P-300");
    await page.fill(pp(0, 1, "default"), "");
    await page.click('[data-add-par="0"]');
    await page.fill(tg("device_types.0", 0, "units"), "rpm");
    await waitText("#b-chg", /^9 changes, not saved$/);
    await save();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    const want = exported(), got = saved();
    want.device_types[0].name = "Pumps";
    want.devices[1].type = "Pumps";
    want.devices[1].params = { Series: "P-200" };
    want.device_types[0].params = [{ name: "Series", type: "string", default: "P-300" }, { name: "Rated kW", type: "float64" }, { name: "Param3", type: "string" }];
    want.device_types[0].tags[0].units = "rpm";
    assert.deepEqual(got.device_types, want.device_types);
    assert.deepEqual(got.devices, want.devices);
});

test("a num default keeps the typed text and writes its number (#276, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    const d = pp(0, 1, "default");
    await page.fill(d, "");
    await page.locator(d).pressSequentially("1.");
    assert.equal(await page.inputValue(d), "1.");
    await page.locator(d).pressSequentially("5");
    assert.equal(await page.inputValue(d), "1.5");
    await page.click('[data-add-par="0"]');
    assert.equal(await page.inputValue(d), "1.5");
    await tab("json");
    assert.equal((await rawJson()).device_types[0].params[1].default, 1.5);
    await tab("config");
    // a text that is not a number stays, and the validation shows the error at the field
    await page.fill(d, "abc");
    await check();
    await page.locator(`${d} + .ferr`).waitFor();
});

test("the default checkbox of a bool parameter writes true and false; a click back gives no change (#276, #332)", async () => {
    await open({ config: fullWith((c) => { c.device_types[0].params.push({ name: "Ex", type: "bool", default: false }); }) });
    await tab("config");
    await page.click("#cc-open");
    const d = pp(0, 2, "default");
    assert.equal(await page.isChecked(d), false);
    await page.click(d);
    await tab("json");
    assert.equal((await rawJson()).device_types[0].params[2].default, true);
    await tab("config");
    await page.click(d);
    await noChanges();
    await tab("json");
    assert.equal((await rawJson()).device_types[0].params[2].default, false);
});

test("Esc in the dialog of x of a parameter keeps the parameter and the device values (#193, #276, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    await page.click('[data-del-par="0|0"]');
    await dialog("Remove the parameter Model?");
    await page.keyboard.press("Escape");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    assert.equal(await page.inputValue(pp(0, 0, "name")), "Model");
    assert.equal(await page.isVisible("#bar"), false, "no change");
});

test("+ parameter on a type without params adds the key; x of the last parameter removes it (#276, #332)", async () => {
    await open({ config: TYPE_DOCS.none() });
    await tab("config");
    await page.click("#add-dt");
    assert.equal(await page.textContent("#tbody-0 p[data-perr]"), "This type has no parameters.");
    assert.equal(await page.textContent("#tbody-0 .cnt"), "0 of 8");
    await page.click('[data-add-par="0"]');
    assert.equal(await page.inputValue(pp(0, 0, "name")), "Param1");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "device_types.0.params.0.name");
    await tab("json");
    assert.deepEqual((await rawJson()).device_types[0].params, [{ name: "Param1", type: "string" }]);
    await tab("config");
    await page.click('[data-del-par="0|0"]');
    assert.equal(await page.textContent("#tbody-0 p[data-perr]"), "This type has no parameters.");
    await tab("json");
    assert.equal("params" in (await rawJson()).device_types[0], false, "no empty list");
});

test("the parameter fields of a device follow a new name and type of a parameter of its type (#276, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    assert.equal(await page.inputValue(dpar(1, "Model")), "P-200");
    assert.equal(await page.getAttribute(dpar(1, "Rated kW"), "placeholder"), "7.5");
    // a typed value of a device parameter moves with a new name of the parameter
    await page.fill(dpar(1, "Model"), "P-999");
    await page.fill(dpar(1, "Rated kW"), "9");
    await commit(pp(0, 0, "name"), "Series");
    assert.equal(await page.locator(dpar(1, "Model")).count(), 0);
    assert.equal(await page.inputValue(dpar(1, "Series")), "P-999");
    assert.equal(await page.inputValue(dpar(1, "Rated kW")), "9");
    assert.equal(await page.$eval(dpar(1, "Series"), (e) => e.labels[0].textContent), "Series");
    await tab("json");
    assert.deepEqual((await rawJson()).devices[1].params, { Series: "P-999", "Rated kW": 9 });
    await tab("config");
    await page.selectOption(pp(0, 1, "type"), "bool");
    assert.equal(await page.$eval(dpar(1, "Rated kW"), (e) => e.tagName), "SELECT");
    // the typed 9 is not a bool: the select keeps it as an invalid option until a selection (#310)
    assert.deepEqual(await page.$$eval(`${dpar(1, "Rated kW")} option`, (os) => os.map((o) => o.textContent)), ["Default (no)", "Yes", "No", "9 (not valid)"]);
    await page.selectOption(dpar(1, "Rated kW"), "true");
    await page.click('[data-add-par="0"]');
    assert.equal(await page.inputValue(dpar(1, "Param3")), "");
    await tab("json");
    assert.deepEqual((await rawJson()).devices[1].params, { Series: "P-999", "Rated kW": true });
});

test("at 390 px the card Device types with 8 parameters does not scroll the page to the side (#276, #332)", async () => {
    await open({ config: TYPE_DOCS.two() });
    await page.setViewportSize({ width: 390, height: 844 });
    await tab("config");
    await page.click("#cc-open");
    assert.equal(await page.isVisible(pp(1, 7, "default")), true);
    assert.ok(await pageWidth() <= 390, "8 parameters");
    await validateWith((j) => { j.device_types[1].params[7].name = ""; });
    await page.locator(`${pp(1, 7, "name")} + .ferr`).waitFor();
    assert.ok(await pageWidth() <= 390, "an error at a parameter");
});

test("Enter and Space on the header of a type row open and close the row (#213, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    const b = '[data-tcc="0"]';
    await page.focus(b);
    await page.keyboard.press("Enter");
    assert.equal(await page.isVisible("#tbody-0"), false);
    assert.equal(await page.getAttribute(b, "aria-expanded"), "false");
    await page.keyboard.press("Space");
    assert.equal(await page.isVisible("#tbody-0"), true);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.tcc), "0", "the header keeps the focus");
});

// the old name of a rename is the name of the last draw (refOf): a second rename must find it
test("a second rename of a type and of a parameter goes to the devices too (#213, #276, #332)", async () => {
    await open({ config: TYPE_DOCS.two() });
    await tab("config");
    await page.click("#cc-open");
    for (const v of ["Pumps", "Pumps2"]) {
        await commit(dtName(0), v);
        await waitText(dtHead(0), new RegExp(`^${v}$`));
    }
    for (const v of ["Series", "Serial"]) {
        await commit(pp(0, 0, "name"), v);
        await page.locator(dpar(1, v)).waitFor();
    }
    assert.equal(await page.inputValue('[data-p="devices.1.type"]'), "Pumps2");
    assert.equal(await page.inputValue('[data-p="devices.2.type"]'), "Pumps2");
    assert.match(await page.textContent("#tbody-0 .used"), /^Used by 2 devices: Pump1, Pump2$/);
    await tab("json");
    const j = await rawJson();
    assert.deepEqual([j.device_types[0].name, j.devices[1].type, j.devices[2].type], ["Pumps2", "Pumps2", "Pumps2"]);
    assert.deepEqual(j.devices[1].params, { Serial: "P-200" });
});

test("a rename of a type and back to its name gives no change (#213, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    for (const v of ["Pumps", "PumpType"]) {
        await commit(dtName(0), v);
        await waitText(dtHead(0), new RegExp(`^${v}$`));
    }
    assert.equal(await page.isVisible("#tbody-0"), true);
    await noChanges();
});

// the rows and the parameters draw by index: after a removal in the middle, each field must show
// the values of its new item, also when the kind of the field changes (checkbox, number, text)
test("x of a type or a parameter in the middle: the next rows and parameters show their own values (#213, #276, #332)", async () => {
    await open({ config: fullWith((d) => {
        d.device_types.push(
            { name: "Spare", params: [{ name: "S", type: "string", default: "s1" }, { name: "I", type: "int64", default: 3 }, { name: "F", type: "float64", default: 2.5 }, { name: "B", type: "bool", default: true }], tags: uintTags(2) },
            { name: "Third", params: [{ name: "Z", type: "bool" }], tags: uintTags(1) });
    }) });
    await tab("config");
    await page.click("#cc-open");
    await page.click('[data-tcc="2"]');
    // x of the parameter I: F and B move up
    await page.click('[data-del-par="1|1"]');
    const row = async (k) => [await page.inputValue(pp(1, k, "name")), await page.inputValue(pp(1, k, "type")), await page.$eval(pp(1, k, "default"), (e) => e.type)];
    assert.deepEqual(await row(1), ["F", "float64", "text"]);
    assert.equal(await page.inputValue(pp(1, 1, "default")), "2.5");
    assert.deepEqual(await row(2), ["B", "bool", "checkbox"]);
    assert.equal(await page.isChecked(pp(1, 2, "default")), true);
    assert.equal(await page.locator(pp(1, 3, "name")).count(), 0);
    assert.equal(await page.textContent("#tbody-1 .cnt"), "3 of 8");
    // x of the type Spare: Third moves up, closed, with its own fields
    await page.click('[data-del-dt="1"]');
    assert.equal(await page.textContent(dtHead(1)), "Third");
    assert.equal(await page.getAttribute('[data-tcc="1"]', "aria-expanded"), "false");
    assert.equal(await page.isVisible("#tbody-1"), false);
    await page.click('[data-tcc="1"]');
    assert.equal(await page.inputValue(dtName(1)), "Third");
    assert.deepEqual([await page.inputValue(pp(1, 0, "name")), await page.$eval(pp(1, 0, "default"), (e) => e.type), await page.isChecked(pp(1, 0, "default"))], ["Z", "checkbox", false]);
    assert.equal(await page.locator(pp(1, 1, "name")).count(), 0);
    assert.equal(await page.locator('[data-p^="device_types.1.tags."][data-p$=".name"]').count(), 1);
    assert.equal(await page.textContent('#f-dt > [data-dt="1"] .dhd .tsum'), "1 tag · used by no device");
    await tab("json");
    const j = await rawJson();
    assert.deepEqual(j.device_types.map((t) => t.name), ["PumpType", "Third"]);
    assert.deepEqual(j.device_types[1], { name: "Third", params: [{ name: "Z", type: "bool" }], tags: uintTags(1) });
});

// q8 of the decisions of #310 for the type of a parameter
test("a parameter type that the parser refuses stays until a selection; then the default follows (#276, #310, #332)", async () => {
    await open({ config: fullWith((d) => { d.device_types[0].params.push({ name: "Q", type: "x", default: "12" }); }) });
    await tab("config");
    await page.click("#cc-open");
    const t = pp(0, 2, "type");
    assert.equal(await page.inputValue(t), "x");
    assert.equal(await page.textContent(`${t} option:checked`), "(invalid value)");
    await page.fill('[data-p="devices.0.name"]', "Meter2");
    await page.click('[data-add-par="0"]');
    assert.equal(await page.inputValue(t), "x", "a new draw keeps the value");
    await tab("json");
    assert.deepEqual((await rawJson()).device_types[0].params[2], { name: "Q", type: "x", default: "12" });
    await tab("config");
    await page.selectOption(t, "int64");
    assert.equal(await page.locator(`${t} option[value="x"]`).count(), 0, "no invalid option after a selection");
    assert.equal(await page.inputValue(pp(0, 2, "default")), "12");
    await tab("json");
    assert.deepEqual((await rawJson()).device_types[0].params[2], { name: "Q", type: "int64", default: 12 });
});

// the review of part 2 of #332: the regression that code-review found (it passes on main)
test("while a type name is typed, its devices keep their tags, their topic and the summary of the row (#170, #213, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    const dev = '#f-dev [data-dev="1"] .dhd .tsum', row = '#f-dt [data-dt="0"] .dhd .tsum', topic = '[data-topic="1"]';
    const before = [await page.textContent(dev), await page.textContent(topic)];
    await page.fill(dtName(0), "Pumps");
    await waitText(row, /^4 tags · used by Pump1$/, "attached");
    assert.deepEqual([await page.textContent(dev), await page.textContent(topic)], before, "the device summary and the UMH topic");
    assert.match(before[0], /4 tags/);
    assert.match(before[1], /\._raw\.Speed$/);
});

/* Issue #332, part 3: the card Devices and tags (the device rows of renderForms(), the field Device
 * type, the parameters of a device, More device settings, the topic line, + device and Remove
 * device) and the card Modbus test read move to Preact components. These tests examine the
 * behaviour on main (458c95f): the move must keep it, except the test of decision A1 (see its
 * comment). The tests of parts 1 and 2 already examine the tag tables, Make a type from these
 * tags, Go to the type, (none) after a type and the parameter fields after a change of the type. */
const DEV_DOM = join(ROOT, "idf/test/web/fixtures/device-card.json");
/** The control of the key @p k of the device @p i (data-p, the attribute of keyControl()). One
 *  selector, not the list of keyControl(), so that it can start a longer selector ("+ .ferr"). */
const dv = (i, k) => `[data-p="devices.${i}.${k}"]`;
const DEV_SUM = '.card.cc[data-cc="dev"] > h2.ch > .tsum', DEV_COLL = '.card.cc[data-cc="dev"] > h2.ch > button.coll';
/** The header button of the device row with the name @p n (it opens and closes the row). */
const devBtn = (n) => page.locator("#f-dev").getByRole("button", { name: n, exact: true });
/** The rows @p ns open or closed: aria-expanded of their header buttons. */
const devOpen = (ns) => Promise.all(ns.map((n) => devBtn(n).getAttribute("aria-expanded")));
/** A new load of the page, with the Configuration tab after the answer of GET /api/config. */
async function reloadConfig() {
    const c = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/config");
    await page.reload();
    await c;
    await tab("config");
}
/** The bodies of the requests POST /api/modbus/read that the mock got. */
const mbReads = () => mock.requests.filter((r) => r.path === "/api/modbus/read").map((r) => JSON.parse(r.body));
const devRow = (i) => page.locator(`#f-dev > [data-dev="${i}"]`);
const devSum = (i) => `#f-dev > [data-dev="${i}"] .dhd .tsum`;
const devHead = (i) => `#f-dev > [data-dev="${i}"] .coll .ct`;
/** The button "More device settings" of the device @p i (its text has the caret and the count). */
const dmore = (i) => devRow(i).getByRole("button", { name: /More device settings/ });
/** The text of the options of the select @p sel. */
const optTexts = (sel) => page.$eval(sel, (e) => [...e.options].map((o) => o.textContent));
const METER = { name: "Meter", params: [{ name: "On", type: "bool", default: true }, { name: "N", type: "int64", default: 5 },
    { name: "F", type: "float64" }, { name: "S", type: "string" }, { name: "Off", type: "bool" }], tags: uintTags(2) };
const DEV_DOCS = {
    full: () => undefined,
    none: () => fullWith((d) => { delete d.devices; }),
    odd: () => fullWith((d) => {
        d.device_types.push({ name: "Bools", params: [{ name: "On", type: "bool" }], tags: uintTags(1) });
        d.devices = [
            { name: 7, unit_id: "2", enabled: "yes", poll_ms: "x", offline_after: "3", type: 5, params: "p" },
            { name: "Pump1", unit_id: 2, type: "PumpType", params: { Model: 1, "Rated kW": "x" } },
            "x",
            { name: "B", unit_id: 3, type: "Bools", params: { On: "x" } },
            { name: "Lost", unit_id: 4, type: "Nope" },
        ];
    }),
    many: () => fullWith((d) => {
        d.device_types = [METER];
        d.devices = [
            { name: "A", unit_id: 1, tags: uintTags(1) },
            { name: "B", unit_id: 4, enabled: false, poll_ms: 500, max_gap: 2, tags: uintTags(2) },
            { name: "C", unit_id: 5, type: "Meter", params: { On: false, N: 9, S: "x" } },
        ];
    }),
};
for (const [name, doc] of Object.entries(DEV_DOCS)) {
    test(`the cards Devices and tags and Modbus test read keep the DOM of main (${name}, #332)`, async () => {
        await open({ config: doc() });
        await tab("config");
        const got = await fieldDom(["#f-dev", "#ccb-mbr"], true);
        got.sum = await page.textContent(DEV_SUM);
        got.rows = await page.$$eval("#f-dev > [data-dev]", (cs) => cs.map((c) => [c.querySelector(".coll .ct").textContent, c.querySelector(".dhd .tsum").textContent]));
        got.add = await page.textContent("#add-dev");
        // the document odd has values of a wrong type: decision A1 has its own test below
        if (name !== "odd") await noChanges();
        await sameDom(DEV_DOM, name, got, ["#f-dev", "#ccb-mbr", "sum", "rows", "add"]);
    });
}

test("each field of a device writes its key; a change and its undo give no change (#197, #332)", async () => {
    await open();
    await tab("config");
    const undo = [["name", "M", "Meter1"], ["unit_id", "9", "1"], ["poll_ms", "5", "1000"], ["offline_after", "", "3"]];
    for (const [k, a, b] of undo) {
        await page.fill(dv(0, k), a);
        await page.fill(dv(0, k), b);
    }
    await page.uncheck(dv(0, "enabled"));
    await page.check(dv(0, "enabled"));
    await page.check(dv(1, "enabled"));
    await page.uncheck(dv(1, "enabled"));
    await dmore(0).click();
    await page.fill(dv(0, "slow_poll_ms"), "");
    await page.fill(dv(0, "slow_poll_ms"), "10000");
    await page.uncheck(dv(0, "block_reads"));
    await page.check(dv(0, "block_reads"));
    await noChanges();

    await page.fill(dv(0, "name"), "M2");
    await page.fill(dv(0, "unit_id"), "7");
    await page.fill(dv(0, "poll_ms"), "500");
    await page.fill(dv(0, "offline_after"), "5");
    await page.uncheck(dv(0, "enabled"));
    await page.fill(dv(0, "slow_poll_ms"), "6000");
    await page.fill(dv(0, "max_gap"), "");
    await page.uncheck(dv(0, "block_reads"));
    await page.check(dv(0, "write_multiple"));
    // a device without these keys: a checkbox writes its key also at its default
    await dmore(1).click();
    await page.fill(dv(1, "slow_poll_ms"), "2000");
    await page.fill(dv(1, "max_gap"), "3");
    await page.uncheck(dv(1, "block_reads"));
    await page.check(dv(1, "write_multiple"));
    await tab("json");
    const j = await rawJson(), want = exported();
    Object.assign(want.devices[0], { name: "M2", unit_id: 7, poll_ms: 500, offline_after: 5, enabled: false, slow_poll_ms: 6000, block_reads: false, write_multiple: true });
    delete want.devices[0].max_gap;
    Object.assign(want.devices[1], { slow_poll_ms: 2000, max_gap: 3, block_reads: false, write_multiple: true });
    assert.deepEqual(j.devices, want.devices);
});

test("Enabled off shows the notice and the dashed border, and writes enabled false (#214, #332)", async () => {
    await open({ config: DEV_DOCS.many() });
    await tab("config");
    const note = (i) => devRow(i).getByText(/^Disabled\. The gateway does not poll this device and sends no DBIRTH\. The validation still examines it\.$/);
    const border = (i) => page.$eval(dv(i, "enabled"), (e) => getComputedStyle(e.closest(".card")).borderTopStyle);
    assert.deepEqual([await note(0).isVisible(), await border(0)], [false, "solid"]);
    assert.deepEqual([await note(1).isVisible(), await border(1)], [true, "dashed"]);
    await page.uncheck(dv(0, "enabled"));
    assert.deepEqual([await note(0).isVisible(), await border(0)], [true, "dashed"]);
    await waitText(devSum(0), /^unit 1 · 1 tag · disabled$/, "attached");
    await page.check(dv(0, "enabled"));
    assert.deepEqual([await note(0).isVisible(), await border(0)], [false, "solid"]);
    await page.check(dv(1, "enabled"));
    assert.deepEqual([await note(1).isVisible(), await border(1)], [false, "solid"]);
    await page.uncheck(dv(2, "enabled"));
    await tab("json");
    const j = await rawJson();
    assert.equal("enabled" in j.devices[0], false, "a click back at the default adds no key");
    assert.equal(j.devices[1].enabled, true);
    assert.equal(j.devices[2].enabled, false);
    // a new draw keeps the notice and the border of a disabled device
    await tab("config");
    assert.deepEqual([await note(2).isVisible(), await border(2)], [true, "dashed"]);
    assert.deepEqual([await note(1).isVisible(), await border(1)], [false, "solid"]);
});

test("the field Device type asks first for a device with own tags; Cancel keeps them, OK uses the type (#193, #213, #276, #332)", async () => {
    await open({ config: fullWith((d) => {
        d.device_types.push({ name: "T2", tags: uintTags(2) });
        d.devices.push({ name: "Empty", unit_id: 3, tags: [] });
    }) });
    await tab("config");
    await page.click("#cc-open");
    assert.deepEqual(await optTexts(dv(0, "type")), ["(none: own tags)", "PumpType", "T2"]);
    await page.selectOption(dv(0, "type"), "PumpType");
    await dialog("Use the tags of the type PumpType?");
    assert.equal(await page.textContent("#dlg-b .fact"), "Meter1 · 4 own tags");
    assert.equal(await page.textContent("#dlg-ok"), "Use the type PumpType");
    assert.match(await page.textContent("#dlg-b"), /Meter1 then uses the 4 tags of the device type PumpType\.The 4 own tags of Meter1 go away when you save\.To keep them, select Cancel, then use Make a type from these tags\.$/);
    await page.click("#dlg-no");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    assert.equal(await page.inputValue(dv(0, "type")), "", "Cancel selects (none) again");
    assert.equal(await page.locator('[data-del-tag^="devices.0|"]').count(), 4);
    await tab("json");
    assert.deepEqual((await rawJson()).devices[0], exported().devices[0], "Cancel changes nothing");
    await tab("config");

    await page.selectOption(dv(0, "type"), "PumpType");
    await (await dialog("Use the tags of the type PumpType?")).click();
    await page.locator(dpar(0, "Model")).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "devices.0.type", "the select keeps the focus");
    assert.equal(await page.locator('[data-del-tag^="devices.0|"]').count(), 0, "no tag table");
    assert.equal(await devRow(0).locator(".tinfo").textContent(), "Tags: the 4 tags of the device type PumpType. Edit them in the card Device types. Go to the type PumpType");
    assert.deepEqual([await page.inputValue(dpar(0, "Model")), await page.getAttribute(dpar(0, "Model"), "placeholder")], ["", "P-100"]);
    assert.equal(await devRow(0).getByRole("button", { name: "Make a type from these tags" }).count(), 0);
    assert.equal(await devRow(0).getByRole("button", { name: "+ tag" }).count(), 0);
    // a device without own tags does not ask; another type removes the values of the parameters
    await page.selectOption(dv(2, "type"), "T2");
    await page.selectOption(dv(1, "type"), "T2");
    assert.equal(await page.locator("#dlg[open]").count(), 0, "no dialog");
    assert.equal(await page.locator(dpar(1, "Model")).count(), 0);
    await tab("json");
    const j = await rawJson(), want = exported();
    assert.deepEqual(j.devices[0], (({ tags, ...d }) => ({ ...d, type: "PumpType" }))(want.devices[0]));
    assert.deepEqual(j.devices[1], (({ params, ...d }) => ({ ...d, type: "T2" }))(want.devices[1]));
    assert.deepEqual(j.devices[2], { name: "Empty", unit_id: 3, type: "T2" });
});

test("the parameters of a device: placeholders, the bool select, and the values that each field writes (#276, #332)", async () => {
    await open({ config: DEV_DOCS.many() });
    await tab("config");
    const ph = (n) => page.getAttribute(dpar(2, n), "placeholder");
    assert.deepEqual([await page.inputValue(dpar(2, "N")), await ph("N")], ["9", "5"]);
    assert.deepEqual([await page.inputValue(dpar(2, "F")), await ph("F")], ["", "0"]);
    assert.deepEqual([await page.inputValue(dpar(2, "S")), await ph("S")], ["x", ""]);
    assert.deepEqual([await page.getAttribute(dpar(2, "S"), "maxlength"), await page.getAttribute(dpar(2, "N"), "maxlength")], ["63", null]);
    assert.deepEqual(await optTexts(dpar(2, "On")), ["Default (yes)", "Yes", "No"]);
    assert.deepEqual(await optTexts(dpar(2, "Off")), ["Default (no)", "Yes", "No"]);
    assert.deepEqual([await page.inputValue(dpar(2, "On")), await page.inputValue(dpar(2, "Off"))], ["false", ""]);
    assert.deepEqual(await page.$$eval("[data-dpar]", (es) => es.map((e) => e.labels[0].textContent)), ["On", "N", "F", "S", "Off"]);
    assert.match(await page.textContent('[data-perr="devices.2.params"]'), /^Parameters/);
    await page.fill(dpar(2, "N"), "abc");
    await page.fill(dpar(2, "F"), "1.5");
    await page.fill(dpar(2, "S"), "");
    await page.selectOption(dpar(2, "On"), "");
    await page.selectOption(dpar(2, "Off"), "true");
    await tab("json");
    assert.deepEqual((await rawJson()).devices[2].params, { N: "abc", F: 1.5, Off: true }, "a text that is not a number stays as text");
    await tab("config");
    await page.selectOption(dpar(2, "On"), "false");
    await page.selectOption(dpar(2, "Off"), "");
    await page.fill(dpar(2, "N"), " 12 ");
    await tab("json");
    assert.deepEqual((await rawJson()).devices[2].params, { On: false, N: 12, F: 1.5 });
    await tab("config");
    await page.selectOption(dpar(2, "On"), "");
    await page.fill(dpar(2, "N"), "");
    await page.fill(dpar(2, "F"), " ");
    await tab("json");
    assert.equal("params" in (await rawJson()).devices[2], false, "no value: no key");
    // a stored value of a wrong type for a bool stays until a selection
    await editJson((j) => { j.devices[2].params = { On: "x", N: 9 }; });
    assert.deepEqual(await optTexts(dpar(2, "On")), ["Default (yes)", "Yes", "No", "x (not valid)"]);
    assert.equal(await page.$eval(dpar(2, "On"), (e) => e.selectedOptions[0].textContent), "x (not valid)");
    await page.fill(dv(2, "name"), "C2");
    await tab("json");
    assert.deepEqual((await rawJson()).devices[2].params, { On: "x", N: 9 });
});

test("More device settings: the count, the slow poll placeholder that follows Poll interval, and its open state (#197, #332)", async () => {
    await open();
    await tab("config");
    assert.equal(await dmore(0).textContent(), "▸ More device settings (4)");
    assert.equal(await dmore(0).getAttribute("aria-expanded"), "false");
    assert.equal(await page.isVisible(dv(0, "slow_poll_ms")), false);
    assert.equal(await dmore(1).textContent(), "▸ More device settings");
    await dmore(1).click();
    assert.equal(await dmore(1).textContent(), "▾ More device settings");
    assert.equal(await dmore(1).getAttribute("aria-expanded"), "true");
    assert.equal(await page.isVisible(dv(1, "slow_poll_ms")), true);
    const slow = () => page.getAttribute(dv(1, "slow_poll_ms"), "placeholder");
    assert.equal(await slow(), "10000", "10 × the default poll interval");
    assert.equal(await page.getAttribute(dv(1, "max_gap"), "placeholder"), "0");
    assert.deepEqual([await page.isChecked(dv(1, "block_reads")), await page.isChecked(dv(1, "write_multiple"))], [true, false]);
    await page.fill(dv(1, "poll_ms"), "500");
    assert.equal(await slow(), "5000");
    await page.fill(dv(1, "poll_ms"), "1000000");
    assert.equal(await slow(), "3600000", "at most 1 h");
    await page.fill(dv(1, "poll_ms"), "");
    assert.equal(await slow(), "10000");
    await page.fill(dv(1, "max_gap"), "2");
    await waitText(`#f-dev > [data-dev="1"] .dmore`, /^▾ More device settings \(1\)$/, "attached");
    await page.check(dv(1, "write_multiple"));
    assert.equal(await dmore(1).textContent(), "▾ More device settings (2)");
    await page.uncheck(dv(1, "block_reads"));
    assert.equal(await dmore(1).textContent(), "▾ More device settings (3)");
    await page.check(dv(1, "block_reads"));
    assert.equal(await dmore(1).textContent(), "▾ More device settings (2)", "a checkbox back at its default without the key");
    // the panel stays open after a new draw; Remove device closes all the panels
    await page.click("#add-dev");
    assert.equal(await page.isVisible(dv(1, "max_gap")), true);
    assert.equal(await dmore(1).textContent(), "▾ More device settings (2)");
    assert.equal(await dmore(2).textContent(), "▸ More device settings");
    await devRow(2).getByRole("button", { name: "Remove device" }).click();
    assert.equal(await dmore(1).textContent(), "▸ More device settings (2)");
    assert.equal(await page.isVisible(dv(1, "max_gap")), false);
    // Enter on the button opens the panel
    await dmore(0).focus();
    await page.keyboard.press("Enter");
    assert.equal(await dmore(0).textContent(), "▾ More device settings (4)");
    assert.deepEqual([await page.inputValue(dv(0, "slow_poll_ms")), await page.getAttribute(dv(0, "slow_poll_ms"), "placeholder")], ["10000", "10000"]);
});

test("the topic line gives the Sparkplug topic with its bytes and the UMH topic; a level with _ is red (#170, #332)", async () => {
    await open();
    await tab("config");
    const t = () => page.textContent('[data-topic="0"]');
    await page.fill(dv(0, "name"), "_Zähler");
    assert.equal(await t(), "Sparkplug: spBv1.0/Plant1/DDATA/GW01/acme:berlin:_Zähler (20 bytes)UMH: umh.v1.acme.berlin._Z_hler._raw.Voltage");
    assert.deepEqual(await page.$$eval('[data-topic="0"] .bad', (es) => es.map((e) => [e.textContent, e.title])),
        [["_Z_hler", "UMH Core reads a level that starts with _ as the data contract"]]);
    await page.fill(dv(0, "name"), "a:b.c");
    assert.match(await t(), /\(17 bytes\)UMH: umh\.v1\.acme\.berlin\.a\.b\.c\._raw\.Voltage$/);
    assert.equal(await page.locator('[data-topic="0"] .bad').count(), 0);
    // without a device prefix the device ID is the name
    await editJson((j) => { delete j.sparkplug.device_prefix; });
    assert.equal(await t(), "Sparkplug: spBv1.0/Plant1/DDATA/GW01/a:b.c (5 bytes)UMH: umh.v1.a.b.c._raw.Voltage");
});

test("+ device skips the units in use and the local unit; Remove device of each device leaves an empty list (#289, #332)", async () => {
    await open({ config: fullWith((d) => { d.modbus_tcp.local_unit_id = 3; d.devices[0].name = "dev1"; }) });
    await tab("config");
    await page.click("#add-dev");
    assert.deepEqual([await page.inputValue(dv(2, "name")), await page.inputValue(dv(2, "unit_id"))], ["Dev2", "4"]);
    assert.equal(await page.isVisible(dv(2, "name")), true, "the new row is open");
    assert.equal(await page.inputValue(tg("devices.2", 0, "name")), "Tag1");
    assert.equal(await page.textContent(devHead(2)), "Dev2");
    assert.equal(await page.textContent(devSum(2)), "unit 4 · 1 tag");
    assert.equal(await page.textContent(DEV_SUM), "3 devices · 9 tags");
    for (let n = 3; n > 0; n--) {
        assert.equal(await page.locator("#f-dev > [data-dev]").count(), n);
        await devRow(0).getByRole("button", { name: "Remove device" }).click();
    }
    assert.equal(await page.locator("#f-dev > [data-dev]").count(), 0);
    assert.equal(await page.textContent(DEV_SUM), "0 devices · 0 tags");
    await tab("json");
    assert.deepEqual((await rawJson()).devices, []);
    await tab("config");
    await page.click("#add-dev");
    assert.deepEqual([await page.inputValue(dv(0, "name")), await page.inputValue(dv(0, "unit_id"))], ["Dev1", "1"]);
});

test("a device row opens and closes, and its state stays after a new load of the page (#222, #332)", async () => {
    await open();
    await tab("config");
    assert.equal(await devBtn("Meter1").getAttribute("aria-expanded"), "true");
    await devBtn("Meter1").click();
    assert.equal(await devBtn("Meter1").getAttribute("aria-expanded"), "false");
    assert.equal(await devBtn("Meter1").locator(".car").textContent(), "▸");
    assert.equal(await page.isVisible(dv(0, "name")), false);
    assert.equal(await page.textContent(devSum(0)), "unit 1 · 4 tags", "a closed row shows its summary");
    assert.equal(await page.isVisible(dv(1, "name")), true, "the other row stays open");
    await reloadConfig();
    assert.equal(await page.isVisible(dv(0, "name")), false, "closed after a new load");
    assert.equal(await page.isVisible(dv(1, "name")), true);
    await devBtn("Meter1").click();
    assert.equal(await page.isVisible(dv(0, "name")), true);
    await reloadConfig();
    assert.equal(await page.isVisible(dv(0, "name")), true, "open after a new load");
    // Close all and Open all also close and open the device rows
    await page.click("#cc-close");
    await page.click('.card.cc[data-cc="dev"] > h2.ch > button.coll');
    assert.deepEqual([await page.isVisible(dv(0, "name")), await page.isVisible(dv(1, "name"))], [false, false]);
    await page.click("#cc-open");
    assert.deepEqual([await page.isVisible(dv(0, "name")), await page.isVisible(dv(1, "name"))], [true, true]);
});

test("the header and the summary of a device row follow its typed fields (#222, #332)", async () => {
    await open();
    await tab("config");
    await page.fill(dv(0, "unit_id"), "9");
    await waitText(devSum(0), /^unit 9 · 4 tags$/, "attached");
    await page.fill(dv(0, "name"), "");
    await waitText(devHead(0), /^Device 1$/, "attached");
    await page.fill(dv(0, "name"), "M7");
    await waitText(devHead(0), /^M7$/, "attached");
    await page.check(dv(1, "enabled"));
    await waitText(devSum(1), /^unit 2 · type PumpType · 4 tags$/, "attached");
    await page.click('.card.cc[data-cc="dev"] > h2.ch > button.coll');
    assert.equal(await page.textContent(DEV_SUM), "2 devices · 8 tags");
});

test("errors show at the device fields, in the panel More device settings and at the parameters (#191, #276, #332)", async () => {
    await open();
    await tab("config");
    await page.locator("#f-dev").getByRole("button", { name: "Meter1", exact: true }).click();
    await validateWith((j) => { j.devices[0].unit_id = 300; });
    await page.locator(`${dv(0, "unit_id")} + .ferr`).waitFor();
    assert.match(await page.textContent(`${dv(0, "unit_id")} + .ferr`), /^Value 300 out of range \[1, 247\]/);
    assert.equal(await page.isVisible(dv(0, "unit_id")), true, "the closed row opens");
    assert.equal(await page.textContent('.card.cc[data-cc="dev"] > h2.ch > .ebadge'), "1 error");
    await validateWith((j) => { j.devices[0].unit_id = 1; j.devices[1].slow_poll_ms = 1; });
    await page.locator(`${dv(1, "slow_poll_ms")} + .ferr`).waitFor();
    assert.equal(await dmore(1).getAttribute("aria-expanded"), "true", "the panel opens");
    assert.match(await page.textContent("#msg"), /^1 error: Pump1 · Slow poll interval \(ms\)/);
    await validateWith((j) => { delete j.devices[1].slow_poll_ms; j.devices[1].params["Rated kW"] = "x"; });
    await page.locator(`${dpar(1, "Rated kW")} + .ferr`).waitFor();
    // #373: the error tells the stored type and the action
    assert.equal(await page.textContent(`${dpar(1, "Rated kW")} + .ferr`), 'The stored value is the text "x", not a number. Type the value again.');
    assert.match(await page.textContent("#msg"), /^1 error: Pump1 · Rated kW/);
    await validateWith((j) => { j.devices[1].params = { Nope: 1 }; });
    const e = page.locator('[data-perr="devices.1.params"] + .ferr');
    await e.waitFor();
    // main shows the message without the name of the parameter (Nope): the end of the text only
    assert.match(await e.textContent(), /he device type 'PumpType' has no parameter with this name$/);
});

test("device edits count in the bar of changes and go in the body of Save and restart; Discard draws them again (#332)", async () => {
    await open();
    await tab("config");
    await page.fill(dv(0, "name"), "Meter9");
    await page.uncheck(dv(0, "enabled"));
    await page.fill(dpar(1, "Rated kW"), "9");
    await waitText("#b-chg", /^3 changes, not saved$/);
    await discard();
    await waitText(devHead(0), /^Meter1$/, "attached");
    assert.equal(await page.inputValue(dv(0, "name")), "Meter1");
    assert.equal(await page.isChecked(dv(0, "enabled")), true);
    assert.equal(await devRow(0).getByText(/^Disabled\./).isVisible(), false);
    assert.equal(await page.inputValue(dpar(1, "Rated kW")), "");
    await noChanges();
    await page.fill(dv(0, "name"), "Meter9");
    await page.fill(dv(1, "unit_id"), "7");
    await page.fill(dpar(1, "Rated kW"), "9");
    await waitText("#b-chg", /^3 changes, not saved$/);
    await save();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    const want = exported();
    want.devices[0].name = "Meter9";
    want.devices[1].unit_id = 7;
    want.devices[1].params["Rated kW"] = 9;
    assert.deepEqual(saved().devices, want.devices);
});

test("at 390 px the device card with its panels and parameters does not scroll the page to the side (#332)", async () => {
    await open({ config: DEV_DOCS.many() });
    await page.setViewportSize({ width: 390, height: 844 });
    await tab("config");
    for (let i = 0; i < 3; i++) await dmore(i).click();
    assert.ok(await pageWidth() <= 390, "the page does not scroll to the side");
});

// decision A1 of the product owner (2026-12-03): a component does not convert a stored value of a
// wrong type when the form only shows it. This test fails on main: readForms() converts "2" to 2.
// The move of the card removed the test of the old rule ("readForms() keeps the rules of main").
test("a stored value of a wrong type in a device stays when the form only shows it (A1, #332)", async () => {
    await open();
    await editJson((j) => { j.devices[1].unit_id = "2"; j.devices[1].offline_after = "3"; });
    await page.fill(dv(0, "name"), "Meter2");
    await tab("json");
    const d = (await rawJson()).devices[1];
    assert.deepEqual([d.unit_id, d.offline_after], ["2", "3"]);
});

test("the Modbus test read sends the type and the word order, and shows the value or the error (#182, #332)", async () => {
    await open();
    await tab("config");
    assert.deepEqual(await optTexts("#mb-area"), ["coil", "discrete", "holding", "input"]);
    assert.deepEqual(await optTexts("#mb-type"), ["(none: raw values only)", "bool", "uint16", "int16", "uint32", "int32", "float32", "uint64", "int64", "float64", "string", "bytes"]);
    assert.equal(await page.$eval("#mb-wo", (e) => e.selectedOptions[0].textContent), "big (default)");
    assert.deepEqual(await Promise.all(["#mb-unit", "#mb-area", "#mb-addr", "#mb-count", "#mb-type", "#mb-wo"].map((s) => page.inputValue(s))),
        ["1", "holding", "0", "", "", "big"]);
    const bodies = mbReads;
    await page.click("#mb-read");
    await page.locator("#mb-msg.ok").getByText("Unit 1, holding 0: 100", { exact: true }).waitFor();
    mock.answer("POST /api/modbus/read", { ok: true, unit: 5, area: "input", address: 7, count: 2, values: [1, 2], type: "uint32", word_order: "little", value: 65538 });
    await page.fill("#mb-unit", "5");
    await page.selectOption("#mb-area", "input");
    await page.fill("#mb-addr", "7");
    await page.selectOption("#mb-type", "uint32");
    await page.selectOption("#mb-wo", "little");
    await page.click("#mb-read");
    await page.locator("#mb-msg.ok").getByText("Unit 5, input 7: 1 2 = 65538 (uint32, little)", { exact: true }).waitFor();
    mock.answer("POST /api/modbus/read", { ok: true, unit: 5, area: "input", address: 7, count: 4, values: [0, 0, 0, 0], type: "float64", word_order: "big", value: 0, value_text: "0.0" });
    await page.selectOption("#mb-wo", "big");
    await page.selectOption("#mb-type", "float64");
    await page.fill("#mb-count", "4");
    await page.click("#mb-read");
    await page.locator("#mb-msg.ok").getByText("Unit 5, input 7: 0 0 0 0 = 0.0 (float64, big)", { exact: true }).waitFor();
    mock.answer("POST /api/modbus/read", { ok: false, error: "no answer from unit 5" }, 504);
    await page.click("#mb-read");
    await page.locator("#mb-msg.bad").getByText("Error 504: no answer from unit 5", { exact: true }).waitFor();
    assert.equal(await page.isDisabled("#mb-read"), false);
    assert.deepEqual(bodies(), [
        { unit: 1, area: "holding", address: 0 },
        { unit: 5, area: "input", address: 7, type: "uint32", word_order: "little" },
        { unit: 5, area: "input", address: 7, count: 4, type: "float64", word_order: "big" },
        { unit: 5, area: "input", address: 7, count: 4, type: "float64", word_order: "big" },
    ]);
    // the card does not use the devices of the form
    await page.fill(dv(0, "unit_id"), "9");
    assert.equal(await page.inputValue("#mb-unit"), "5");
});

/* Issue #362: these parts of the cards Device types and Devices changed only at the next draw of
 * the form. The components of part 3 of #332 read the signals of the store. */
test("after a new name of a type and then Discard, the type row stays open (#362, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    await commit(dtName(0), "Pumps");
    await waitText(dtHead(0), /^Pumps$/, "attached");
    assert.equal(await page.isVisible("#tbody-0"), true, "open with the new name");
    await waitText("#b-chg", /^2 changes, not saved$/);
    await discard();
    await waitText(dtHead(0), /^PumpType$/, "attached");
    assert.equal(await page.isVisible("#tbody-0"), true, "open with the old name after Discard");
    assert.equal(await page.getAttribute('[data-tcc="0"]', "aria-expanded"), "true");
});

test("the placeholder of a parameter of a device follows a new default of the type at once (#362, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    assert.deepEqual([await page.getAttribute(dpar(1, "Model"), "placeholder"), await page.getAttribute(dpar(1, "Rated kW"), "placeholder")], ["P-100", "7.5"]);
    await page.fill('[data-p="device_types.0.params.0.default"]', "P-200");
    await page.fill('[data-p="device_types.0.params.1.default"]', "9.5");
    assert.deepEqual([await page.getAttribute(dpar(1, "Model"), "placeholder"), await page.getAttribute(dpar(1, "Rated kW"), "placeholder")], ["P-200", "9.5"]);
    await page.fill('[data-p="device_types.0.params.1.default"]', "");
    assert.equal(await page.getAttribute(dpar(1, "Rated kW"), "placeholder"), "0", "no default: 0");
});

test("Used by and Remove type of a type row follow the typed names of its devices (#362, #332)", async () => {
    await open({ config: TYPE_DOCS.two() });
    await tab("config");
    await page.click("#cc-open");
    await page.fill(dv(1, "name"), "Pump9");
    await page.fill(dv(2, "name"), "");
    assert.equal(await page.textContent("#tbody-0 .used"), "Used by 2 devices: Pump9, Device 3");
    assert.equal(await page.textContent('#f-dt > [data-dt="0"] .dhd .tsum'), "4 tags · used by Pump9, Device 3");
    assert.equal(await page.isDisabled('[data-del-dt="0"]'), true);
    assert.equal(await page.textContent("#dtu-0"), "Used by 2 devices. Give them another type first.");
    assert.equal(await page.textContent("#tbody-1 .used"), "Used by no device");
    assert.equal(await page.isDisabled('[data-del-dt="1"]'), false);
});

/* The code review of part 3 of #332 */
test("after a new name of a type, a closed row stays closed after Discard (#362, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    await commit(dtName(0), "Pumps");
    await waitText(dtHead(0), /^Pumps$/, "attached");
    await page.click('[data-tcc="0"]');
    assert.equal(await page.isVisible("#tbody-0"), false);
    await waitText("#b-chg", /^2 changes, not saved$/);
    await discard();
    await waitText(dtHead(0), /^PumpType$/, "attached");
    assert.equal(await page.isVisible("#tbody-0"), false, "the old name does not open the row");
    assert.equal(await page.getAttribute('[data-tcc="0"]', "aria-expanded"), "false");
});

test("an error of the field Device type shows at the field and in the badge of the card (#191, #213, #332)", async () => {
    await open();
    await tab("config");
    await validateWith((j) => { j.devices[1].type = "Nope"; });
    const e = page.locator(`${dv(1, "type")} + .ferr`);
    await e.waitFor();
    assert.match(await e.textContent(), /Nope/);
    assert.equal(await page.getAttribute(dv(1, "type"), "aria-invalid"), "true");
    assert.equal(await page.getAttribute(dv(1, "type"), "aria-describedby"), await e.getAttribute("id"));
    assert.match(await page.textContent('.card.cc[data-cc="dev"] > h2.ch > .ebadge'), /^\d+ errors?$/);
});

test("a Device type for a device item that is not an object makes the item an object with the type (#213, #332)", async () => {
    await open();
    const errs = [];
    page.on("pageerror", (x) => errs.push(x.message));
    await editJson((j) => { j.devices.push("x", null); });
    for (const i of [2, 3]) {
        await page.selectOption(dv(i, "type"), "PumpType");
        await page.locator(dpar(i, "Model")).waitFor();
    }
    await tab("json");
    assert.deepEqual((await rawJson()).devices.slice(2), [{ type: "PumpType" }, { type: "PumpType" }]);
    assert.deepEqual(errs, []);
});

/* The review of part 3 of #332: behaviour of the card Devices and tags and of the card Modbus test
 * read that the tests above do not examine. */
test("the UMH topic follows the first tag of the device or of its type at once, and gives <tag> without a tag (#170, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    const t = (i) => page.textContent(`[data-topic="${i}"]`);
    const raw = async (i) => (await t(i)).replace(/^.*\._raw\./s, "");
    // the metric name splits at its last ':', else at its last '/', else at its last '.'
    for (const [name, want] of [["grp/sub:volt", "grp.sub.volt"], ["a:b/c", "a.b_c"], ["a.b/c:d", "a.b.c.d"], ["x.y.z", "x.y.z"], ["w e", "w_e"]]) {
        await page.fill(tg("devices.0", 0, "name"), name);
        assert.equal(await raw(0), want, name);
    }
    // a device with a type: the first tag of the type, also while the user types it in the card Device types
    assert.equal(await raw(1), "Speed");
    await page.fill(tg("device_types.0", 0, "name"), "Flow");
    assert.equal(await raw(1), "Flow");
    assert.match(await t(0), /\._raw\.w_e$/, "the topic of the other device does not change");
    // a device without tags
    while (await page.locator('[data-del-tag="devices.0|0"]').count()) await page.click('[data-del-tag="devices.0|0"]');
    assert.equal(await raw(0), "_tag_");
    assert.match(await t(0), /^Sparkplug: spBv1\.0\/Plant1\/DDATA\/GW01\/acme:berlin:Meter1 \(18 bytes\)UMH: umh\.v1\.acme\.berlin\.Meter1\._raw\._tag_$/);
});

test("the Modbus test read: Reading… and a disabled button while the read waits, an answer that is not JSON, no answer, and the typed values stay (#182, #332)", async () => {
    await open();
    await tab("config");
    await page.fill("#mb-unit", "2");
    await page.fill("#mb-addr", "40");
    await page.fill("#mb-count", "3");
    await page.selectOption("#mb-area", "input");
    const readWith = async (h) => {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await page.route("**/api/modbus/read", h);
        await page.click("#mb-read");
    };
    const hold = deferred();
    await readWith(async (r) => { await hold.p; await r.continue(); });
    await page.locator("#mb-msg.mut").getByText("Reading…", { exact: true }).waitFor();
    assert.equal(await page.isDisabled("#mb-read"), true, "no second read while one runs");
    hold.release();
    await page.locator("#mb-msg.ok").getByText(/^Unit /).waitFor();
    assert.equal(await page.isDisabled("#mb-read"), false);
    // an answer without a JSON body
    await readWith((r) => r.fulfill({ status: 500, contentType: "text/plain", body: "boom" }));
    await page.locator("#mb-msg.bad").getByText("Error 500: no answer", { exact: true }).waitFor();
    // no answer from the gateway
    await readWith((r) => r.abort());
    await page.locator("#mb-msg.bad").getByText(/^Error 0: no answer from the gateway \(/).waitFor();
    assert.equal(await page.isDisabled("#mb-read"), false);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    // a new draw of the form (+ device, Discard) keeps the typed values and the result
    await page.click("#add-dev");
    await waitText("#b-chg", /^1 change, not saved$/);
    await discard();
    await page.locator('#f-dev > [data-dev="2"]').waitFor({ state: "detached" });
    assert.deepEqual(await shownAll(["#mb-unit", "#mb-area", "#mb-addr", "#mb-count"]), ["2", "input", "40", "3"]);
    assert.match(await page.textContent("#mb-msg"), /^Error 0: /);
    assert.deepEqual(mbReads(), [{ unit: 2, area: "input", address: 40, count: 3 }], "the mock got only the first read");
});

test("the closed state of a device row follows its name to another index, and Close all and Open all stay after a new load (#222, #213, #332)", async () => {
    await open({ config: TYPE_DOCS.two() });
    await tab("config");
    await devBtn("Pump1").click();
    assert.equal(await devBtn("Pump1").getAttribute("aria-expanded"), "false");
    // a new draw of the form: + device
    await page.click("#add-dev");
    assert.deepEqual(await devOpen(["Meter1", "Pump1", "Pump2", "Dev1"]), ["true", "false", "true", "true"]);
    // Remove device of Meter1: Pump1 is now the row 0, and stays closed
    await devRow(0).getByRole("button", { name: "Remove device" }).click();
    assert.equal(await page.textContent(devHead(0)), "Pump1");
    assert.deepEqual([await page.isVisible(dv(0, "name")), await page.isVisible(dv(1, "name"))], [false, true]);
    // a new load draws the stored document: Pump1 stays closed
    await reloadConfig();
    assert.deepEqual(await devOpen(["Meter1", "Pump1", "Pump2"]), ["true", "false", "true"]);
    // Close all closes the device rows and the type rows; the browser keeps it
    await page.click("#cc-open");
    await page.click("#cc-close");
    await reloadConfig();
    await page.click(DEV_COLL);
    await page.click("#dt-card > h2.ch > button.coll");
    /* the fields of the three device rows and the bodies of the two type rows */
    const rowsShown = () => Promise.all([dv(0, "name"), dv(1, "name"), dv(2, "name"), "#tbody-0", "#tbody-1"].map((x) => page.isVisible(x)));
    assert.deepEqual(await rowsShown(), [false, false, false, false, false]);
    await page.click("#cc-open");
    await reloadConfig();
    assert.deepEqual(await rowsShown(), [true, true, true, true, true]);
});

test("a device type that no type has: (invalid value), the text of the tags, 0 tags; a selection writes the type (#213, #310, #332)", async () => {
    await open();
    await editJson((j) => { j.devices[1].type = "Nope"; });
    const sel = dv(1, "type");
    assert.deepEqual((await opts(sel)).map(([, t, on]) => [t, on]), [["(invalid value)", true], ["(none: own tags)", false], ["PumpType", false]]);
    assert.equal(await devRow(1).locator(".tinfo").textContent(), "Tags: no device type Nope in the card Device types. Select a type in the list.");
    assert.equal(await page.textContent(devSum(1)), "unit 2 · type Nope · 0 tags · disabled");
    assert.equal(await page.textContent(DEV_SUM), "2 devices · 4 tags");
    assert.equal(await page.locator(dpar(1, "Model")).count(), 0, "no parameters without the type");
    assert.match(await page.textContent('[data-topic="1"]'), /\._raw\._tag_$/);
    // another edit keeps the stored value
    await page.fill(dv(1, "unit_id"), "6");
    await tab("json");
    assert.equal((await rawJson()).devices[1].type, "Nope");
    await tab("config");
    // a selection writes the type, without a question (the device has no own tags)
    await page.selectOption(sel, "PumpType");
    await page.locator(dpar(1, "Model")).waitFor();
    assert.equal(await page.locator("#dlg[open]").count(), 0);
    assert.deepEqual(await optTexts(sel), ["(none: own tags)", "PumpType"]);
    assert.equal(await page.textContent(devSum(1)), "unit 6 · type PumpType · 4 tags · disabled");
    await tab("json");
    const d = (await rawJson()).devices[1];
    assert.equal(d.type, "PumpType");
    assert.equal("params" in d, false, "the values of the parameters are for the type that the device had");
});

test("a typed number of a device parameter keeps its text while it gives the value, also when the default of the type changes (#276, #332)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    const kw = dpar(1, "Rated kW");
    await page.fill(kw, "7.50");
    assert.equal(await page.inputValue(kw), "7.50");
    await page.fill(pp(0, 1, "default"), "8");
    assert.equal(await page.getAttribute(kw, "placeholder"), "8");
    assert.equal(await page.inputValue(kw), "7.50", "the typed text stays after the field draws again");
    await page.fill(kw, "1.");
    assert.equal(await page.inputValue(kw), "1.");
    await page.fill(kw, "1e1");
    assert.equal(await page.inputValue(kw), "1e1");
    await tab("json");
    assert.equal((await rawJson()).devices[1].params["Rated kW"], 10);
    // a new draw of the form shows the stored value
    await tab("config");
    assert.equal(await page.inputValue(kw), "10");
    // a text that is not a number stays as it is, and stays in the field
    await page.fill(kw, "1.0x");
    assert.equal(await page.inputValue(kw), "1.0x");
    await tab("json");
    assert.equal((await rawJson()).devices[1].params["Rated kW"], "1.0x");
});

test("the summary of the card Devices and tags counts the tags of the type for each device that uses it (#213, #332)", async () => {
    await open({ config: TYPE_DOCS.two() });
    await tab("config");
    await page.click("#cc-open");
    assert.equal(await page.textContent(DEV_SUM), "3 devices · 12 tags");
    assert.equal(await page.textContent(devSum(2)), "unit 3 · type PumpType · 4 tags");
    // + tag of the type: one more tag for each of its two devices
    await page.click('[data-add-tag="device_types.0"]');
    await waitText(DEV_SUM, /^3 devices · 14 tags$/, "attached");
    assert.deepEqual([await page.textContent(devSum(1)), await page.textContent(devSum(2))], ["unit 2 · type PumpType · 5 tags · disabled", "unit 3 · type PumpType · 5 tags"]);
    // an own tag less
    await page.click('[data-del-tag="devices.0|0"]');
    await waitText(DEV_SUM, /^3 devices · 13 tags$/, "attached");
    assert.equal(await page.textContent(devSum(0)), "unit 1 · 3 tags");
    // the other type for the device 2
    await page.selectOption(dv(2, "type"), "Spare");
    await waitText(DEV_SUM, /^3 devices · 10 tags$/, "attached");
    assert.equal(await page.textContent(devSum(2)), "unit 3 · type Spare · 2 tags");
});

test("an error in the panel More device settings of a closed device row opens the card, the row and the panel (#191, #197, #332)", async () => {
    await open();
    await tab("config");
    await devBtn("Pump1").click();
    await page.click(DEV_COLL);
    assert.equal(await page.isVisible("#f-dev"), false);
    await validateWith((j) => { j.devices[1].slow_poll_ms = 1; });
    await page.locator(`${dv(1, "slow_poll_ms")} + .ferr`).waitFor();
    assert.equal(await page.isVisible("#f-dev"), true, "the card opens");
    assert.equal(await devBtn("Pump1").getAttribute("aria-expanded"), "true", "the row opens");
    assert.equal(await dmore(1).getAttribute("aria-expanded"), "true", "the panel opens");
    assert.equal(await page.isVisible(dv(1, "slow_poll_ms")), true);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.p), "devices.1.slow_poll_ms");
    assert.equal(await page.isVisible(dv(0, "slow_poll_ms")), false, "the panel of the other device stays closed");
});

/* Issue #333: all the cards are components, thus no card converts a stored value. This test passes
 * on main (5467314) too: the conversion of readForms() reads no control there. */
test("no card converts a stored value of a wrong type: the bar counts no change, and Save sends the document with only the edit (A1, #333)", async () => {
    const doc = JSON.parse(readFileSync(FULL_CONFIG, "utf8"));
    doc.gateway.name = 5;
    doc.network.dhcp = "yes";
    doc.ntp.servers = [5];
    doc.mqtt.port = "8883";
    doc.mqtt.backup_brokers[0].port = "8883";
    doc.sparkplug.diagnostics_s = "60";
    doc.rs485.baud = "9600";
    doc.local_io.failsafe_s = "60";
    doc.local_io.di[0].debounce_ms = "30";
    doc.device_types[0].params[1].default = "7.5";
    doc.devices[0].unit_id = "1";
    doc.devices[0].tags[0].address = "0";
    doc.syslog.port = "514";
    doc.ota.mqtt = "on";
    doc.web.https_port = "443";
    await open({ config: JSON.stringify(doc) });
    await tab("config");
    await page.click("#cc-open");
    await noChanges();
    await page.fill('[data-p="mqtt.keepalive_s"]', "31");
    await check();
    const put = mock.requests.filter((r) => r.method === "PUT" && r.path.startsWith("/api/config")).at(-1);
    doc.mqtt.keepalive_s = 31;
    assert.deepEqual(JSON.parse(put.body), doc);
});

/* Issue #333: the summaries of the cards read the document (textNow() and get()), not the DOM; the
 * card headers are a component (cardHead()); the bar text is made with the DOM API; the paths of
 * the errors of Local I/O change only at a draw and at a check. */
test("the summaries follow a typed number, a cleared field and the default of an absent checkbox while the card is open (#222, #333)", async () => {
    await open();
    await editJson((j) => { delete j.network.ipv6.slaac; });
    await page.click("#cc-open");
    // an open card updates its hidden summary at each input
    await waitText(SUM("v6"), /^On · SLAAC · 2001:db8::50$/, "attached");
    await page.uncheck('[data-p="network.ipv6.slaac"]');
    await waitText(SUM("v6"), /^On · 2001:db8::50$/, "attached");
    await page.check('[data-p="network.ipv6.slaac"]');
    await waitText(SUM("v6"), /^On · SLAAC · 2001:db8::50$/, "attached");
    await page.fill('[data-p="mqtt.port"]', "01884");
    await waitText(SUM("mqtt"), /^192\.168\.1\.10:01884 · TLS · MQTT 5 · 1 backup broker$/, "attached");
    await page.fill('[data-p="mqtt.port"]', "");
    await waitText(SUM("mqtt"), /^192\.168\.1\.10:8883 · TLS · MQTT 5 · 1 backup broker$/, "attached");
    await page.uncheck('[data-p="mqtt.tls.enabled"]');
    await waitText(SUM("mqtt"), /^192\.168\.1\.10:1883 · MQTT 5 · 1 backup broker$/, "attached");
    await page.fill('[data-p="mqtt.port"]', "18x");
    await waitText(SUM("mqtt"), /^192\.168\.1\.10:18x · MQTT 5 · 1 backup broker$/, "attached");
    await page.fill('[data-p="gateway.name"]', "");
    await waitText(SUM("gw"), /^Hall B, panel 4$/, "attached");
    // a closed card shows the same text
    await page.click(COLL("mqtt"));
    await waitText(SUM("mqtt"), /^192\.168\.1\.10:18x · MQTT 5 · 1 backup broker$/);
    await page.click(COLL("v6"));
    await waitText(SUM("v6"), /^On · SLAAC · 2001:db8::50$/);
    await tab("json");
    const j = await rawJson();
    assert.equal("slaac" in j.network.ipv6, false, "the default of the checkbox adds no key");
    assert.equal(j.mqtt.port, null, "a typed text that is not a number");
});

test("the summaries count only the list items with text: the empty rows of + server, + client and the backup brokers (#329, #333)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    await ntpAdd().click();
    await page.click(MBC);
    await page.waitForTimeout(300);
    assert.equal(await page.textContent(SUM("ntp")), "pool.ntp.org, 192.168.1.1", "an empty server");
    assert.equal(await page.textContent(SUM("mbtcp")), "port 502 · 1 allowed client · local unit 100", "an empty client");
    await page.fill('[data-p="ntp.servers.2"]', " n3 ");
    await page.fill('[data-p="modbus_tcp.allowed_clients.1"]', "10.0.0.9");
    await waitText(SUM("ntp"), /^pool\.ntp\.org, 192\.168\.1\.1, n3$/, "attached");
    await waitText(SUM("mbtcp"), /^port 502 · 2 allowed clients · local unit 100$/, "attached");
    await page.fill('[data-p="ntp.servers.0"]', "");
    await waitText(SUM("ntp"), /^192\.168\.1\.1, n3$/, "attached");
    // a backup broker counts also with an empty host; the last x removes the count
    await page.click('[data-ladd="bk"]');
    await waitText(SUM("mqtt"), /· 2 backup brokers$/, "attached");
    await page.click('[data-ldel="bk.1"]');
    await page.click('[data-ldel="bk.0"]');
    await waitText(SUM("mqtt"), /^192\.168\.1\.10:8883 · TLS · MQTT 5$/, "attached");
});

test("the summary of the card Device types follows a typed name and + device type while the card is open (#213, #333)", async () => {
    await open();
    await tab("config");
    await page.click("#cc-open");
    await page.fill(dtName(0), "Pump2");
    await waitText(DT_SUM, /^Pump2$/, "attached");
    await page.click("#add-dt");
    await waitText(DT_SUM, /^Pump2, Type1$/, "attached");
    assert.equal(await page.textContent("#dt-card > h2.ch .ct"), "Device types (2)");
    await page.click(DT_COLL);
    await waitText(DT_SUM, /^Pump2, Type1$/);
});

test("the header of a card: Enter and Space keep the focus on its button; its (?) button opens the explainer and not the card (#190, #222, #333)", async () => {
    await open();
    await tab("config");
    const H = "#dt-card > h2.ch", B = DT_COLL;
    assert.deepEqual(await page.$$eval(`${H} > *`, (es) => es.map((e) => `${e.tagName} ${e.className}`)),
        ["BUTTON coll", "SPAN tsum", "SPAN ebadge hidden", "BUTTON qi"], "the parts of the header");
    assert.equal(await page.locator(`${SUM("mqtt")} ~ button.qi`).count(), 0, "a card without data-x has no (?) button");
    assert.equal(await page.getAttribute(B, "aria-controls"), "ccb-dtypes");
    assert.equal(await page.getAttribute(B, "aria-expanded"), "false", "the card is closed at the start");
    // the (?) button of the header
    const q = page.locator(`${H} > button.qi`);
    assert.deepEqual([await q.getAttribute("aria-label"), await q.getAttribute("data-t"), await q.getAttribute("data-x")],
        ["About Device types", "Device types", "dtypes"]);
    await q.click();
    await page.locator("#xpl").waitFor();
    assert.equal(await page.textContent("#xpl-t"), "Device types");
    assert.equal(await q.getAttribute("aria-expanded"), "true");
    assert.equal(await page.getAttribute(B, "aria-expanded"), "false", "the card stays closed");
    assert.equal(await page.isVisible("#f-dt"), false);
    await page.keyboard.press("Escape");
    await page.locator("#xpl").waitFor({ state: "hidden" });
    // the keyboard: the button stays the same element with the focus
    const btn = await page.$(B);
    await btn.focus();
    await page.keyboard.press("Enter");
    assert.equal(await page.getAttribute(B, "aria-expanded"), "true");
    assert.equal(await page.isVisible("#f-dt"), true);
    assert.equal(await page.isVisible(DT_SUM), false, "an open card hides its summary");
    assert.equal(await btn.evaluate((b) => b.isConnected && b === document.activeElement), true, "Enter: the focus stays");
    await page.keyboard.press("Space");
    assert.equal(await page.getAttribute(B, "aria-expanded"), "false");
    assert.equal(await page.isVisible("#f-dt"), false);
    assert.equal(await page.textContent(DT_SUM), "PumpType");
    assert.equal(await btn.evaluate((b) => b.isConnected && b === document.activeElement), true, "Space: the focus stays");
    assert.equal(await page.textContent(`${B} .ct`), "Device types (1)");
});

test("the bar gives N changes and JSON not valid; Save and the tabs refuse a JSON text that is not valid (#290, #333)", async () => {
    await open();
    await tab("config");
    const k0 = exported().mqtt.keepalive_s;
    await page.fill('[data-p="mqtt.keepalive_s"]', String(k0 + 1));
    await barIs(/^1 change, not saved$/, "dot");
    await page.fill('[data-p="gateway.name"]', "X");
    await waitText("#b-chg", /^2 changes, not saved$/);
    await tab("json");
    await page.fill("#raw", "{ not json");
    await barIs(/^JSON not valid, not saved$/, "dot");
    assert.equal(await page.isDisabled("#b-disc"), false, "Discard can give the saved document back");
    await page.click("#b-save");
    await page.locator("#msg").getByText(/^JSON not valid: /).waitFor();
    assert.deepEqual(writes(), [], "no dry run");
    await tab("status");
    assert.equal(await page.isVisible("#tab-json"), true, "the JSON tab stays");
    // a valid text again: the form shows it, and the typed values of the form went with the old text
    const j = exported();
    j.mqtt.keepalive_s = k0 + 2;
    await page.fill("#raw", JSON.stringify(j));
    await waitText("#b-chg", /^1 change, not saved$/);
    await tab("config");
    assert.equal(await page.inputValue('[data-p="mqtt.keepalive_s"]'), String(k0 + 2));
    assert.equal(await page.inputValue('[data-p="gateway.name"]'), exported().gateway.name);
    await page.fill('[data-p="mqtt.keepalive_s"]', String(k0));
    await barIs(/^$/, null);
    assert.equal(await page.isVisible("#bar"), false, "no change");
});

test("Discard of a JSON text that is not valid asks first; then the JSON tab and the form show the saved document (#290, #333)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="gateway.name"]', "X");
    await tab("json");
    await page.fill("#raw", "{ not json");
    await waitText("#b-chg", /^JSON not valid, not saved$/);
    await page.click("#b-disc");
    await dialog("Discard the changes?");
    assert.match(await page.textContent("#dlg"), /JSON not valid, not saved/);
    await page.click("#dlg-no");
    assert.equal(await page.inputValue("#raw"), "{ not json", "Cancel keeps the text");
    await page.click("#b-disc");
    await (await dialog("Discard the changes?")).click();
    await waitText("#b-chg", /^$/, "attached");
    assert.deepEqual(await rawJson(), exported());
    assert.equal(await page.isVisible("#tab-json"), true, "the JSON tab stays open");
    await tab("config");
    assert.equal(await page.inputValue('[data-p="gateway.name"]'), exported().gateway.name);
    await noChanges();
});

test("in recovery mode the bar shows Recovery mode: no change, with Discard disabled (#290, #333)", async () => {
    await open(undefined, (p) => p.route("**/api/status", (r) => r.fulfill({ json: { ...fixture("GET /api/status"), mode: "recovery" } })));
    await tab("config");
    await barIs(/^Recovery mode: no change$/, "mut");
    assert.equal(await page.isDisabled("#b-disc"), true);
    const k0 = exported().mqtt.keepalive_s;
    await page.fill('[data-p="mqtt.keepalive_s"]', String(k0 + 1));
    await waitText("#b-chg", /^1 change, not saved$/);
    assert.equal(await page.isDisabled("#b-disc"), false);
    await page.fill('[data-p="mqtt.keepalive_s"]', String(k0));
    await waitText("#b-chg", /^Recovery mode: no change$/);
    assert.equal(await page.isVisible("#bar"), true);
    assert.equal(await page.isDisabled("#b-disc"), true);
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("an error of a list at the static containers #f-bk, #f-sf and #f-dev stays after a new draw of the form, with the badge (#191, #333)", async () => {
    await open();
    for (const [change, sel, cc] of [
        [(j) => { j.mqtt.backup_brokers = [{ host: "a" }, { host: "b" }, { host: "c" }, { host: "d" }]; }, "#f-bk", "mqtt"],
        [(j) => { j.sparkplug.store_forward = 5; }, "#f-sf", "spb"],
        [(j) => { j.devices.push("x"); }, "#f-dev", "dev"],
    ]) {
        await validateWith((j) => { Object.assign(j, exported()); change(j); });
        const e = page.locator(`${sel} + .ferr`), badge = BADGE(cc);
        await e.waitFor();
        const text = await e.textContent();
        assert.equal(await page.getAttribute(sel, "aria-invalid"), "true", sel);
        assert.equal(await page.textContent(badge), "1 error", sel);
        await page.click(MBC);                     // + client: a new draw of the form
        await page.click('[data-ldel="mbc.1"]');   // x: one more draw
        assert.equal(await e.count(), 1, `${sel}: the error stays`);
        assert.equal(await e.textContent(), text);
        assert.equal(await page.getAttribute(sel, "aria-invalid"), "true", sel);
        assert.equal(await page.getAttribute(sel, "aria-describedby"), await e.getAttribute("id"), sel);
        assert.equal(await page.textContent(badge), "1 error", `${sel}: the badge stays`);
        assert.match(await page.textContent("#msg"), /^1 error: /);
    }
    // a fixed document and a check remove the last error and the badge
    await editJson((j) => { j.devices.pop(); j.mqtt.keepalive_s += 1; });
    assert.equal(await check(), true);
    assert.equal(await page.locator("#f-dev + .ferr").count(), 0);
    assert.equal(await page.getAttribute("#f-dev", "aria-invalid"), null);
    assert.equal(await page.isVisible(BADGE("dev")), false, "no badge");
});

/* #333: lioMarks() runs at a draw of Local I/O and at a check, not at each input: an error stays at
 * its channel also after the debounce of the bar (150 ms). This test fails on main (5467314): there
 * the read of the form after each input moved the paths, and the error left its channel. */
test("an error of Local I/O stays at its channel after the debounce, and its path moves at the next check (#191, #331, #333)", async () => {
    await open();
    await validateWith((j) => { j.local_io.rules = [{ di: 2, do: 1 }, { di: 3, do: 3, mode: "bad" }]; });
    const F = lio("do", 2, "mode"), M = `${F} ~ .ferr`;
    await page.locator(M).waitFor();
    await page.selectOption(lio("do", 0, "rule"), "0");          // the form removes rules[0]
    await waitText("#b-chg", /^2 changes, not saved$/);         // the debounce of the bar ran
    assert.equal(await page.locator(M).count(), 1, "the error stays at DO 3");
    assert.equal(await page.locator("#lio-do .ferr").count(), 1);
    assert.equal(await page.getAttribute(F, "data-perr"), "local_io.rules.1.mode", "the path of the check stays");
    assert.equal(await check(), false);
    await page.locator(M).waitFor();
    assert.equal(await page.getAttribute(F, "data-perr"), "local_io.rules.0.mode", "the path of the new check");
    assert.equal(await page.getAttribute(lio("do", 2, "rule"), "data-perr"), "local_io.rules.0");
    assert.equal(await page.getAttribute(lio("do", 0, "rule"), "data-perr"), null);
    assert.match(await page.textContent("#msg"), /^1 error: Local I\/O · DO 3 · Mode/);
    assert.equal(await page.locator("#lio-do .ferr").count(), 1);
});

/* Issue #334, part 1: the cards of status.js (the header, Gateway, Network and MQTT, Modbus devices
 * and Local I/O) move to Preact components. These tests examine the behaviour on main (a133dab):
 * the move must keep it. */
const STATUS_SELS = ["header h1", "#hsub", "#st-dev", "#st-net", "#st-mb", "#st-io", "#st-io2"];
const STATUS_DOM = join(ROOT, "idf/test/web/fixtures/status-cards.json");
const STATUS_DOCS = {
    normal: () => fixture("GET /api/status"),
    odd: () => {
        const s = fixture("GET /api/status"), bad = '<b>x</b>&amp;"';
        s.gateway = { name: bad, location: "" };
        s.syslog = `10.0.0.5:514 ${bad}`;
        s.temperature_c = null;
        s.devices[0].name = bad;
        s.devices[0].online = false;
        s.devices[0].write_refused = 3;
        s.devices[0].tags = [{ name: bad, valid: true, value: 1, value_text: bad }, { name: "n", valid: false, value: null }];
        s.devices.push({ ...s.devices[0], name: "Third", unit_id: 3, write_refused: 0, online: true });
        Object.assign(s.io, { do: null, failsafe: true, expander: { ready: false, retrying: true, attempts: 4 } });
        s.io.rules = [{ di: 2, do: 1, mode: bad }];
        s.buzzer = { alarm: "mqtt_down", enabled: [] };
        Object.assign(s.time, { synced: false, source: "browser", rtc: { present: true, lost: true, status: bad, stores: 0 } });
        s.network.interfaces[1] = { ...s.network.interfaces[1], configured: false };
        s.network.interfaces[0].ipv6 = ["fe80::1", "2001:db8::50"];
        return s;
    },
    fault: () => {
        const s = fixture("GET /api/status");
        Object.assign(s, { mode: "fault", fault: "no PSRAM", gateway: {}, devices: [] });
        Object.assign(s.time, { synced: false, valid: false, source: "none", waiting: true });
        s.network.up = false;
        s.mqtt.connected = false;
        s.safe_mode = { active: false, cause: "", left_s: 0 };
        s.io.counters = [1234567, 0, 0, 0, 0, 0, 0, 0];
        return s;
    },
};
/** The number of the requests GET /api/status that the mock got (one each 2 s). */
const nPolls = () => mock.requests.filter((r) => r.path === "/api/status").length;
/** Wait until the mock got @p n requests GET /api/status. */
async function waitPolls(n) {
    for (let i = 0; i < 150 && nPolls() < n; i++) await page.waitForTimeout(100);
    assert.ok(nPolls() >= n, `${n} polls`);
}
/** The button of DO @p n; openIo(): open the page and wait for the first draw of the DO buttons. */
const doBtn = (n) => `#st-io button[data-do="${n}"]`;
/** Wait until the button of DO @p n is idle again: the page removes its aria-disabled (#376) at the
 *  end of the poll after its request, and that end can come after the message (#395). */
const doIdle = (n) => page.waitForFunction((s) => document.querySelector(s)?.hasAttribute("aria-disabled") === false, doBtn(n), { timeout: 5000 });
async function openIo() { await open(); await page.locator(doBtn(4)).waitFor(); }
/** A click on the button of DO @p n, and OK in its dialog @p title. */
async function confirmDo(n, title) { await page.click(doBtn(n)); await (await dialog(title)).click(); }
/** Open the page with the answer @p doc of GET /api/status, and wait for the first draw. */
async function openStatus(doc) {
    await open(undefined, (p) => p.route("**/api/status", (r) => r.fulfill({ json: doc })));
    await page.waitForFunction(() => document.querySelector("#st-dev").childElementCount > 0 && document.querySelector("#st-io").childElementCount > 0);
}
for (const name of Object.keys(STATUS_DOCS)) {
    test(`the cards of the Status tab keep the DOM of main (${name}, #334)`, async () => {
        await openStatus(STATUS_DOCS[name]());
        const got = await fieldDom(STATUS_SELS, true);
        got.banner = await page.evaluate(() => [document.getElementById("banner").classList.contains("hidden"), document.getElementById("banner").textContent]);
        got.title = await page.title();
        await sameDom(STATUS_DOM, name, got, [...STATUS_SELS, "banner", "title"]);
        await page.unrouteAll({ behavior: "ignoreErrors" });
    });
}

test("the Status tab shows the values as text: a name, a tag value, a rule mode and an error of a DO (#334)", async () => {
    const s = STATUS_DOCS.odd();
    s.io = fixture("GET /api/status").io;
    s.io.rules = [{ di: 2, do: 1, mode: '<img src=x onerror="window.__xss=1">' }];
    await openStatus(s);
    await page.route("**/api/do", (r) => r.fulfill({ status: 400, json: { error: '<img src=x onerror="window.__xss=2">' } }));
    await page.click('#st-io button[data-do="4"]');
    await (await dialog("Turn on DO 4?")).click();
    await page.locator("#st-io .bad").getByText('DO 4 did not change (400): <img src=x onerror="window.__xss=2">').waitFor();
    assert.equal(await page.locator("#hname").textContent(), '<b>x</b>&amp;"');
    assert.equal(await page.locator("#st-mb b, #st-io img, #hname b").count(), 0);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    await doIdle(4);
    assert.equal(await page.isDisabled(doBtn(4)), false, "the next poll draws the button again");
    assert.deepEqual(await busyOf(doBtn(4)), IDLE376, "the button is not busy");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* #334: this test fails on main (a133dab): a poll drew the button again, and a button that had
   the keyboard focus (an explainer opened by the focus, not pinned) lost the focus */
test("the keyboard focus on a (?) button of the Status tab stays there at the next polls (#190, #334)", async () => {
    await open();
    const sel = '#st-mb button.qi[data-x="wref"]';
    await page.locator(sel).waitFor();
    const n0 = nPolls();
    await page.focus(sel);
    await page.locator(XPL).waitFor();
    await waitPolls(n0 + 3);
    assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.x, document.activeElement.getAttribute("aria-expanded"),
        !document.getElementById("xpl").classList.contains("hidden")]), ["wref", "true", true]);
});

test("a (?) button of the Status tab that the user clicked keeps the focus and its explainer at the next polls (#190, #334)", async () => {
    await open();
    const sel = '#st-mb button.qi[data-x="wref"]';
    await page.locator(sel).waitFor();
    const n0 = nPolls();
    await page.click(sel);
    await page.locator(XPL).waitFor();
    await waitPolls(n0 + 3);   // the polls are one at a time: the third one starts after the second draw
    assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.x, document.activeElement.getAttribute("aria-expanded"),
        !document.getElementById("xpl").classList.contains("hidden")]), ["wref", "true", true]);
});

/* #334: the cards follow each later answer of GET /api/status. mock.answer() changes the answer of
   the next polls; the polls are one at a time, so the second poll after the change draws it. */
/** Give the answer @p s to the next polls, and wait until the page drew it. */
async function nextStatus(s, status = 200) {
    mock.answer("GET /api/status", s, status);
    await waitPolls(nPolls() + 2);
}
const doCell = (n) => page.locator(`#st-io .cols > div:nth-child(2) tr:nth-child(${n + 1})`);

test("the Modbus devices and the DOs follow a later poll: a device offline, added or removed, a DO that changes (#334)", async () => {
    await openIo();
    assert.equal(await page.textContent(doBtn(2)), "Turn off");
    const s = fixture("GET /api/status");
    s.devices[0].online = false;
    s.devices[0].write_refused = 0;
    s.devices.push({ ...s.devices[0], name: "Meter9", unit_id: 9, online: true, tags: [{ name: "Flow", valid: true, value: 7 }] });
    s.io.do = 8;   // DO 2 off, DO 4 on
    await nextStatus(s);
    const rows = () => page.$$eval("#st-mb tr", (rs) => rs.slice(1).map((r) => [...r.cells].map((c) => c.textContent)));
    assert.deepEqual((await rows()).map((r) => [r[0], r[2], r[5]]),
        [["Meter1", "offline", "Voltage=229.8, Setpoint=42.5, Status=3, Serial=—"], ["Pump1", "disabled", "not polled"], ["Meter9", "online", "Flow=7"]]);
    assert.equal(await page.locator('#st-mb [data-x="wref"]').count(), 0, "no writes refused");
    assert.equal(await page.textContent(doBtn(2)), "Turn on");
    assert.equal(await page.textContent(doBtn(4)), "Turn off");
    assert.deepEqual([await doCell(2).locator("td").nth(1).textContent(), await doCell(4).locator("td").nth(1).textContent()], ["off", "on"]);
    // the device goes away again, and then all devices
    s.devices.pop();
    await nextStatus(s);
    assert.deepEqual((await rows()).map((r) => r[0]), ["Meter1", "Pump1"]);
    s.devices = [];
    await nextStatus(s);
    assert.equal(await page.textContent("#st-mb"), "no devices");
    assert.equal(await page.locator("#st-mb table").count(), 0);
});

test("the header and the title follow a new name and location at a later poll, and go back with no name (#206, #334)", async () => {
    await open();
    const head = () => page.evaluate(() => [document.getElementById("hname").textContent, document.getElementById("hname").classList.contains("hidden"),
        document.getElementById("hprod").classList.contains("hidden"), document.getElementById("hsub").classList.contains("hidden"),
        document.getElementById("hsub").textContent, document.getElementById("node").textContent, document.title]);
    await page.waitForFunction(() => document.title === "Line 3 gateway · Hall B, panel 4");
    const sub = "Gateway RS485 → MQTT Sparkplug B · Plant1 / GW01";
    assert.deepEqual(await head(), ["Line 3 gateway · Hall B, panel 4", false, true, false, sub, "Plant1 / GW01", "Line 3 gateway · Hall B, panel 4"]);
    const s = fixture("GET /api/status");
    s.gateway = { name: "Press 7", location: "" };
    s.sparkplug = { ...s.sparkplug, group_id: "Plant2", edge_node_id: "GW07" };
    await nextStatus(s);
    assert.deepEqual(await head(), ["Press 7", false, true, false, "Gateway RS485 → MQTT Sparkplug B · Plant2 / GW07", "Plant2 / GW07", "Press 7"]);
    s.gateway = {};
    await nextStatus(s);
    const h = await head();
    assert.deepEqual(h.slice(1, 4), [true, false, true], "the product name of before; the text of the hidden #hname does not count");
    assert.equal(h[5], "Plant2 / GW07");
    assert.equal(h[6], "Gateway RS485 - Sparkplug B", "the title of index.html");
    s.gateway = { name: "Press 8", location: "Hall C" };
    await nextStatus(s);
    const h2 = await head();
    assert.deepEqual([...h2.slice(0, 4), h2[6]], ["Press 8 · Hall C", false, true, false, "Press 8 · Hall C"]);
});

test("safe mode and recovery at a later poll: the mode, the banner, the DO buttons and Restart into safe mode follow, and go back (#334)", async () => {
    await openIo();
    const mode = () => page.$eval("#st-dev", (d) => [...d.children].find((c) => c.firstElementChild.textContent === "Mode").lastChild.textContent);
    const view = () => page.evaluate(() => [document.getElementById("banner").classList.contains("hidden"), document.getElementById("banner").textContent,
        document.getElementById("rr-safe").disabled, document.getElementById("rr-note").classList.contains("hidden"),
        document.querySelectorAll("#st-io button[data-do]").length]);
    assert.equal(await mode(), "normal");
    assert.deepEqual(await view(), [true, "", false, true, 7]);
    const s = fixture("GET /api/status");
    s.mode = "recovery";
    s.safe_mode = { active: true, cause: "crash", left_s: 1500 };
    await nextStatus(s);
    assert.equal(await mode(), "recovery (safe mode)");
    assert.deepEqual(await view(), [false, "Safe mode after repeated crashes: no polling and no MQTT. It ends in 25 min, or with a restart.", true, false, 0]);
    assert.equal(await doCell(4).locator("td.ctl").textContent(), "—");
    s.safe_mode = { active: false, cause: "", left_s: 0 };
    s.config = { ...s.config, source: "littlefs", error: "devices[0].unit_id: out of range" };
    await nextStatus(s);
    assert.equal(await mode(), "recovery");
    assert.deepEqual(await view(), [false, "Configuration rejected (littlefs): devices[0].unit_id: out of range. No polling and no MQTT. Correct the configuration and save it.", false, true, 0]);
    await nextStatus(fixture("GET /api/status"));
    assert.equal(await mode(), "normal");
    assert.deepEqual(await view(), [true, "", false, true, 7]);
});

test("a DO button is disabled while its request runs, and enabled after its answer (#334)", async () => {
    await openIo();
    const b4 = doBtn(4), hold = deferred();
    let sent = 0;
    await page.route("**/api/do", async (r) => { sent++; await hold.p; await r.continue(); });
    await confirmDo(4, "Turn on DO 4?");
    await until(() => sent === 1, "the request of DO 4");
    // #376: disabled with aria-disabled, so that the button keeps the focus
    await page.waitForFunction((s) => document.querySelector(s).getAttribute("aria-disabled") === "true", b4);
    await waitPolls(nPolls() + 2);
    assert.equal(await page.isDisabled(b4), true, "the polls keep the button disabled");
    assert.equal(await page.isDisabled(doBtn(2)), false, "only the button of the request");
    hold.release();
    await page.locator("#st-io").getByText("DO 4 is on.").waitFor();
    await doIdle(4);
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a pulse DO sends on: true and gives its message; the message of a second change replaces the first (#204, #334)", async () => {
    await openIo();
    assert.equal(await page.textContent(doBtn(3)), "Pulse 500 ms");
    await confirmDo(3, "Pulse DO 3?");
    const msg = page.locator('#st-io [role="status"]');
    await msg.getByText("DO 3 is on for 500 ms, then off. The host gets the two states in the next NDATA messages.").waitFor();
    await page.route("**/api/do", (r) => r.fulfill({ status: 409, json: { error: "DO 4 has a local rule" } }));
    await page.click(doBtn(4));
    await msg.locator(".bad").getByText("DO 4 did not change (409): DO 4 has a local rule").waitFor();
    assert.equal(await msg.count(), 1, "one message");
    assert.equal(await msg.textContent(), "DO 4 did not change (409): DO 4 has a local rule");
    await page.unroute("**/api/do");
    await page.click(doBtn(2));
    await msg.getByText("DO 2 is off. The host gets the new state in the next NDATA.").waitFor();
    assert.equal(await msg.locator(".bad").count(), 0, "a good answer is not red");
    // the message stays at the next polls
    await waitPolls(nPolls() + 2);
    assert.equal(await msg.textContent(), "DO 2 is off. The host gets the new state in the next NDATA.");
    const bodies = mock.requests.filter((r) => r.path === "/api/do").map((r) => JSON.parse(r.body));
    assert.deepEqual(bodies, [{ do: 3, on: true }, { do: 2, on: false }]);
});

test("an answer of GET /api/status that is not 200 leaves the cards and the header as they were (#334)", async () => {
    await openIo();
    /* what the user sees: the title, the texts and the visible state of the header, the cards and the banner */
    const dom = () => page.evaluate(() => [document.title, ...["hname", "hsub", "st-dev", "st-net", "st-mb", "st-io", "st-io2", "banner"]
        .map((id) => { const e = document.getElementById(id); return [e.innerText, e.checkVisibility()]; })]);
    const d0 = await dom();
    await nextStatus({ error: "busy" }, 503);   // two polls with the answer 503
    assert.deepEqual(await dom(), d0);
    // the next good answer draws again
    const s = fixture("GET /api/status");
    s.devices[0].online = false;
    mock.answer("GET /api/status", s);
    await page.locator("#st-mb").getByText("offline").first().waitFor();
});

/* #334: this test fails on main (a133dab): each poll wrote the cards again with innerHTML */
test("an identical answer of GET /api/status changes no node of the cards (#334)", async () => {
    await openIo();
    await waitPolls(nPolls() + 1);
    await page.evaluate(() => {
        window.__mutl = [];
        /* only a change: Preact writes the same empty text again into an empty text node of a table cell */
        const o = new MutationObserver((l) => {
            for (const m of l) {
                const now = m.type === "attributes" ? m.target.getAttribute(m.attributeName) : m.type === "characterData" ? m.target.data : null;
                if (m.type === "childList" || now !== m.oldValue) window.__mutl.push(`${m.type} ${m.target.parentNode?.nodeName}>${m.target.nodeName} ${m.attributeName || ""}`);
            }
        });
        for (const id of ["hname", "st-dev", "st-net", "st-mb", "st-io", "st-io2"]) {
            o.observe(document.getElementById(id), { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true, characterDataOldValue: true });
        }
    });
    await waitPolls(nPolls() + 2);   // the second poll starts after the draw of the first
    assert.deepEqual(await page.evaluate(() => window.__mutl), []);
});

test("at 390 px the Status tab with long values and a DO message does not scroll the page to the side (#310, #334)", async () => {
    const s = STATUS_DOCS.odd();
    s.io = fixture("GET /api/status").io;
    s.devices[0].tags = Array.from({ length: 12 }, (_, i) => ({ name: `Tag${i + 1}`, valid: true, value: 1234.5 }));
    await openStatus(s);
    await page.setViewportSize({ width: 390, height: 844 });
    await confirmDo(4, "Turn on DO 4?");
    await page.locator("#st-io").getByText("DO 4 is on.").waitFor();
    assert.equal(await pageWidth(), 390);
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("no poll of GET /api/status runs during a firmware upload; the poll starts again after it (#215, #334)", async () => {
    await openIo();
    const hold = deferred();
    let sent = 0;
    await page.route("**/api/firmware", async (r) => {
        if (r.request().method() !== "POST") return r.continue();
        sent++;
        await hold.p;
        await r.fulfill({ status: 200, json: { ok: true } });
    });
    await page.click('#fw-card [data-src="file"]');
    await page.setInputFiles("#fw-file", { name: "gw.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(4096, 0xe9) });
    await page.click("#fw-go");
    await (await dialog("Install gw.bin?")).click();
    await until(() => sent === 1, "the upload");
    await page.waitForTimeout(2500);   // a poll in progress at the click ends
    const n0 = nPolls();
    await page.waitForTimeout(5000);   // two intervals of 2 s, and more
    assert.equal(nPolls(), n0, "no poll during the upload");
    hold.release();
    await page.locator("#fw-msg").getByText("Image installed: restarting into the new version.").waitFor();
    await waitPolls(n0 + 1);
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* The code review of part 1 of #334 */
test("an open explainer closes when a poll removes its (?) button, and follows its button when a poll moves it (#190, #334)", async () => {
    await open();
    const sel = '#st-mb button.qi[data-x="wref"]';
    await page.locator(sel).waitFor();
    await page.click(sel);
    await page.locator(XPL).waitFor();
    const gap = () => page.evaluate((q) => document.getElementById("xpl").getBoundingClientRect().top - document.querySelector(q).getBoundingClientRect().bottom, sel);
    const g0 = await gap();   // 6 px below its button, or above it when the space below is too small
    // a poll moves the button down: a second IPv6 address in the card Network and MQTT above
    const s = fixture("GET /api/status");
    s.network.interfaces[0].ipv6 = ["fe80::1", "2001:db8::50", "2001:db8::51"];
    await nextStatus(s);
    assert.equal(await gap(), g0, "the popup follows its button");
    // a poll removes the button: the writes refused go to 0
    s.devices[0].write_refused = 0;
    await nextStatus(s);
    assert.equal(await page.locator(sel).count(), 0);
    await page.locator(XPL).waitFor({ state: "hidden" });
});

test("two DO requests at the same time keep their two buttons disabled until each answer (#334)", async () => {
    await openIo();
    const holds = { 4: deferred(), 2: deferred() }, sent = [];
    await page.route("**/api/do", async (r) => { const n = JSON.parse(r.request().postData()).do; sent.push(n); await holds[n].p; await r.continue(); });
    await confirmDo(4, "Turn on DO 4?");
    await page.click(doBtn(2));
    await until(() => sent.length === 2, "the two requests");
    assert.deepEqual([await page.isDisabled(doBtn(4)), await page.isDisabled(doBtn(2))], [true, true]);
    holds[4].release();
    await page.locator("#st-io").getByText("DO 4 is on.").waitFor();
    await doIdle(4);
    assert.equal(await page.isDisabled(doBtn(2)), true, "the request of DO 2 still runs");
    holds[2].release();
    await page.locator("#st-io").getByText("DO 2 is off.").waitFor();
    await doIdle(2);
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* #395: the message comes at the answer of POST /api/do, but the button stays busy until the answer of
   the poll after it, so that a second click never uses the state from before the request */
test("a DO button stays busy after its message until the poll after its answer, and then shows the state of that poll (#376, #395)", async () => {
    await openIo();
    const hold = deferred(), s = fixture("GET /api/status");
    s.io.do = 10;   // DO 2 and DO 4 on
    let answered = false, held = 0;
    await page.route("**/api/do", async (r) => { const a = await r.fetch(); answered = true; await r.fulfill({ response: a }); });
    await page.route("**/api/status", async (r) => {
        if (!answered) return r.continue();
        held++;
        await hold.p;
        await r.fulfill({ json: s });
    });
    await confirmDo(4, "Turn on DO 4?");
    await page.locator("#st-io").getByText("DO 4 is on.").waitFor();
    await until(() => held > 0, "the poll after the answer");
    assert.deepEqual(await busyOf(doBtn(4)), BUSY376, "busy until the answer of the poll");
    assert.equal(await page.textContent(doBtn(4)), "Turn on", "the state from before the request");
    hold.release();
    await doIdle(4);
    assert.equal(await page.textContent(doBtn(4)), "Turn off", "idle with the state of the poll");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* Issue #334, part 2: the cards Firmware (#215), microSD card, Access point (#187) and Log (#199,
 * #200) move to Preact components. These tests examine the behaviour on main (fe84c1e): the move
 * must keep it. */
const TAB2_SELS = ["#fw-card", "div.card:has(> #st-sd)", "div.card:has(> #st-ap)"];
const TAB2_DOM = join(ROOT, "idf/test/web/fixtures/status-cards-2.json");
const BAD = '<img src=x onerror="window.__xss=1">';
/** The answers [GET /api/status, GET /api/firmware] of the tests of part 2. */
const TAB2_DOCS = {
    normal: () => [fixture("GET /api/status"), fixture("GET /api/firmware")],
    busy: () => {
        const s = fixture("GET /api/status"), w = fixture("GET /api/firmware");
        s.card = { state: "mounted", name: "SD16", size_mb: 15200, fat: "FAT32", cluster: 32768, free_mb: 15000, other_entries: 2 };
        s.spill = { state: "on", detail: "", waiting: 120, ready: false, overwritten: 3, holes: 1, stranded: 0 };
        s.card_format = { state: "running", elapsed_s: 7 };
        s.ap = { ...s.ap, running: true, security: "wpa2", key: "web_password", clients: 1, left_s: 300 };
        Object.assign(w, { phase: "downloading", state: "downloading e2e-v2", progress: 42, bytes: 420000, total: 1000000 });
        return [s, w];
    },
    failsha: () => {
        const s = fixture("GET /api/status"), w = fixture("GET /api/firmware");
        s.card = { state: "formatted", name: "SD8", size_mb: 7600 };
        s.card_format = { state: "done", duration_s: 12, fat: "FAT32", cluster: 32768, size_mb: 7600, simulated: true };
        s.ap = { ...s.ap, running: true, simulated: true, security: "open", open_left_s: 90, left_s: null, clients: 0 };
        Object.assign(w, { phase: "failed", state: "failed: the SHA-256 does not agree", sha256_expected: "a".repeat(64), sha256_file: "b".repeat(64) });
        return [s, w];
    },
    trial: () => {
        const s = fixture("GET /api/status"), w = fixture("GET /api/firmware");
        s.card = { state: "not_mounted", detail: "no FAT" };
        s.spill = { state: "failed", detail: "the card went away", stranded: 40 };
        s.card_format = { state: "failed", duration_s: 3, error: "write error" };
        s.ap = { ...s.ap, running: false, last_stop: "idle" };
        Object.assign(w, { phase: "testing", state: "testing e2e-v3", trial: true, trial_left_s: 25, expected_mode: "normal", other: "0.8.0", other_state: "previous", can_boot_other: false });
        return [s, w];
    },
    recovery: () => {
        const s = fixture("GET /api/status"), w = fixture("GET /api/firmware");
        s.mode = "recovery";
        s.config = { ...s.config, error: "devices[0].unit_id: out of range <b>x</b>" };
        s.ap = { available: false };
        Object.assign(w, { other: "e2e-v2", other_state: "rejected", other_why: "restarted during the test (panic)", can_boot_other: true,
            cfg_prev: { version: "0.8.0", saved: 1764500000, schema: 3 }, cfg_prev_restore: true });
        return [s, w];
    },
    safe: () => {
        const s = fixture("GET /api/status"), w = fixture("GET /api/firmware");
        s.mode = "recovery";
        s.safe_mode = { active: true, cause: "crash", left_s: 1200 };
        Object.assign(w, { safe_mode: true, boot_count: 3, other: "0.8.0", other_state: "invalid", can_boot_other: false });
        return [s, w];
    },
    rolledback: () => {
        const s = fixture("GET /api/status"), w = fixture("GET /api/firmware");
        Object.assign(w, { phase: "rolled_back", state: "rolled back from e2e-v2: restarted during the test (panic)", other: "e2e-v2", other_state: "rejected",
            other_why: "restarted during the test (panic)", can_boot_other: true });
        return [s, w];
    },
};
/** Open the page with the answers @p st and @p fw of GET /api/status and GET /api/firmware, and wait
 *  for the first draw of the card Firmware. */
async function openTab2(st, fw) {
    await open(undefined, async (p) => {
        await p.route("**/api/status", (r) => r.fulfill({ json: st }));
        await p.route("**/api/firmware", (r) => (r.request().method() === "GET" ? r.fulfill({ json: fw }) : r.continue()));
    });
    await page.waitForFunction(() => document.getElementById("fw-run").textContent !== "…" && document.getElementById("st-sd").textContent !== "");
}
for (const name of Object.keys(TAB2_DOCS)) {
    test(`the cards Firmware, microSD card and Access point keep the DOM of main (${name}, #334)`, async () => {
        await openTab2(...TAB2_DOCS[name]());
        const got = await fieldDom(TAB2_SELS, true);
        await sameDom(TAB2_DOM, name, got, TAB2_SELS);
        await page.unrouteAll({ behavior: "ignoreErrors" });
    });
}

test("the box of a refusal of the pre-flight check keeps the DOM of main, and its values are text (#192, #215, #334)", async () => {
    await openTab2(...TAB2_DOCS.normal());
    const er = `pre-flight check: image e2e-v9 refused: ${BAD} reason; NVS format 3 (this firmware reads 2); force installs it into recovery mode`;
    await page.route("**/api/firmware", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 409, json: { error: er } }) : r.fallback()));
    await page.click('#fw-card [data-src="file"]');
    await page.setInputFiles("#fw-file", { name: "gw<b>.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(4096, 0xe9) });
    await page.click("#fw-go");
    await (await dialog("Install gw<b>.bin?")).click();
    await page.locator("#fw-ref:not(.hidden)").waitFor();
    const got = await fieldDom(["#fw-ref"], true);
    await sameDom(TAB2_DOM, "refusal", got, ["#fw-ref"]);
    assert.equal(await page.locator("#fw-ref img, #fw-ref b:not(:first-child)").count(), 0);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    await page.click("#fw-rno");
    assert.equal(await page.isVisible("#fw-ref"), false, "Cancel closes the box");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the cards of part 2 show the values as text: the firmware, the card, the access point and a log tag (#334)", async () => {
    const [s, w] = TAB2_DOCS.busy();
    s.card.name = BAD;
    s.ap.ssid = BAD;
    w.running = BAD;
    w.state = `downloading ${BAD}`;
    const lv = fixture("GET /api/log/level");
    lv.changed = [{ tag: BAD, level: "debug" }];
    await openTab2(s, w);
    await page.route("**/api/log/level", (r) => (r.request().method() === "GET" ? r.fulfill({ json: lv }) : r.fallback()));
    await page.click("#lg-card > summary");
    await page.locator("#lg-chg .pill").waitFor();
    assert.equal(await page.locator("#fw-card img, #st-sd img, #st-ap img, #lg-card img").count(), 0);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    assert.match(await page.textContent("#st-ap"), /<img src=x/);
    assert.match(await page.textContent("#lg-chg"), /<img src=x/);
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the card Log keeps the DOM of main: live, paused with waiting lines, an error, and the changed levels (#199, #200, #334)", async () => {
    const lv = fixture("GET /api/log/level");
    lv.changed = [{ tag: "edge", level: "debug" }, { tag: "poll", level: "warn" }];
    await open(undefined, (p) => p.route("**/api/log/level", (r) => (r.request().method() === "GET" ? r.fulfill({ json: lv }) : r.fallback())));
    const sels = ["#lg-st", "#lg-info", "#lg-chg", "#lg-tag", "#lg-lvl", "#lg-lines"];
    const dom = async () => ({ ...(await fieldDom(sels, true)), chg: await page.evaluate(() => document.getElementById("lg-chg").className) });
    await page.click("#lg-card > summary");
    await page.locator("#lg-lines .ln").first().waitFor();
    await page.locator("#lg-chg .pill").first().waitFor();
    const live = await dom();
    await page.click("#lg-pause");
    mock.answer("GET /api/log", { ...fixture("GET /api/log"), since: 2, last: 4, lines: ["I (40000) web: one", "E (40001) bus: two"] });
    await waitText("#lg-st", /^Paused: 2 new lines wait$/);
    const paused = await dom();
    await page.click("#lg-pause");
    mock.answer("GET /api/log", { error: "busy" }, 503);
    await waitText("#lg-st", /^No log lines \(503\): busy$/);
    const failed = await dom();
    await sameDom(TAB2_DOM, "log", { live, paused, failed }, ["live", "paused", "failed"]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* #334, part 2: the cards follow the later answers of GET /api/status and GET /api/firmware, and
 * the actions of the cards Firmware and Log. These tests pass on main (fe84c1e) and on the move. */
/** The answer of GET /api/firmware at the next polls. */
const setFw = (w) => mock.answer("GET /api/firmware", w);
/** Open the page with @p w as the answer of GET /api/firmware; GET /api/status stays the answer of the mock. */
async function openFw(w) {
    await open(undefined, () => setFw(w));
    await page.waitForFunction(() => document.getElementById("fw-run").textContent !== "…");
}
const BUSY = "A transfer is in progress. A new update is possible after its end.";
const noPanel = async (why) => assert.equal(await page.locator("#fw-panel > *").count(), 0, why);
/** The detail of a refusal of the pre-flight check for the image @p v. */
const nvsRef = (v) => `pre-flight check: image ${v} refused: NVS format 3 (this firmware reads 2); force installs it into recovery mode`;
/** The state of the install area: [inert, the class locked, the lock text (or null when hidden)]. */
const fwLock = () => page.evaluate(() => {
    const i = document.getElementById("fw-inst"), l = document.getElementById("fw-lock");
    return [i.inert, i.classList.contains("locked"), l.classList.contains("hidden") ? null : l.textContent];
});
const fwW0 = () => fixture("GET /api/firmware");

test("the card Firmware follows a later poll: a download that progresses and restarts, the trial countdown and its end (#215, #334)", async () => {
    let w = { ...fwW0(), phase: "downloading", state: "downloading e2e-v2", progress: 42, bytes: 420000, total: 1000000 };
    await openFw(w);
    await waitText("#fw-panel h3", /^Download of e2e-v2: 42 %$/);
    assert.deepEqual(await fwLock(), [true, true, BUSY]);
    assert.equal(await page.textContent("#fw-last-s"), "42 %");
    setFw(w = { ...w, progress: 80, bytes: 800000 });
    await waitText("#fw-panel h3", /^Download of e2e-v2: 80 %$/);
    assert.equal(await page.$eval("#fw-panel .prog i", (e) => e.style.width), "80%");
    assert.equal(await page.textContent("#fw-panel .mut"), "800000 of 1000000 B.");
    assert.equal(await page.textContent("#fw-last-s"), "80 %");
    setFw(w = { ...w, phase: "restarting", state: "restarting into e2e-v2", progress: 100 });
    await waitText("#fw-last", /^restarting into e2e-v2$/);
    await noPanel("no panel during the restart");
    assert.deepEqual(await fwLock(), [true, true, BUSY]);
    setFw(w = { ...fwW0(), running: "e2e-v2", phase: "testing", state: "testing e2e-v2", trial: true, trial_left_s: 25, expected_mode: "normal",
        other: "0.9.0-test", other_state: "previous", can_boot_other: false });
    await waitText("#fw-panel h3", /^e2e-v2 runs on trial: 25 s left$/);
    assert.equal(await page.$eval("#fw-panel .prog i", (e) => e.style.width), "58%");
    assert.deepEqual(await fwLock(), [true, true, "Possible after the trial (25 s)."]);
    assert.equal(await page.textContent("#fw-last-s"), "25 s left");
    assert.equal(await page.isDisabled("#fw-other"), true);
    assert.equal(await page.textContent("#fw-other-p"), "Possible after the trial. Then you can go back to 0.9.0-test in ota_1.");
    setFw(w = { ...w, trial_left_s: 10 });
    await waitText("#fw-panel h3", /^e2e-v2 runs on trial: 10 s left$/);
    assert.equal(await page.$eval("#fw-panel .prog i", (e) => e.style.width), "83%");
    assert.deepEqual(await fwLock(), [true, true, "Possible after the trial (10 s)."]);
    setFw({ ...w, phase: "installed", state: "installed e2e-v2", trial: false, trial_left_s: 0, can_boot_other: true });
    await waitText("#fw-last", /^installed e2e-v2$/);
    assert.equal(await page.textContent("#fw-last-s"), "Confirmed after the trial.");
    await noPanel("no panel after the trial");
    assert.deepEqual(await fwLock(), [false, false, null]);
    assert.equal(await page.isDisabled("#fw-other"), false);
    assert.equal(await page.textContent("#fw-run"), "e2e-v2");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the upload panel shows the upload while its request runs; the install area is locked, and opens at the end (#215, #334)", async () => {
    await openFw(fwW0());
    const hold = deferred();
    let req = null;
    await page.route("**/api/firmware", async (r) => {
        if (r.request().method() !== "POST") return r.fallback();
        req = r.request();
        await hold.p;
        await r.fulfill({ status: 500, json: { ok: false, error: "flash write failed" } });
    });
    await page.click('#fw-card [data-src="file"]');
    await page.setInputFiles("#fw-file", { name: "gw.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(4096, 0xe9) });
    await page.fill("#fw-sha", "A".repeat(64));
    await page.click("#fw-go");
    await (await dialog("Install gw.bin?")).click();
    await until(() => req !== null, "the upload");
    await waitText("#fw-panel h3", /^Upload of gw\.bin: \d+ %$/);
    assert.match(await page.textContent("#fw-panel .mut"), /^\d+ of 4096 B\. SHA-256 check: on\.$/);
    assert.equal(await page.getAttribute("#fw-panel .panel", "role"), "status");
    assert.equal(await page.textContent("#fw-last"), "uploading");
    assert.match(await page.textContent("#fw-last-s"), /^\d+ %, from this page$/);
    assert.deepEqual(await fwLock(), [true, true, BUSY]);
    assert.equal(req.headers()["x-image-sha256"], "a".repeat(64), "the SHA-256 in small letters");
    assert.equal(req.url().endsWith("/api/firmware"), true, "no force");
    hold.release();
    await waitText("#fw-msg", /^Refused \(500\): flash write failed$/);
    await noPanel("no panel after the upload");
    assert.deepEqual(await fwLock(), [false, false, null]);
    assert.equal(await page.textContent("#fw-last"), "idle");
    assert.equal(await page.isVisible("#fw-ref"), false);
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a download of this page that the pre-flight check refuses at a later poll shows the box; its button sends the download with force (#192, #193, #215, #334)", async () => {
    // a refusal of a download that this page did not start: no box
    await openFw({ ...fwW0(), phase: "failed", state: "failed: pre-flight check", detail: nvsRef("e2e-v8") });
    await waitText("#fw-last-s", /^The pre-flight check refused e2e-v8\.$/);
    assert.equal(await page.textContent("#fw-last"), "failed");
    const bodies = [], answer = mock.answer;   // a route handler runs outside the store of the test
    await page.route("**/api/firmware", (r) => {
        if (r.request().method() !== "POST") return r.fallback();
        bodies.push(JSON.parse(r.request().postData()));
        // the firmware sets the phase "downloading" before its answer 202 (gw_fw.c)
        answer("GET /api/firmware", { ...fwW0(), phase: "downloading", state: "downloading", progress: 0, bytes: 0, total: 0 });
        return r.fulfill({ status: 202, json: { ok: true } });
    });
    await waitPolls(nPolls() + 2);
    assert.equal(await page.isVisible("#fw-ref"), false, "no box for a download of another page");
    setFw(fwW0());
    await waitText("#fw-last", /^idle$/);
    const url = "https://srv.example/fw/e2e-v9.bin";
    await page.click('#fw-card [data-src="url"]');
    await page.fill("#fw-url", url);
    await page.click("#fw-go");
    await (await dialog("Download and install the image?")).click();
    await waitText("#fw-msg", /^Download started: the gateway restarts at the end\.$/);
    setFw({ ...fwW0(), phase: "downloading", state: "downloading e2e-v9", progress: 10, bytes: 100, total: 1000 });
    await waitText("#fw-panel h3", /^Download of e2e-v9: 10 %$/);
    assert.equal(await page.textContent("#fw-panel .mut"), "100 of 1000 B, from srv.example. SHA-256 check: off.");
    setFw({ ...fwW0(), phase: "failed", state: "failed: pre-flight check", detail: nvsRef("e2e-v9") });
    await page.locator("#fw-ref:not(.hidden)").waitFor();
    assert.equal(await page.textContent("#fw-ref h3"), "The pre-flight check refused e2e-v9.bin (e2e-v9)");
    assert.deepEqual(await page.locator("#fw-ref li").allTextContents(), ["NVS format 3 (this firmware reads 2)"]);
    assert.equal(await page.textContent("#fw-rgo"), "Install into recovery mode");
    assert.equal(await page.locator("#fw-ref p.warn").count(), 1, "the caution of the NVS");
    assert.equal(await page.textContent("#fw-last-s"), "The pre-flight check refused e2e-v9.");
    await waitPolls(nPolls() + 2);
    assert.equal(await page.isVisible("#fw-ref"), true, "the box stays at the next polls");
    // Esc in the confirmation keeps the box and sends nothing
    await page.click("#fw-rgo");
    await dialog("Install e2e-v9 into recovery mode?");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.getElementById("dlg").open);
    assert.equal(await page.isVisible("#fw-ref"), true);
    assert.equal(bodies.length, 1);
    await page.click("#fw-rgo");
    await (await dialog("Install e2e-v9 into recovery mode?")).click();
    await until(() => bodies.length === 2, "the download with force");
    assert.deepEqual(bodies, [{ url }, { url, force: true }]);
    await page.locator("#fw-ref").waitFor({ state: "hidden" });
    await waitText("#fw-msg", /^Download started: the gateway restarts at the end\.$/);
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Restart into the other slot: a refusal of the pre-flight check gives the box; its button restarts with force; another 409 gives a message (#192, #193, #215, #334)", async () => {
    await openFw({ ...fwW0(), other: "e2e-v2", other_state: "previous", can_boot_other: true });
    await waitText("#fw-other", /^Restart into e2e-v2$/);
    const ans = [{ status: 409, json: { error: "busy: a transfer is in progress" } },
        { status: 409, json: { error: "pre-flight check: image e2e-v2 refused: configuration schema 4 (this firmware reads 3); force installs it into recovery mode" } },
        { status: 202, json: { ok: true } }];
    const paths = [];
    await page.route("**/api/firmware/other**", (r) => {
        const u = new URL(r.request().url());
        paths.push(u.pathname + u.search);
        return r.fulfill(ans[paths.length - 1]);
    });
    await page.click("#fw-other");
    await (await dialog("Restart into e2e-v2?")).click();
    await waitText("#fw-msg", /^Not restarted \(409\): busy: a transfer is in progress$/);
    assert.equal(await page.isVisible("#fw-ref"), false, "no box for another error");
    await page.click("#fw-other");
    await (await dialog("Restart into e2e-v2?")).click();
    await page.locator("#fw-ref:not(.hidden)").waitFor();
    assert.equal(await page.textContent("#fw-ref h3"), "The pre-flight check refused the image of the other slot (e2e-v2)");
    assert.deepEqual(await page.locator("#fw-ref li").allTextContents(), ["Configuration schema 4 (this firmware reads 3)"]);
    assert.match(await page.textContent("#fw-ref p"), /^You can start the image in recovery mode\./);
    assert.equal(await page.locator("#fw-ref p.warn").count(), 0, "no caution of the NVS");
    assert.equal(await page.textContent("#fw-rgo"), "Restart into recovery mode");
    assert.equal(await page.textContent("#fw-msg"), "", "the box replaces the message");
    await page.click("#fw-rgo");
    await (await dialog("Restart into e2e-v2 in recovery mode?")).click();
    await waitText("#fw-msg", /^Restarting into the other slot…$/);
    assert.deepEqual(paths, ["/api/firmware/other", "/api/firmware/other", "/api/firmware/other?force=1"]);
    assert.equal(await page.isVisible("#fw-ref"), false, "the forced restart closes the box");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the cards microSD card, Access point, Restart and reset and the recovery panel of Firmware follow a later poll (#187, #209, #215, #334)", async () => {
    await open();
    await waitText("#st-sd", /^Card: no card/);
    const view = () => page.evaluate(() => {
        const $ = (id) => document.getElementById(id);
        return { fmt: $("sd-fmt").getAttribute("aria-disabled") === "true", rst: !$("sd-rst").classList.contains("hidden"), stop: !$("ap-stop").classList.contains("hidden"),
            safe: $("rr-safe").disabled, note: !$("rr-note").classList.contains("hidden"), title: $("rr-restart").title };
    });
    const T0 = "The gateway disconnects from MQTT, stops the polling and starts again.";
    assert.deepEqual(await view(), { fmt: false, rst: false, stop: false, safe: false, note: false, title: T0 });
    const s = fixture("GET /api/status");
    s.card = { state: "formatting", name: "SD8", size_mb: 7600 };
    s.card_format = { state: "running", elapsed_s: 7 };
    s.ap = { ...s.ap, running: true, security: "wpa2", key: "web_password", clients: 2, left_s: 125 };
    mock.answer("GET /api/status", s);
    await waitText("#st-sd", /Format: formatting… 7 s$/);
    assert.equal(await page.textContent("#st-ap"), "GW-GW01 is on. Wi-Fi password: the web password. Clients: 2.It stops in 2 min 5 s.");
    assert.deepEqual(await view(), { fmt: true, rst: false, stop: true, safe: false, note: false, title: T0 });
    s.card_format = { state: "running", elapsed_s: 9 };
    s.ap = { ...s.ap, clients: 0, left_s: 30 };
    mock.answer("GET /api/status", s);
    await waitText("#st-sd", /Format: formatting… 9 s$/);
    await waitText("#st-ap", /It stops in 30 s if no client connects\.$/);
    s.card = { state: "formatted", name: "SD8", size_mb: 7600 };
    s.card_format = { state: "done", duration_s: 12, fat: "FAT32", cluster: 32768, size_mb: 7600 };
    s.ap = { ...s.ap, running: false, last_stop: "request", clients: 0, left_s: null };
    s.mode = "recovery";
    s.safe_mode = { active: true, cause: "request", left_s: 3000 };
    mock.answer("GET /api/status", s);
    await waitText("#st-sd", /Format: done in 12 s: FAT32, cluster 32 KB, 7600 MB\. Restart the gateway to use the card\.$/);
    assert.equal(await page.textContent("#st-ap"), "Off (closed on request). To start it, push the BOOT button of the gateway for 2 to 10 s.");
    assert.deepEqual(await view(), { fmt: false, rst: true, stop: false, safe: true, note: true, title: "Ends safe mode. The gateway starts in normal mode." });
    assert.equal(await page.locator("#fw-panel > *").count(), 0, "safe mode is not the recovery after a rejected configuration");
    assert.doesNotMatch(await page.textContent("#fw-run-s"), /recovery mode/);
    // recovery mode after a rejected configuration: the panel and the mark of the card Firmware
    s.safe_mode = { active: false, cause: "", left_s: 0 };
    s.config = { ...s.config, error: "devices[0].unit_id: out of range" };
    s.card_format = { state: "failed", duration_s: 3, error: "write error" };
    mock.answer("GET /api/status", s);
    await waitText("#fw-panel h3", /^Recovery mode: the configuration was rejected$/);
    assert.equal(await page.textContent("#fw-panel p"), "devices[0].unit_id: out of range");
    assert.equal(await page.textContent("#fw-run-s"), "in ota_0 · recovery mode");
    assert.match(await page.textContent("#st-sd"), /Format: failed after 3 s: write error$/);
    assert.deepEqual(await view(), { fmt: false, rst: false, stop: false, safe: false, note: false, title: T0 });
    mock.answer("GET /api/status", fixture("GET /api/status"));
    await waitText("#st-sd", /^Card: no card/);
    await page.locator("#fw-panel > *").waitFor({ state: "detached" });
    assert.equal(await page.textContent("#fw-run-s"), "in ota_0");
    assert.equal(await page.textContent("#st-ap"), "Off. To start it, push the BOOT button of the gateway for 2 to 10 s.");
    assert.deepEqual(await view(), { fmt: false, rst: false, stop: false, safe: false, note: false, title: T0 });
});

test("the card Firmware stays empty until an answer of GET /api/firmware, also in recovery mode (#215, #334)", async () => {
    const s = fixture("GET /api/status");
    s.mode = "recovery";
    s.config = { ...s.config, error: "devices[0].unit_id: out of range" };
    await open(undefined, () => {
        mock.answer("GET /api/firmware", { ok: false, error: "no memory" }, 503);
        mock.answer("GET /api/status", s);
    });
    await waitPolls(nPolls() + 2);
    const card = () => page.evaluate(() => ["fw-run", "fw-run-s", "fw-last", "fw-last-s", "fw-oth", "fw-oth-s", "fw-mq", "fw-panel"]
        .map((id) => document.getElementById(id).textContent));
    assert.deepEqual(await card(), ["…", "", "", "", "", "", "", ""], "no value of the card without an answer (as on main)");
    mock.answer("GET /api/firmware", fixture("GET /api/firmware"));
    await waitText("#fw-panel h3", /^Recovery mode: the configuration was rejected$/);
    assert.equal(await page.locator("#fw-panel p").first().textContent(), "devices[0].unit_id: out of range");
    assert.equal(await page.textContent("#fw-run-s"), "in ota_0 · recovery mode");
    assert.equal(await page.textContent("#fw-mq"), "On");
});

test("the card Log: Reset of a changed level and Reset all send their requests; a new build level changes the labels (#199, #334)", async () => {
    const lv = fixture("GET /api/log/level");
    lv.changed = [{ tag: "edge", level: "debug" }, { tag: "poll", level: "warn" }];
    const s = fixture("GET /api/status");
    s.log_levels = lv.changed;
    await open(undefined, (p) => p.route("**/api/log/level", (r) => (r.request().method() === "GET" ? r.fulfill({ json: lv }) : r.fallback())));
    mock.answer("GET /api/status", s);
    await page.click("#lg-card > summary");
    const reset = (name) => page.getByRole("button", { name, exact: true });
    await reset("Reset edge to info").waitFor();
    assert.deepEqual(await page.locator("#lg-chg button").evaluateAll((b) => b.map((x) => x.getAttribute("aria-label") ?? x.textContent)),
        ["Reset edge to info", "Reset poll to info", "Reset all"]);
    assert.equal(await page.isVisible("#lg-chg"), true);
    lv.build = "warn";   // the next GET /api/log/level (after the request) gives another build level
    await reset("Reset edge to info").click();
    await waitText("#lg-msg", /^edge: info$/);
    assert.equal(await page.getAttribute("#lg-msg", "class"), "ok");
    await reset("Reset edge to warn").waitFor();
    assert.equal(await reset("Reset poll to warn").count(), 1);
    await reset("Reset all").click();
    await waitText("#lg-msg", /^Every tag: warn$/);
    assert.deepEqual(mock.requests.filter((r) => r.method === "POST" && r.path === "/api/log/level").map((r) => JSON.parse(r.body)),
        [{ tag: "edge", level: "info" }, { reset: true }]);
    // no changed level: the row is hidden
    lv.changed = [];
    s.log_levels = [];
    mock.answer("GET /api/status", s);
    await page.locator("#lg-chg").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#lg-chg > *").count(), 0);
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the card Log: Resume adds the lines that waited during the pause, in their order (#200, #334)", async () => {
    let gate = false, at4 = 0;
    const base = { ...fixture("GET /api/log"), last: 4, count: 4 };
    await open(undefined, (p) => p.route((u) => u.pathname === "/api/log", (r) => {
        const since = new URL(r.request().url()).searchParams.get("since");
        if (!gate || since === "0") return r.fallback();
        if (since === "2") return r.fulfill({ json: { ...base, since: 2, lines: ["I (40000) web: one", "E (40001) bus: two"] } });
        at4++;
        return r.fulfill({ json: { ...base, since: 4, lines: [] } });
    }));
    const lines = () => page.locator("#lg-lines .ln").allTextContents();
    await page.click("#lg-card > summary");
    await page.locator("#lg-lines .ln").nth(1).waitFor();
    await page.click("#lg-pause");
    assert.equal(await page.textContent("#lg-pause"), "Resume");
    gate = true;
    await waitText("#lg-st", /^Paused: 2 new lines wait$/);
    const before = await lines();
    assert.equal(before.length, 2, "the view does not change during the pause");
    await page.click("#lg-pause");
    assert.equal(await page.textContent("#lg-pause"), "Pause");
    await waitText("#lg-st", /^Live: new lines every 2 s$/);
    const rows = await page.locator("#lg-lines .ln").evaluateAll((d) => d.map((x) => [x.textContent, x.className]));
    assert.deepEqual(rows.map((x) => x[0]), [...before, "I (40000) web: one", "E (40001) bus: two"]);
    assert.deepEqual(rows.slice(2).map((x) => x[1]), ["ln", "ln e"]);
    const n4 = at4;
    await until(() => at4 >= n4 + 2, "two more polls of the log", 10000);
    assert.equal((await lines()).length, 4, "the waiting lines come one time");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* Issue #387: ask() of dialog.js moves from innerHTML to Preact nodes, and esc() of fields.js goes
 * away. These tests pin the dialog #dlg of each caller on main (1ebc6b7): its DOM, its title, its
 * OK button, its word row and its focus, and the contract of ask(). The values that the callers
 * escape today have the characters < & " : the fixture shows that they are text. */
const DLG_DOM = join(ROOT, "idf/test/web/fixtures/dialogs.json");
const XS = 'A<b>&"c', XSSID = 'GW<i>&"1', XT = 'T<&"2';
/** The answer of GET /api/status of these tests: the gateway name and the SSID with < & ", then @p change. */
function stX(change) {
    const s = fixture("GET /api/status");
    s.gateway = { name: XS, location: "" };
    s.ap = { ...s.ap, ssid: XSSID };
    change?.(s);
    return s;
}
/** The answer of GET /api/firmware of these tests: the slot and the running image with < & ". */
const fwX = (more) => ({ ...fwW0(), running: 'r<&"1', other_slot: 'ota<&"1', ...more });
/** Open the page with the stored document @p config and the answers @p st and @p fw; wait for the
 *  first status (who() of a dialog) and the first draw of the card Firmware. */
async function openX({ config, st = stX(), fw = fwX() } = {}) {
    await open({ config }, () => {
        mock.answer("GET /api/status", st);
        mock.answer("GET /api/firmware", fw);
    });
    await page.waitForFunction((n) => document.title.startsWith(n), st.gateway.name);
    await page.waitForFunction(() => document.getElementById("fw-run").textContent !== "…");
}
/** The parts of #dlg that a test of ask() examines, other than the DOM of its children. */
const dlgMeta = () => page.evaluate(() => {
    const $ = (id) => document.getElementById(id), ok = $("dlg-ok");
    return { title: $("dlg-t").textContent, ok: [ok.textContent, ok.className, ok.disabled],
        word: $("dlg-w").classList.contains("hidden") ? null : $("dlg-wl").textContent, focus: document.activeElement.id };
});
/** The documents of the dialogs of the device types: names with < & ". */
const dtX = () => fullWith((d) => {
    d.devices[0].name = XS;
    d.device_types.push({ name: XT, tags: uintTags(2) });
});
const parX = () => fullWith((d) => {
    const ty = d.device_types[0];
    ty.name = XT;
    ty.params[0].name = 'M<&"x';
    Object.assign(d.devices[1], { name: 'Pu<mp>&"1', type: XT, params: { 'M<&"x': '<i>P&"2</i>' } });
    d.devices.push({ name: "Pump<2>", unit_id: 3, type: XT }, { name: 'P&"3', unit_id: 4, type: XT });
});
const ROGUE = 'gw<b>&"c.bin';
async function upload(name = ROGUE) {
    await page.click('#fw-card [data-src="file"]');
    await page.setInputFiles("#fw-file", { name, mimeType: "application/octet-stream", buffer: Buffer.alloc(4096, 0xe9) });
    await page.click("#fw-go");
}
async function download(url) {
    await page.click('#fw-card [data-src="url"]');
    await page.fill("#fw-url", url);
    await page.fill("#fw-sha", "ab".repeat(32));
    await page.click("#fw-go");
}
async function typeCard(config) {
    await openX({ config });
    await tab("config");
    await page.click("#cc-open");
}
async function changed() {
    await openX();
    await tab("config");
    await page.fill('[data-p="mqtt.host"]', "192.168.1.11");
    await waitText("#b-chg", /^1 change/, "attached");
}
/** [name, title, open]: open() opens the page and the dialog of one caller of ask(). */
const DIALOGS = [
    ["type-use", `Use the tags of the type ${XT}?`, async () => { await typeCard(dtX()); await page.selectOption(dv(0, "type"), XT); }],
    ["type-make", `Make a device type from the tags of ${XS}`, async () => { await typeCard(dtX()); await page.click('[data-mk-type="0"]'); }],
    ["param-remove", 'Remove the parameter M<&"x?', async () => { await typeCard(parX()); await page.click('[data-del-par="0|0"]'); }],
    ["fw-force", 'Install e<&"9 into recovery mode?', async () => {
        await openX();
        await page.route("**/api/firmware", (r) => (r.request().method() === "POST"
            ? r.fulfill({ status: 409, json: { error: nvsRef('e<&"9') } }) : r.fallback()));
        await upload();
        await (await dialog(`Install ${ROGUE}?`)).click();
        await page.locator("#fw-ref:not(.hidden)").waitFor();
        await page.click("#fw-rgo");
    }],
    ["fw-url", "Download and install the image?", async () => { await openX(); await download('https://srv.example/fw/a<b>&"c.bin'); }],
    ["fw-file", `Install ${ROGUE}?`, async () => { await openX(); await upload(); }],
    ["fw-prev", "Restore the configuration from before the update?", async () => {
        await openX({ st: stX((s) => { s.mode = "recovery"; }), fw: fwX({ cfg_prev: { version: '0.8<&"', saved: 1764500000, schema: 3 }, cfg_prev_restore: true }) });
        await page.click("#fw-prev");
    }],
    ["fw-other", 'Restart into e<&"2?', async () => {
        await openX({ fw: fwX({ other: 'e<&"2', other_state: "previous", can_boot_other: true }) });
        await page.click("#fw-other");
    }],
    ["ap-close", "Close the access point?", async () => {
        await openX({ st: stX((s) => Object.assign(s.ap, { running: true, security: "wpa2", key: "web_password", clients: 2, left_s: 600, request_via_ap: true })) });
        await page.click("#ap-stop");
    }],
    ["sd-format", "Format the microSD card?", async () => {
        await openX({ st: stX((s) => { s.card = { state: "mounted", name: 'SD<&"16', size_mb: 15193, fat: "FAT32", cluster: 32768, free_mb: 15000, other_entries: 2 }; }) });
        await page.click("#sd-fmt");
    }],
    ["core-dump", "Erase the core dump?", async () => {
        await openX({ st: stX((s) => { s.core_dump = { present: true, state: "valid", size: 65536 }; }) });
        await page.click("#cd-del");
    }],
    ["restart", "Restart the gateway?", async () => { await openX(); await page.click("#rr-restart"); }],
    ["safe-mode", "Restart into safe mode?", async () => { await openX(); await page.click("#rr-safe"); }],
    ["factory-reset", "Do a factory reset of the gateway?", async () => { await openX(); await page.click("#rr-reset"); }],
    ["do-pulse", "Pulse DO 3?", async () => { await openX(); await page.click(doBtn(3)); }],
    ["save", "Save the 1 change and restart?", async () => { await changed(); await page.click("#b-save"); }],
    ["web-password", "Remove the web password?", async () => {
        await openX();
        await tab("config");
        await page.fill('[data-p="web.password"]', "");
        await save();
    }],
    ["web-off", "Turn off the web interface?", async () => {
        await openX();
        await tab("config");
        await page.uncheck('[data-p="web.enabled"]');
        await save();
    }],
    ["discard", "Discard the 1 change?", async () => { await changed(); await page.click("#b-disc"); }],
    ["cert-remove", "Remove spare.pem?", async () => {
        const certs = [{ subject: 'CN=<b>&"x', not_after: "2035-01-01", ca: true }];
        await openFiles({ files: { ...FILES0(), files: [...FILES0().files, { ...newCa, name: "spare.pem", certs }], count: 4 } });
        await page.click('#pf .pf-t [data-pfrm="spare.pem"]');
    }],
];
for (const [name, title, go] of DIALOGS) {
    test(`the dialog keeps the DOM of main, its values are text, and Cancel closes it and sends nothing (${name}, #387)`, async () => {
        await go();
        await dialog(title);
        const meta = await dlgMeta();
        const got = { "#dlg": (await fieldDom(["#dlg"], true))["#dlg"], meta };
        await sameDom(DLG_DOM, name, got, ["#dlg", "meta"]);
        // the focus: the word field when there is a word, else the input field, else Cancel
        const input = await page.locator("#dlg-b #dlg-n").count();
        assert.equal(meta.focus, meta.word ? "dlg-i" : input ? "dlg-n" : "dlg-no");
        const n = writes().length;
        await page.click("#dlg-no");
        await page.locator("#dlg[open]").waitFor({ state: "detached" });
        await page.waitForTimeout(200);
        assert.deepEqual(writes().slice(n), [], "Cancel sends nothing");
        await page.unrouteAll({ behavior: "ignoreErrors" });
    });
}

/** Callers of ask() with a value that has markup: the dialog shows it as text. */
const XSS_DIALOGS = [
    ["the name of a device (Make a type)", `Make a device type from the tags of ${BAD}`, async () => {
        await typeCard(fullWith((d) => { d.devices[0].name = BAD; }));
        await page.click('[data-mk-type="0"]');
    }],
    ["the SSID of the access point", "Close the access point?", async () => {
        await openX({ st: stX((s) => Object.assign(s.ap, { ssid: BAD, running: true, security: "wpa2", key: "web_password", clients: 1, left_s: 600 })) });
        await page.click("#ap-stop");
    }],
    ["the URL of an image", "Download and install the image?", async () => { await openX(); await download(`https://srv.example/${BAD}.bin`); }],
    ["the gateway name (Save and restart)", "Save the 1 change and restart?", async () => {
        await openX({ st: stX((s) => { s.gateway.name = BAD; }) });
        await tab("config");
        await page.fill('[data-p="mqtt.host"]', "192.168.1.11");
        await waitText("#b-chg", /^1 change/, "attached");
        await page.click("#b-save");
    }],
];
for (const [what, title, go] of XSS_DIALOGS) {
    test(`a value with markup in a dialog is text: ${what} (#387)`, async () => {
        await go();
        await dialog(title);
        assert.equal(await page.locator("#dlg img").count(), 0, "no element img");
        assert.match(await page.textContent("#dlg-b"), /<img src=x onerror="window\.__xss=1">/);
        assert.equal(await page.evaluate(() => window.__xss), undefined);
        await page.click("#dlg-no");
        await page.locator("#dlg[open]").waitFor({ state: "detached" });
    });
}

test("the word FORMAT: any case and spaces around it; OK and Enter do nothing with another text; Enter confirms the word one time (#310, #387)", async () => {
    await openX({ st: stX((s) => { s.card = { state: "mounted", name: "SD16", size_mb: 15193, fat: "FAT32", cluster: 32768, free_mb: 15000 }; }) });
    await page.click("#sd-fmt");
    const ok = await dialog("Format the microSD card?");
    assert.equal(await ok.isDisabled(), true, "OK starts disabled");
    for (const [v, off] of [["FORMA", true], ["FORMAT X", true], ["F ORMAT", true], ["format", false], ["  FoRmAt ", false], ["", true]]) {
        await page.fill("#dlg-i", v);
        assert.equal(await ok.isDisabled(), off, JSON.stringify(v));
    }
    await enterWordOnce("FORMATS", " format ", "/api/card/format?confirm=1");
});

test("a dialog after another starts with an empty word field and the state of its own options (#387)", async () => {
    await openX();
    await page.click("#rr-reset");
    await dialog("Do a factory reset of the gateway?");
    await page.fill("#dlg-i", "erase");
    assert.equal(await page.isDisabled("#dlg-ok"), false);
    await page.keyboard.press("Escape");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    await page.click("#rr-reset");
    await dialog("Do a factory reset of the gateway?");
    assert.deepEqual([await page.inputValue("#dlg-i"), await page.isDisabled("#dlg-ok")], ["", true], "the word field is empty again");
    await page.click("#dlg-no");
    await page.click("#rr-restart");
    await dialog("Restart the gateway?");
    assert.deepEqual([await page.isVisible("#dlg-w"), await page.isDisabled("#dlg-ok"), await page.getAttribute("#dlg-ok", "class")], [false, false, "pri"],
        "no word row, OK enabled, not the danger style");
    await page.click("#dlg-no");
    assert.deepEqual(writes(), []);
});

test("the input field of Make a type: the error of check() at the field keeps the dialog open; an input clears it; Enter confirms (#213, #387)", async () => {
    await typeCard(undefined);
    await page.click('[data-mk-type="0"]');
    await dialog("Make a device type from the tags of Meter1");
    const HINT = "1 to 39 bytes. No /, + or #. It is also the name of the Sparkplug template.";
    const field = () => page.evaluate(() => {
        const n = document.getElementById("dlg-n"), h = document.getElementById("dlg-nh");
        return [n.value, n.className, n.getAttribute("aria-invalid"), n.getAttribute("aria-describedby"), h.className, h.textContent, document.activeElement.id];
    });
    assert.deepEqual(await field(), ["Meter1", "", null, "dlg-nh", "hint", HINT, "dlg-n"]);
    for (const [v, er] of [["pumptype", "The type PumpType differs from this name only in case. Give a different name."],
        ["  ", "Give a name for the type."], ["A/B", "No /, + or #."], ["PumpType", "The type PumpType already exists. Give a different name."]]) {
        await page.fill("#dlg-n", v);
        assert.deepEqual((await field()).slice(1, 6), ["", null, "dlg-nh", "hint", HINT], "an input clears the error");
        await page.click("#dlg-ok");
        assert.deepEqual(await field(), [v, "err", "true", "dlg-nh", "ferr", er, "dlg-n"], v);
        assert.equal(await page.locator("#dlg[open]").count(), 1, "the dialog stays open");
    }
    // Enter in the field with an error keeps the dialog open
    await page.press("#dlg-n", "Enter");
    assert.equal(await page.locator("#dlg[open]").count(), 1);
    // the promise gives the name without the spaces around it
    await page.fill("#dlg-n", '  New<&"T ');
    await page.press("#dlg-n", "Enter");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    await tab("json");
    const j = await rawJson();
    assert.deepEqual([j.device_types[1].name, j.devices[0].type], ['New<&"T', 'New<&"T']);
    assert.deepEqual(writes(), []);
});

test("Esc in the input field closes the dialog of Make a type and changes nothing (#387)", async () => {
    await typeCard(undefined);
    await page.click('[data-mk-type="0"]');
    await dialog("Make a device type from the tags of Meter1");
    await page.fill("#dlg-n", "Other");
    await page.keyboard.press("Escape");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    await noChanges();
    assert.equal(await page.locator('[data-mk-type="0"]').count(), 1, "the device keeps its own tags");
});

/* #387: more of the contract of ask(): the content of a dialog is mounted for the dialog only (a
 * component of the body or the field keeps no state for the next dialog), a chain of dialogs, an
 * empty fact, and Enter in the word field of the factory reset. */
test("the input field of Make a type keeps the typed text after an error; the next dialog starts with its own value (#213, #387)", async () => {
    await typeCard(fullWith((d) => { d.devices.push({ name: "Meter2", unit_id: 3, tags: uintTags(2) }); }));
    await page.click('[data-mk-type="0"]');
    await dialog("Make a device type from the tags of Meter1");
    await page.fill("#dlg-n", "PumpType");
    await page.click("#dlg-ok");
    await page.locator("#dlg-n.err").waitFor();
    // the field is not controlled: the draw of the error keeps the typed text
    assert.equal(await page.inputValue("#dlg-n"), "PumpType");
    await page.press("#dlg-n", "End");
    await page.keyboard.type("2");
    assert.deepEqual([await page.inputValue("#dlg-n"), await page.$eval("#dlg-n", (n) => n.classList.contains("err"))], ["PumpType2", false], "an input after the error clears it and keeps the text");
    await page.fill("#dlg-n", "Typed");
    await page.click("#dlg-no");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    // the dialog of another device: its own value, no error, the hint
    await page.click('[data-mk-type="2"]');
    await dialog("Make a device type from the tags of Meter2");
    const field = () => page.evaluate(() => {
        const n = document.getElementById("dlg-n"), h = document.getElementById("dlg-nh");
        return [n.value, n.classList.contains("err"), n.getAttribute("aria-invalid"), h.className, document.activeElement.id];
    });
    assert.deepEqual(await field(), ["Meter2", false, null, "hint", "dlg-n"]);
    // an error, Esc, and the same device again: the value of the device, no error
    await page.fill("#dlg-n", "PumpType");
    await page.press("#dlg-n", "Enter");
    await page.locator("#dlg-n.err").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    await page.click('[data-mk-type="2"]');
    await dialog("Make a device type from the tags of Meter2");
    assert.deepEqual(await field(), ["Meter2", false, null, "hint", "dlg-n"]);
    await page.click("#dlg-no");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    await noChanges();
});

test("Load a file of the card Certificates: Cancel, then the dialog starts clean; OK with an error keeps the dialog and its state; OK with success closes it (#330, #387)", async () => {
    await openFiles();
    let files = FILES0(), fail = true;
    const seen = await filesRoute(() => files, (q) => {
        const fl = [{ ...newCa, name: q.get("name") }].concat(q.get("key_name") ? [{ name: q.get("key_name"), kind: "key", key_type: "EC P-256" }] : []);
        if (q.get("dry_run") === "1") return { status: 200, body: { files: fl } };
        if (fail) return { status: 500, body: { error: "the flash is full" } };
        files = { ...files, files: [...files.files, ...fl], count: files.count + fl.length };
        return { status: 201, body: { files: fl } };
    });
    const state = () => page.evaluate(() => {
        const $ = (id) => document.getElementById(id);
        return { t: $("dlg-t").textContent, f: $("pn-f").textContent, k: $("pn-k").textContent, n: $("pf-n").value,
            kf: $("pf-kf").classList.contains("hidden"), kn: $("pf-kn").value, ex: $("pf-ex").textContent, ok: $("dlg-ok").disabled };
    });
    const CLEAN = { t: "Load a file", f: "No file", k: "No file", n: "", kf: true, kn: "", ex: "", ok: true };
    await page.click("#pf-load");
    await dialog("Load a file");
    assert.deepEqual(await state(), CLEAN);
    await pick("f", "a.pem");
    await pick("k", "a.key", KEYPEM);
    await page.waitForFunction(() => document.getElementById("pf-kn").value === "a.key");
    await page.fill("#pf-n", "plant.pem");
    await waitText("#pf-ex", /^The gateway examined the files\./);
    await page.click("#dlg-no");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    await page.click("#pf-load");
    await dialog("Load a file");
    assert.deepEqual(await state(), CLEAN, "Cancel unmounts the body: no file, no name, no result");
    // OK and an error of the gateway: the dialog stays open with its files, names and the error
    await pick("f", "b.pem");
    await waitText("#pf-ex", /^The gateway examined the file\./);
    await page.click("#dlg-ok");
    await waitText("#pf-ex", /^Not loaded: the flash is full$/);
    assert.equal(await page.locator("#dlg[open]").count(), 1, "the dialog stays open");
    assert.deepEqual(await state(), { ...CLEAN, f: "b.pem", n: "b.pem", ex: "Not loaded: the flash is full", ok: false });
    // OK again with success: the dialog closes, and the next one starts clean
    fail = false;
    await page.click("#dlg-ok");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    await waitText("#pf-msg", /^b\.pem loaded\./);
    assert.deepEqual(seen.filter((x) => x.startsWith("PUT") && !x.includes("dry_run")), ["PUT /api/files?name=b.pem", "PUT /api/files?name=b.pem"]);
    await page.click("#pf-load");
    await dialog("Load a file");
    assert.deepEqual(await state(), CLEAN);
    await page.click("#dlg-no");
});

test("a chain of three dialogs (Save and restart, the web password, the web interface): each shows only its own content, and Cancel or OK acts on that dialog only (#194, #290, #387)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="web.password"]', "");
    await page.uncheck('[data-p="web.enabled"]');
    const body = () => page.textContent("#dlg-b");
    const chain = async (stopAt) => {
        await page.click("#b-save");
        await saveDialog();
        assert.match(await body(), /The gateway saves the configuration\./);
        if (stopAt === 1) return;
        await page.click("#dlg-ok");
        await dialog("Remove the web password?");
        assert.equal(await page.textContent("#dlg .fact"), "web.password: empty");
        assert.doesNotMatch(await body(), /The gateway saves the configuration\./, "nothing of the first dialog");
        assert.deepEqual((await dlgMeta()).ok, ["Remove the password", "dgo", false]);
        if (stopAt === 2) return;
        await page.click("#dlg-ok");
        await dialog("Turn off the web interface?");
        assert.equal(await page.textContent("#dlg .fact"), "Web interface · Enabled: off");
        assert.doesNotMatch(await body(), /commissioning password/, "nothing of the second dialog");
        assert.equal(await page.locator("#dlg-b p.fact").count(), 1);
    };
    // Cancel at the third dialog: no save, and the late close event of the dialogs before does not
    // close it while it is open
    await chain(3);
    await settle();
    assert.equal(await page.locator("#dlg[open]").count(), 1, "the third dialog stays open");
    await page.click("#dlg-no");
    await page.locator("#msg").getByText(/^Not saved\./).waitFor();
    // Esc at the second dialog
    await chain(2);
    await page.keyboard.press("Escape");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    await page.locator("#msg").getByText(/^Not saved\./).waitFor();
    assert.deepEqual(writes(), ["PUT /api/config?dry_run=1", "PUT /api/config?dry_run=1"], "only the dry runs");
    // OK at each dialog: one save
    await chain(3);
    await page.click("#dlg-ok");
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    assert.equal(await page.locator("#dlg[open]").count(), 0);
    assert.equal(writes().filter((x) => x === "PUT /api/config").length, 1);
    assert.equal(saved().web.enabled, false);
    assert.deepEqual(mock.state.secrets.sort(), ["mqtt", "wifi"], "the web password is removed");
});

test("Enter in the word field of the factory reset confirms one time; the dialog does not open again (#387)", async () => {
    await openX();
    await page.click("#rr-reset");
    await dialog("Do a factory reset of the gateway?");
    await enterWordOnce("eras", " Erase ", "/api/factory-reset?confirm=1");
});

test("a dialog with an empty fact has no p.fact: the dialogs of the HTTPS certificate when the gateway has no certificate (#330, #387)", async () => {
    await openFiles({ wcert: { ...WCERT0(), current: null } });
    await page.click("#wc-new");
    await dialog("Make a new self-signed certificate?");
    assert.equal(await page.locator("#dlg-b p.fact").count(), 0);
    assert.match(await page.textContent("#dlg-b"), /^The gateway makes a new key/, "the body comes first");
    await page.click("#dlg-no");
    await page.click("#wc-load");
    await dialog("Load the HTTPS certificate of the plant");
    assert.equal(await page.locator("#dlg-b p.fact").count(), 0);
    assert.match(await page.textContent("#dlg-b"), /^Certificate \(PEM, with the chain\)/, "the body comes first");
    await page.click("#dlg-no");
    // a dialog with a fact after them shows it
    await tab("status");
    await page.click("#rr-safe");
    await dialog("Restart into safe mode?");
    assert.equal(await page.locator("#dlg-b p.fact").count(), 1);
    await page.click("#dlg-no");
});

/* #343: the late answer of a dry run of a closed load dialog (its component is unmounted) must not
   enable OK of the next load dialog. This test fails before the fix of #343: ctl.ready(true) of the
   old body writes the shared OK button. */
test("a late dry run of a closed load dialog does not enable OK of the next dialog (#343, #387)", async () => {
    await openFiles();
    const hold = deferred();
    await filesRoute(() => FILES0(), async (q) => {
        if (q.get("dry_run") === "1") { await hold.p; return { status: 200, body: { files: [newCa] } }; }
        return { status: 500, body: { error: "no" } };
    });
    await page.click("#pf-load");
    await dialog("Load a file");
    await pick("f", "a.pem");
    await waitText("#pf-ex", /^The gateway examines the file…$/);
    await page.click("#dlg-no");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    await page.click("#wc-load");
    await dialog("Load the HTTPS certificate of the plant");
    assert.equal(await page.isDisabled("#dlg-ok"), true, "OK starts disabled");
    const late = page.waitForResponse((x) => x.url().includes("dry_run=1"));
    hold.release();
    await late;
    await settle();
    assert.equal(await page.isDisabled("#dlg-ok"), true, "OK of the new dialog stays disabled after the late dry run of the closed dialog");
    assert.deepEqual([await page.textContent("#pn-c"), await page.textContent("#pn-k"), await page.textContent("#wc-ex")], ["No file", "No file", ""]);
    await page.click("#dlg-no");
});

/* #346: the late answer of the final load of a closed load dialog (Cancel during the PUT) must not
   close the next dialog or unmount its body. This test fails before the fix of #346: the resolved
   go() calls end(true) of the old dialog, which closes the open dialog and renders null into #dlg-b. */
test("a late final load of a closed load dialog does not close the next dialog (#346, #387)", async () => {
    await openFiles();
    const hold = deferred();
    let files = FILES0();
    const seen = await filesRoute(() => files, async (q) => {
        if (q.get("dry_run") === "1") return { status: 200, body: { files: [newCa] } };
        await hold.p;
        files = withNew("a.pem");
        return { status: 201, body: { files: [{ ...newCa, name: "a.pem" }] } };
    });
    await page.click("#pf-load");
    await dialog("Load a file");
    await pick("f", "a.pem");
    await waitText("#pf-ex", /^The gateway examined the file\./);
    await page.click("#dlg-ok");
    await until(() => seen.includes("PUT /api/files?name=a.pem"), "no final load");
    await page.click("#dlg-no");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    await page.click("#wc-new");
    await dialog("Make a new self-signed certificate?");
    hold.release();
    await waitText("#pf-msg", /^a\.pem loaded\./);
    await settle();
    assert.equal(await page.locator("#dlg[open]").count(), 1, "the new dialog stays open after the late final load of the closed dialog");
    assert.match(await page.textContent("#dlg-b"), /The gateway makes a new key \(EC P-384\)/, "the new dialog keeps its body");
    assert.equal(await page.textContent("#dlg-t"), "Make a new self-signed certificate?");
    await page.click("#dlg-no");
});

/* #346: a new pick during the final load: the load fails, and OK stays disabled until the new file
   is examined. This test fails before #387: a false result of go() enabled OK at once. */
test("a failed load during a new pick leaves OK disabled until the new file is examined (#346, #387)", async () => {
    await openFiles();
    const put = deferred(), dry2 = deferred();
    let dry = 0;
    const seen = await filesRoute(() => FILES0(), async (q) => {
        if (q.get("dry_run") === "1") { if (++dry === 2) await dry2.p; return { status: 200, body: { files: [newCa] } }; }
        await put.p;
        return { status: 500, body: { error: "flash full" } };
    });
    await page.click("#pf-load");
    await dialog("Load a file");
    await pick("f", "a.pem");
    await waitText("#pf-ex", /^The gateway examined the file\./);
    await page.click("#dlg-ok");
    await until(() => seen.includes("PUT /api/files?name=a.pem"), "no final load");
    await pick("f", "b.pem");
    await until(() => dry === 2, "no dry run of the new file");
    const failed = page.waitForResponse((x) => x.request().method() === "PUT" && !x.url().includes("dry_run"));
    put.release();
    await failed;
    await settle();
    assert.equal(await page.isDisabled("#dlg-ok"), true, "OK stays disabled: the new file is not examined");
    dry2.release();
    await waitText("#pf-ex", /^The gateway examined the file\./);
    assert.equal(await page.isDisabled("#dlg-ok"), false, "OK after the examination of the new file");
    await page.click("#dlg-no");
});

/* A new pick during the final load: the answer of the old load does not replace the examination of
   the new file, and a load of the old file that worked does not close the dialog of the new pick.
   This test fails before the fix of the code review of #387. */
test("the answer of the load of the old file keeps the examination of the new pick (#346, #387)", async () => {
    await openFiles();
    let put = deferred(), fail = true;
    const seen = await filesRoute(() => FILES0(), async (q) => {
        if (q.get("dry_run") === "1") return { status: 200, body: { files: [newCa] } };
        if (q.get("name") === "a.pem") { await put.p; return fail ? { status: 500, body: { error: "flash full" } } : { status: 201, body: { files: [{ ...newCa, name: "a.pem" }] } }; }
        return { status: 500, body: { error: "no" } };
    });
    for (const ok of [false, true]) {
        await page.click("#pf-load");
        await dialog("Load a file");
        await pick("f", "a.pem");
        await waitText("#pf-ex", /^The gateway examined the file\./);
        const n = seen.filter((x) => x === "PUT /api/files?name=a.pem").length;
        await page.click("#dlg-ok");
        await until(() => seen.filter((x) => x === "PUT /api/files?name=a.pem").length === n + 1, "no final load");
        await pick("f", "b.pem");
        await waitText("#pf-ex", /^The gateway examined the file\./);
        fail = !ok;
        const done = page.waitForResponse((x) => x.url().includes("name=a.pem") && !x.url().includes("dry_run"));
        put.release();
        await done;
        await settle();
        assert.equal(await page.locator("#dlg[open]").count(), 1, `the dialog of the new pick stays open (load ${ok ? "worked" : "failed"})`);
        assert.match(await page.textContent("#pf-ex"), /^The gateway examined the file\./, `the examination of the new file stays (load ${ok ? "worked" : "failed"})`);
        assert.equal(await page.textContent("#pn-f"), "b.pem");
        await page.click("#dlg-no");
        await page.locator("#dlg[open]").waitFor({ state: "detached" });
        put = deferred();
    }
});

/* #376: a button whose request runs keeps the focus (aria-disabled, not disabled), a second click
   sends nothing, and a live region gives the result. Each test fails before #376: the focus went to
   the body of the page. */
test("Find networks and Read keep the focus during their request; the result is announced (#376)", async () => {
    await open(undefined, (p) => p.clock.install());
    await tab("config");
    const seen = await wifiRoute({ status: 200, body: { state: "done", simulated: true, networks: NETS } });
    await page.focus("#w-find");
    await page.keyboard.press("Enter");
    await waitText("#w-find", /^Finding networks…$/);
    assert.deepEqual([await focusId(), await page.getAttribute("#w-find", "aria-disabled")], ["w-find", "true"]);
    assert.equal(await page.textContent("#w-said"), "The gateway looks for Wi-Fi networks.");
    await page.keyboard.press("Enter");
    await page.clock.runFor(3000);
    await page.locator("#w-nets button.net").first().waitFor();
    assert.deepEqual(seen, ["?new=1", "", ""], "the second Enter starts no second search");
    assert.deepEqual([await focusId(), await page.textContent("#w-said"), await page.getAttribute("#w-said", "role")], ["w-find", "3 networks near the gateway.", "status"]);
    // Modbus test read
    const hold = deferred();
    let n = 0;
    await page.route("**/api/modbus/read", async (r) => { n++; await hold.p; await r.fallback(); });
    await page.focus("#mb-read");
    await page.keyboard.press("Enter");
    await until(() => n === 1, "the read");
    await page.keyboard.press("Enter");
    assert.deepEqual([await focusId(), await page.getAttribute("#mb-read", "aria-disabled"), await page.getAttribute("#mb-msg", "role")], ["mb-read", "true", "status"]);
    hold.release();
    await page.locator("#mb-msg.ok").waitFor();
    assert.deepEqual([n, await focusId(), await page.getAttribute("#mb-read", "aria-disabled")], [1, "mb-read", null], "one read; the focus stays");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a DO button keeps the focus after its dialog and during its request (#376)", async () => {
    await openIo();
    const hold = deferred();
    let n = 0;
    await page.route("**/api/do", async (r) => { n++; await hold.p; await r.continue(); });
    await page.focus(doBtn(4));
    await page.keyboard.press("Enter");
    await (await dialog("Turn on DO 4?")).click();
    await until(() => n === 1, "the request of DO 4");
    assert.deepEqual([await hasFocus(doBtn(4)), await page.getAttribute(doBtn(4), "aria-disabled")], [true, "true"], "the dialog gives the focus back to the button");
    await page.keyboard.press("Enter");
    hold.release();
    await page.locator("#st-io").getByText("DO 4 is on.").waitFor();
    await settle();
    assert.equal(n, 1, "the second Enter sends nothing");
    assert.equal(await hasFocus(doBtn(4)), true);
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Save and restart keeps the focus: Esc in its confirmation gives the focus back to it, and it sends one request (#290, #376)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="mqtt.keepalive_s"]', "31");
    await page.locator("#b-save").waitFor();
    await page.focus("#b-save");
    await page.keyboard.press("Enter");
    await saveDialog();
    assert.equal(await page.getAttribute("#b-save", "aria-disabled"), "true", "#290: disabled during its confirmation");
    await page.keyboard.press("Escape");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    await page.locator("#msg").getByText(/^Not saved\./).waitFor();
    assert.deepEqual([await focusId(), await page.getAttribute("#b-save", "aria-disabled")], ["b-save", null]);
    // a second Enter during the dry run sends nothing (#290)
    const hold = deferred();
    await page.route((u) => u.pathname === "/api/config" && u.search === "?dry_run=1", async (r) => { await hold.p; await r.fallback(); });
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    hold.release();
    await saveDialog();
    assert.equal(mock.requests.filter((r) => r.method === "PUT" && r.path === "/api/config?dry_run=1").length, 2, "one dry run for each save: the second Enter sent nothing");
    await page.keyboard.press("Escape");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("OK of a load dialog keeps the focus after an error of the gateway (#376)", async () => {
    await openFiles();
    await filesRoute(() => FILES0(), (q) => (q.get("dry_run") === "1" ? { status: 200, body: { files: [newCa] } } : { status: 500, body: { error: "flash full" } }));
    await page.click("#pf-load");
    await dialog("Load a file");
    await pick("f", "a.pem");
    await waitText("#pf-ex", /^The gateway examined the file\./);
    await page.focus("#dlg-ok");
    await page.keyboard.press("Enter");
    await page.locator("#pf-ex").getByText(/flash full/).waitFor();
    assert.deepEqual([await focusId(), await page.isDisabled("#dlg-ok")], ["dlg-ok", false]);
    await page.click("#dlg-no");
});

test("Install keeps the place of the focus during an upload and after a refusal of the pre-flight check (#376)", async () => {
    await openFw(fwW0());
    const hold = deferred();
    await page.route("**/api/firmware", async (r) => {
        if (r.request().method() !== "POST") return r.fallback();
        await hold.p;
        await r.fulfill({ status: 409, json: { error: nvsRef("e2e-v9") } });
    });
    await page.click('#fw-card [data-src="file"]');
    await page.setInputFiles("#fw-file", { name: "gw.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(4096, 0xe9) });
    await page.focus("#fw-go");
    await page.keyboard.press("Enter");
    await (await dialog("Install gw.bin?")).click();
    await page.locator("#fw-lock:not(.hidden)").waitFor();
    assert.equal(await focusId(), "fw-lock", "the focus is on the lock text while the area is inert");
    hold.release();
    await page.locator("#fw-ref:not(.hidden)").waitFor();
    assert.equal(await focusId(), "fw-go", "the focus is back on Install");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Identify and Format the card keep the focus while their action runs (#376)", async () => {
    await open();
    await page.focus("#ident");
    await page.keyboard.press("Enter");
    await page.locator("#id-msg").getByText(/The LED blinks/).waitFor();
    assert.deepEqual([await focusId(), await page.isDisabled("#ident")], ["ident", true], "disabled with aria-disabled: the focus stays");
    await page.keyboard.press("Enter");
    await settle();
    assert.equal(mock.requests.filter((x) => x.path === "/api/identify").length, 1, "a second Enter sends nothing");
    // Format the card: the dialog gives the focus back, and the poll of the format keeps it
    const st = fixture("GET /api/status");
    st.card = { state: "mounted", name: "SD16", size_mb: 15193, fat: "FAT32", cluster: 32768, free_mb: 15000 };
    mock.answer("GET /api/status", st);
    await page.locator("#sd-fmt").waitFor();
    await page.focus("#sd-fmt");
    await page.keyboard.press("Enter");
    await page.fill("#dlg-i", "FORMAT");
    await page.click("#dlg-ok");
    await page.locator("#sd-msg").getByText("Format started").waitFor();
    st.card_format = { state: "running", elapsed_s: 1 };
    mock.answer("GET /api/status", st);
    await waitText("#st-sd", /formatting/);
    assert.deepEqual([await focusId(), await page.isDisabled("#sd-fmt")], ["sd-fmt", true]);
});

/* #400: Identify and Format the card are busy from the click to the answer of their request (a slow
   gateway: the route answers only on release), also when a status poll comes in this time */
test("Identify and Format the card are busy from the click to the answer; a click in this time does nothing (#400)", async () => {
    await open();
    let hold = deferred(), ids = 0;
    const held = (status, json) => async (r) => { ids++; await hold.p; await r.fulfill({ status, contentType: "application/json", body: JSON.stringify(json) }); };
    /* #432 (diagnostic): one Enter sent no request under load. ready(): the focus and the idle state
       before a key; it gives the place in the lists of requests. sent(): at a timeout, the requests
       to @p path since that place that the page sent (Playwright) and that the mock got (not
       routed), the focus and the busy state */
    const reqs = [];
    page.on("request", (q) => reqs.push(new URL(q.url()).pathname));
    const mark = () => ({ p: reqs.length, m: mock.requests.length });
    const safe = async (f) => { try { return JSON.stringify(await f()); } catch { return "?"; } };
    const ready = async (what) => {
        assert.deepEqual([await focusId(), await busyOf("#ident")], ["ident", IDLE376], `#432: focus and idle before ${what}`);
        return mark();
    };
    const sent = async (what, at, path = "/api/identify", sel = "#ident") => {
        try { await until(() => ids === 1, what); } catch (e) {
            assert.fail(`${e.message}; page ${reqs.slice(at.p).filter((x) => x === path).length}, mock ${mock.requests.slice(at.m).filter((q) => q.path === path).length}, focus ${await safe(focusId)}, busy ${await safe(() => busyOf(sel))}`);
        }
    };
    await page.route("**/api/identify", held(500, { error: "no" }));
    await page.focus("#ident");
    let at = await ready("the first Enter");
    await page.keyboard.press("Enter");
    await sent("the identify request", at);
    assert.deepEqual([await focusId(), await busyOf("#ident")], ["ident", BUSY376], "busy from the click");
    await page.keyboard.press("Enter");
    await page.click("#ident", { force: true });
    await settle();
    assert.equal(ids, 1, "a second Enter or click sends nothing");
    hold.release();
    await page.locator("#id-msg.bad").getByText("Not started (500): no").waitFor();
    assert.deepEqual(await busyOf("#ident"), IDLE376, "a refused identify ends the busy state");
    await page.unroute("**/api/identify");
    // a slow start: busy during the request, then for the time left, with no idle state between
    // (each change of aria-busy keeps its old value); a poll with the time in this time changes nothing
    await page.$eval("#ident", (e) => {
        window.idBusy = [];
        new MutationObserver((ms) => ms.forEach((m) => window.idBusy.push(m.oldValue)))
            .observe(e, { attributes: true, attributeFilter: ["aria-busy"], attributeOldValue: true });
    });
    hold = deferred(); ids = 0;
    await page.route("**/api/identify", held(202, { ok: true, identify_left_s: 2 }));
    at = await ready("the second Enter");
    await page.keyboard.press("Enter");
    await sent("the second identify request", at);
    assert.deepEqual(await busyOf("#ident"), BUSY376, "busy during the request of a start");
    const sti = fixture("GET /api/status");
    mock.answer("GET /api/status", { ...sti, identify_left_s: 7 });
    await page.waitForResponse("**/api/status");
    await settle();
    assert.deepEqual([await focusId(), await busyOf("#ident"), ids], ["ident", BUSY376, 1], "busy at a poll with the time during the request");
    hold.release();
    await page.locator("#id-msg").getByText("The LED blinks and the buzzer beeps on the gateway: 2 s left.").waitFor();
    mock.answer("GET /api/status", sti);
    assert.deepEqual(await busyOf("#ident"), BUSY376, "the answer 202 keeps the busy state for the time left");
    await page.locator("#id-msg").getByText("For 10 s, the status LED blinks and the buzzer beeps.").waitFor();
    assert.deepEqual(await busyOf("#ident"), IDLE376, "the end of the time ends the busy state");
    const seq = await page.evaluate(() => window.idBusy);
    assert.equal(seq[0], null, "the click makes the button busy");
    assert.deepEqual(seq.slice(1).filter((v) => v !== "true"), [], `no idle state between the click and the end of the time: ${JSON.stringify(seq)}`);
    await page.unroute("**/api/identify");
    // a refused answer while the last poll gives a running identification (another client): its time, not "Not started"
    hold = deferred(); ids = 0;
    await page.route("**/api/identify", held(500, { error: "no" }));
    at = await ready("the third Enter");
    await page.keyboard.press("Enter");
    await sent("the third identify request", at);
    mock.answer("GET /api/status", { ...sti, identify_left_s: 2 });
    await page.waitForResponse("**/api/status");
    mock.answer("GET /api/status", sti);
    hold.release();
    await page.locator("#id-msg").getByText(/The LED blinks and the buzzer beeps on the gateway: [12] s left\./).waitFor();
    assert.deepEqual(await busyOf("#ident"), BUSY376, "busy for the time of the running identification");
    await page.locator("#id-msg").getByText("For 10 s, the status LED blinks and the buzzer beeps.").waitFor();
    await page.unroute("**/api/identify");
    // Format the card: busy during its confirmation and its request, also at a poll of the status
    const st = fixture("GET /api/status");
    st.card = { state: "mounted", name: "SD16", size_mb: 15193, fat: "FAT32", cluster: 32768, free_mb: 15000 };
    mock.answer("GET /api/status", st);
    await page.locator("#sd-fmt").waitFor();
    await page.focus("#sd-fmt");
    await page.keyboard.press("Enter");
    await page.locator("#dlg[open]").waitFor();
    assert.deepEqual(await busyOf("#sd-fmt"), BUSY376, "busy during the confirmation");
    await page.click("#dlg-no");
    assert.deepEqual([await focusId(), await busyOf("#sd-fmt")], ["sd-fmt", IDLE376], "Cancel ends the busy state");
    await page.keyboard.press("Enter");
    await page.locator("#dlg[open]").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    // the close event of the dialog ends ask() after the open attribute goes: wait for it, at most 5 s
    await page.waitForFunction(() => !document.querySelector("#sd-fmt").hasAttribute("aria-busy"), null, { timeout: 5000 });
    assert.deepEqual([await focusId(), await busyOf("#sd-fmt")], ["sd-fmt", IDLE376], "Esc ends the busy state");
    hold = deferred(); ids = 0;
    await page.route("**/api/card/format*", held(202, { ok: true }));
    at = mark();
    await page.keyboard.press("Enter");
    await page.fill("#dlg-i", "FORMAT");
    await page.click("#dlg-ok");
    await sent("the format request", at, "/api/card/format", "#sd-fmt");
    // the answer of the next poll of the status, and its draw
    await page.waitForResponse("**/api/status");
    await settle();
    assert.deepEqual([await focusId(), await busyOf("#sd-fmt")], ["sd-fmt", BUSY376], "busy at a poll during the request");
    await page.keyboard.press("Enter");
    await page.click("#sd-fmt", { force: true });
    await settle();
    assert.deepEqual([ids, await page.locator("#dlg[open]").count()], [1, 0], "a click during the request opens no dialog");
    // the answer 202: busy until a poll gives the state of the format (here running), with no idle state
    mock.answer("GET /api/status", { ...st, card_format: { state: "running", elapsed_s: 0 } });
    await page.$eval("#sd-fmt", (e) => {
        window.fmtBusy = [];
        new MutationObserver(() => window.fmtBusy.push(e.getAttribute("aria-busy"))).observe(e, { attributes: true, attributeFilter: ["aria-busy"] });
    });
    hold.release();
    await page.locator("#sd-msg").getByText("Format started").waitFor();
    await waitText("#st-sd", /formatting/);
    await settle();
    assert.deepEqual([await busyOf("#sd-fmt"), await page.evaluate(() => window.fmtBusy.filter((v) => v !== "true"))], [BUSY376, []],
        "busy after the answer 202 until the poll gives the format, and then while it runs");
    mock.answer("GET /api/status", st);
    await page.locator("#sd-fmt:not([aria-busy])").waitFor();
    // a refused request while a format runs (another client started it): the format keeps the busy state,
    // and the end of the format ends it
    await page.unroute("**/api/card/format*");
    hold = deferred(); ids = 0;
    await page.route("**/api/card/format*", held(409, { error: "a format runs" }));
    await page.keyboard.press("Enter");
    await page.fill("#dlg-i", "FORMAT");
    await page.click("#dlg-ok");
    await until(() => ids === 1, "the second format request");
    st.card_format = { state: "running", elapsed_s: 1 };
    mock.answer("GET /api/status", st);
    await waitText("#st-sd", /formatting/);
    hold.release();
    await page.locator("#sd-msg.bad").getByText("Not formatted (409): a format runs").waitFor();
    assert.deepEqual([await focusId(), await busyOf("#sd-fmt")], ["sd-fmt", BUSY376], "a refused answer keeps the busy state of the format that runs");
    mock.answer("GET /api/status", { ...st, card_format: { state: "done", elapsed_s: 3 } });
    await page.locator("#sd-rst").waitFor();
    assert.deepEqual(await busyOf("#sd-fmt"), IDLE376, "the end of the format ends the busy state");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the card Firmware does not move a focus that it did not move, and a forced install from the box keeps the place (#376)", async () => {
    await openFw({ ...fwW0(), phase: "testing", state: "testing e2e-v2", trial: true, trial_left_s: 25, running: "e2e-v2" });
    await page.locator("#fw-lock:not(.hidden)").waitFor();
    await page.evaluate(() => document.activeElement.blur());
    setFw(fwW0());
    await page.locator("#fw-lock").waitFor({ state: "hidden" });
    assert.equal(await focusId(), "BODY", "the end of the trial does not move the focus to Install");
    // a forced upload from the box of a refusal: the focus is on the lock text, then on Install
    const hold = deferred();
    let posts = 0;
    await page.route("**/api/firmware**", async (r) => {
        if (r.request().method() !== "POST") return r.fallback();
        if (++posts === 1) return r.fulfill({ status: 409, json: { error: nvsRef("e2e-v9") } });
        await hold.p;
        return r.fulfill({ status: 500, json: { error: "flash write failed" } });
    });
    await page.click('#fw-card [data-src="file"]');
    await page.setInputFiles("#fw-file", { name: "gw.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(4096, 0xe9) });
    await page.click("#fw-go");
    await (await dialog("Install gw.bin?")).click();
    await page.locator("#fw-ref:not(.hidden)").waitFor();
    await page.focus("#fw-rgo");
    await page.keyboard.press("Enter");
    await (await dialog("Install e2e-v9 into recovery mode?")).click();
    await until(() => posts === 2, "the forced upload");
    await page.locator("#fw-lock:not(.hidden)").waitFor();
    assert.equal(await focusId(), "fw-lock");
    hold.release();
    await waitText("#fw-msg", /flash write failed/);
    assert.equal(await focusId(), "fw-go");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/** The busy state of the button @p sel: [aria-disabled, aria-busy, disabled, it looks disabled (opacity)]. */
const busyOf = (sel) => page.$eval(sel, (e) => [e.getAttribute("aria-disabled"), e.getAttribute("aria-busy"), e.disabled, getComputedStyle(e).opacity !== "1"]);
const BUSY376 = ["true", "true", false, true], IDLE376 = [null, null, false, false];

/* #376: a click with the mouse on a busy button (force: Playwright waits for an enabled button)
   does nothing, the button looks disabled, and its busy state goes after the answer. This test
   fails before #376: the buttons had no aria-busy. */
test("a mouse click on a busy button does nothing; the button looks disabled until the answer (#376)", async () => {
    await open();
    await tab("config");
    // Find networks
    const scan = deferred();
    let scans = 0;
    await page.route("**/api/wifi/scan*", async (r) => {
        scans++;
        await scan.p;
        return r.fulfill({ status: 200, json: { state: "done", networks: NETS } });
    });
    await page.click("#w-find");
    await until(() => scans === 1, "the search");
    assert.deepEqual(await busyOf("#w-find"), BUSY376);
    await page.click("#w-find", { force: true });
    scan.release();
    await page.locator("#w-nets button.net").first().waitFor();
    await settle();
    assert.equal(scans, 1, "the click during the search starts no second search");
    assert.deepEqual(await busyOf("#w-find"), IDLE376);
    // Read of Modbus test read
    const rd = deferred();
    let reads = 0;
    await page.route("**/api/modbus/read", async (r) => { reads++; await rd.p; await r.fallback(); });
    await page.click("#mb-read");
    await until(() => reads === 1, "the read");
    assert.deepEqual(await busyOf("#mb-read"), BUSY376);
    await page.click("#mb-read", { force: true });
    rd.release();
    await page.locator("#mb-msg.ok").waitFor();
    await settle();
    assert.equal(reads, 1, "the click during the read sends no second read");
    assert.deepEqual(await busyOf("#mb-read"), IDLE376);
    // Save and restart: the style of #290 (opacity .7) during the dry run
    const dry = deferred();
    let dries = 0;
    await page.route((u) => u.pathname === "/api/config" && u.search === "?dry_run=1", async (r) => { dries++; await dry.p; await r.fallback(); });
    await page.fill('[data-p="mqtt.keepalive_s"]', "31");
    await page.click("#b-save");
    await until(() => dries === 1, "the dry run");
    assert.deepEqual(await busyOf("#b-save"), BUSY376);
    await page.click("#b-save", { force: true });
    dry.release();
    await saveDialog();
    assert.equal(dries, 1, "the click during the dry run sends no second dry run");
    await page.click("#dlg-no");
    await page.locator("#msg").getByText(/^Not saved\./).waitFor();
    assert.deepEqual(await busyOf("#b-save"), IDLE376);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    // a DO button
    await tab("status");
    await page.locator(doBtn(4)).waitFor();
    const dor = deferred();
    let dos = 0;
    await page.route("**/api/do", async (r) => { dos++; await dor.p; await r.continue(); });
    await confirmDo(4, "Turn on DO 4?");
    await until(() => dos === 1, "the request of DO 4");
    assert.deepEqual(await busyOf(doBtn(4)), BUSY376);
    await page.click(doBtn(4), { force: true });
    await settle();
    assert.equal(await page.locator("#dlg[open]").count(), 0, "the click during the request opens no dialog");
    dor.release();
    await page.locator("#st-io").getByText("DO 4 is on.").waitFor();
    await settle();
    assert.equal(dos, 1, "the click during the request sends no second request");
    assert.deepEqual(await busyOf(doBtn(4)), IDLE376);
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* #376: the live region #w-said also gives an error of the search, and the button keeps the focus.
   This test fails before #376: the page had no #w-said. */
test("Find networks announces an error of the search and keeps the focus (#376)", async () => {
    await open();
    await tab("config");
    await wifiRoute({ status: 409, body: { error: "the Wi-Fi interface is off" } }, 0);
    await page.focus("#w-find");
    await page.keyboard.press("Enter");
    await waitText("#w-nets", /^No list of the networks \(409\): the Wi-Fi interface is off$/);
    assert.deepEqual([await page.textContent("#w-said"), await focusId(), await page.getAttribute("#w-find", "aria-busy")],
        ["No list of the networks (409): the Wi-Fi interface is off", "w-find", null]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* #290 #376: Save and restart keeps the focus from the click to the answer: a refused dry run without a
   field, OK of its confirmation and a refused PUT give it back enabled; after a save it stays busy
   until the page loads again. This test fails before #376: the focus went to the body of the page. */
test("Save and restart keeps the focus through the dry run, its confirmation and the PUT; a refusal enables it (#290, #376)", async () => {
    await open();
    await tab("config");
    const isPut = (u) => u.pathname === "/api/config" && u.search === "";
    let dryErr = true;
    await page.route((u) => u.pathname === "/api/config" && u.search === "?dry_run=1", (r) =>
        (dryErr ? r.fulfill({ status: 500, json: { error: "flash full" } }) : r.fallback()));
    await page.fill('[data-p="mqtt.keepalive_s"]', "31");
    await page.locator("#b-save").waitFor();
    await page.focus("#b-save");
    await page.keyboard.press("Enter");
    await page.locator("#msg").getByText("Error 500: flash full").waitFor();
    assert.deepEqual([await focusId(), await busyOf("#b-save")], ["b-save", IDLE376], "a refused dry run without a field");
    // OK of the confirmation gives the focus back to the busy button; a second Enter sends no second PUT
    dryErr = false;
    const put = deferred();
    let puts = 0, putErr = true;
    await page.route(isPut, async (r) => {
        if (r.request().method() !== "PUT") return r.fallback();
        puts++;
        await put.p;
        return putErr ? r.fulfill({ status: 500, json: { error: "flash write failed" } }) : r.fallback();
    });
    await page.keyboard.press("Enter");
    await (await saveDialog()).click();
    await until(() => puts === 1, "the PUT");
    assert.deepEqual([await focusId(), await page.getAttribute("#b-save", "aria-busy")], ["b-save", "true"], "the dialog gives the focus back to the busy button");
    await page.keyboard.press("Enter");
    put.release();
    await page.locator("#msg").getByText("Error 500: flash write failed").waitFor();
    await settle();
    assert.equal(puts, 1, "the second Enter sends no second PUT");
    assert.deepEqual([await focusId(), await busyOf("#b-save")], ["b-save", IDLE376], "a refused PUT");
    // a save: the button stays busy with the focus until the page loads again
    putErr = false;
    await page.keyboard.press("Enter");
    await (await saveDialog()).click();
    await page.locator("#msg").getByText(/^Saved\. The gateway restarts/).waitFor();
    await page.keyboard.press("Enter");
    await settle();
    assert.deepEqual([puts, await focusId(), await page.getAttribute("#b-save", "aria-busy")], [2, "b-save", "true"]);
    assert.equal(await page.locator("#dlg[open]").count(), 0, "Enter after the save opens no dialog");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* #376: a refused Identify (409 with identify_left_s: another request runs) shows the time left and
   makes the button busy; the busy state goes at the end of the time. A 409 without the time makes no
   busy state. The poll of Format the card ends its busy state. This test fails before #376. */
test("Identify refused with the time left, and the end of the format, end the busy state of their buttons (#376)", async () => {
    await open();
    const ans = [{ status: 409, json: { error: "busy", identify_left_s: 1 } }, { status: 409, json: { error: "the board has no LED" } }];
    let ids = 0;
    await page.route("**/api/identify", (r) => r.fulfill(ans[ids++]));
    await page.focus("#ident");
    await page.keyboard.press("Enter");
    await page.locator("#id-msg").getByText("The LED blinks and the buzzer beeps on the gateway: 1 s left.").waitFor();
    assert.deepEqual([await focusId(), await busyOf("#ident")], ["ident", BUSY376]);
    await page.click("#ident", { force: true });
    await page.locator("#id-msg").getByText("For 10 s, the status LED blinks and the buzzer beeps.").waitFor();
    assert.deepEqual([ids, await focusId(), await busyOf("#ident")], [1, "ident", IDLE376], "the click during the time sends nothing");
    await page.keyboard.press("Enter");
    await page.locator("#id-msg.bad").getByText("Not started (409): the board has no LED").waitFor();
    assert.deepEqual(await busyOf("#ident"), IDLE376, "a 409 without the time");
    // Format the card: busy while the format runs, enabled again at its end
    const st = fixture("GET /api/status");
    st.card = { state: "mounted", name: "SD16", size_mb: 15193, fat: "FAT32", cluster: 32768, free_mb: 15000 };
    st.card_format = { state: "running", elapsed_s: 1 };
    mock.answer("GET /api/status", st);
    await waitText("#st-sd", /formatting/);
    assert.deepEqual(await busyOf("#sd-fmt"), BUSY376);
    await page.click("#sd-fmt", { force: true });
    await settle();
    assert.equal(await page.locator("#dlg[open]").count(), 0, "a click during the format opens no dialog");
    mock.answer("GET /api/status", { ...st, card_format: { state: "done", elapsed_s: 3 } });
    await page.locator("#sd-rst").waitFor();
    assert.deepEqual(await busyOf("#sd-fmt"), IDLE376);
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* #376: OK of a dialog is busy during its action (h.go): a mouse click sends no second load. Cancel
   during the action leaves no busy state on OK of the next dialog, also after the late answer. This
   test fails before #376 only at the busy state during the action (OK was disabled): the part of the
   mouse click and of the next dialog also passes before #376, and keeps end() correct. */
test("OK of a dialog during its action: a mouse click sends nothing, and Cancel leaves no busy state for the next dialog (#376)", async () => {
    await openFiles();
    const hold = deferred();
    let files = FILES0();
    const seen = await filesRoute(() => files, async (q) => {
        if (q.get("dry_run") === "1") return { status: 200, body: { files: [newCa] } };
        await hold.p;
        files = withNew("a.pem");
        return { status: 201, body: { files: [{ ...newCa, name: "a.pem" }] } };
    });
    const loads = () => seen.filter((x) => x === "PUT /api/files?name=a.pem").length;
    await page.click("#pf-load");
    await dialog("Load a file");
    await pick("f", "a.pem");
    await waitText("#pf-ex", /^The gateway examined the file\./);
    await page.click("#dlg-ok");
    await until(() => loads() === 1, "no final load");
    assert.deepEqual([await page.getAttribute("#dlg-ok", "aria-disabled"), await page.getAttribute("#dlg-ok", "aria-busy")], ["true", "true"]);
    await page.click("#dlg-ok", { force: true });
    await settle();
    assert.equal(loads(), 1, "the click during the load sends no second load");
    await page.click("#dlg-no");
    await page.locator("#dlg[open]").waitFor({ state: "detached" });
    await page.click("#wc-new");
    await dialog("Make a new self-signed certificate?");
    assert.deepEqual(await busyOf("#dlg-ok"), IDLE376, "OK of the next dialog is not busy");
    hold.release();
    await waitText("#pf-msg", /^a\.pem loaded\./);
    await settle();
    assert.deepEqual(await busyOf("#dlg-ok"), IDLE376, "the late answer does not change OK of the next dialog");
    await page.click("#dlg-no");
});

/* #376: a download from a URL locks the install area at the next poll: the focus on Install goes to
   the lock text, and back to Install at the end of the transfer. This test fails before #376: the
   focus went to the body of the page. */
test("a download from a URL keeps the place of the focus: the lock text, then Install (#376)", async () => {
    await openFw(fwW0());
    const answer = mock.answer;   // a route handler runs outside the store of the test
    await page.route("**/api/firmware", (r) => {
        if (r.request().method() !== "POST") return r.fallback();
        answer("GET /api/firmware", { ...fwW0(), phase: "downloading", state: "downloading e2e-v9", progress: 0, bytes: 0, total: 0 });
        return r.fulfill({ status: 202, json: { ok: true } });
    });
    await page.click('#fw-card [data-src="url"]');
    await page.fill("#fw-url", "https://srv.example/fw/e2e-v9.bin");
    await page.focus("#fw-go");
    await page.keyboard.press("Enter");
    await (await dialog("Download and install the image?")).click();
    await page.locator("#fw-lock:not(.hidden)").waitFor();
    assert.equal(await focusId(), "fw-lock", "the focus is on the lock text while the area is inert");
    setFw({ ...fwW0(), phase: "failed", state: "failed: download: HTTP 404" });
    await page.locator("#fw-lock").waitFor({ state: "hidden" });
    assert.equal(await focusId(), "fw-go", "the focus is back on Install");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* The review of #376: three places of the card Firmware where the focus still went to the body. */
const fwOther0 = () => ({ ...fwW0(), other: "e2e-v2", other_state: "previous", can_boot_other: true });
const fwRestarting = () => ({ ...fwOther0(), can_boot_other: false, phase: "restarting", state: "restarting into e2e-v2" });
const cfgRef = "pre-flight check: image e2e-v2 refused: configuration schema 4 (this firmware reads 3); force installs it into recovery mode";

/* A forced download from the box that the gateway refuses at once starts no transfer: the focus on
   the button of the box goes to Install, and a later lock does not move a focus on the body. This
   test fails before the fix of the review of #376: the focus stayed on the body, and the page kept
   Install as the place to give back. */
test("a forced download from the box that is refused at once gives the focus to Install (#376)", async () => {
    await openFw(fwW0());
    const answer = mock.answer;   // a route handler runs outside the store of the test
    let posts = 0;
    await page.route("**/api/firmware", (r) => {
        if (r.request().method() !== "POST") return r.fallback();
        if (++posts === 1) {
            answer("GET /api/firmware", { ...fwW0(), phase: "failed", state: "failed: pre-flight check", detail: nvsRef("e2e-v9") });
            return r.fulfill({ status: 202, json: { ok: true } });
        }
        return r.fulfill({ status: 500, json: { error: "no memory" } });
    });
    await download("https://srv.example/fw/e2e-v9.bin");
    await (await dialog("Download and install the image?")).click();
    await page.locator("#fw-ref:not(.hidden)").waitFor();
    await page.focus("#fw-rgo");
    await page.keyboard.press("Enter");
    await (await dialog("Install e2e-v9 into recovery mode?")).click();
    await waitText("#fw-msg", /^Not started \(500\): no memory$/);
    await settle();
    assert.equal(await focusId(), "fw-go", "the focus is on Install after the refused forced download");
    // a later lock (the trial) with the focus on the body: the page did not move this focus
    await page.evaluate(() => document.activeElement.blur());
    setFw({ ...fwW0(), phase: "testing", state: "testing e2e-v2", trial: true, trial_left_s: 25 });
    await page.locator("#fw-lock:not(.hidden)").waitFor();
    await settle();
    assert.equal(await focusId(), "BODY", "a later lock does not move a focus on the body");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* Restart into the other slot: during the restart the gateway gives can_boot_other false, and the
   button keeps the focus (aria-disabled, not disabled). This test fails before the fix of the review
   of #376: the button was disabled, and the focus went to the body. */
test("Restart into the other slot keeps the focus while the gateway restarts (#376)", async () => {
    await openFw(fwOther0());
    await waitText("#fw-other", /^Restart into e2e-v2$/);
    const answer = mock.answer;
    await page.route("**/api/firmware/other**", (r) => {
        answer("GET /api/firmware", fwRestarting());
        return r.fulfill({ status: 202, json: { ok: true } });
    });
    await page.focus("#fw-other");
    await page.keyboard.press("Enter");
    await (await dialog("Restart into e2e-v2?")).click();
    await waitText("#fw-msg", /^Restarting into the other slot…$/);
    await page.locator("#fw-lock:not(.hidden)").waitFor();
    await settle();
    assert.deepEqual([await focusId(), ...await busyOf("#fw-other")], ["fw-other", "true", null, false, true],
        "the focus stays on the button, which is aria-disabled (not disabled) and looks disabled");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* A forced restart into the other slot from the box, with no source chosen (Install is disabled):
   at the end of the lock the focus goes to Restart into the other slot. This test fails before the
   fix of the review of #376: the target was the disabled Install, and the focus went to the body. */
test("a forced restart into the other slot from the box, with no source chosen, ends with the focus on its button (#376)", async () => {
    await openFw(fwOther0());
    await waitText("#fw-other", /^Restart into e2e-v2$/);
    const answer = mock.answer;
    let n = 0;
    await page.route("**/api/firmware/other**", (r) => {
        if (++n === 1) return r.fulfill({ status: 409, json: { error: cfgRef } });
        answer("GET /api/firmware", fwRestarting());
        return r.fulfill({ status: 202, json: { ok: true } });
    });
    await page.click("#fw-other");
    await (await dialog("Restart into e2e-v2?")).click();
    await page.locator("#fw-ref:not(.hidden)").waitFor();
    assert.equal(await page.isDisabled("#fw-go"), true, "no source: Install is disabled");
    await page.focus("#fw-rgo");
    await page.keyboard.press("Enter");
    await (await dialog("Restart into e2e-v2 in recovery mode?")).click();
    await page.locator("#fw-lock:not(.hidden)").waitFor();
    setFw({ ...fwOther0(), phase: "failed", state: "failed: restart" });
    await page.locator("#fw-lock").waitFor({ state: "hidden" });
    await settle();
    assert.equal(await focusId(), "fw-other", "the focus ends on Restart into the other slot, not on the body");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* the user moves the focus away from the lock text during a transfer: the end of the transfer does
   not move it back (fails before the code review of #376) */
test("the end of a transfer does not move a focus that the user moved away from the lock text (#376)", async () => {
    await openFw(fwW0());
    const hold = deferred();
    await page.route("**/api/firmware", async (r) => {
        if (r.request().method() !== "POST") return r.fallback();
        await hold.p;
        await r.fulfill({ status: 500, json: { error: "flash write failed" } });
    });
    await page.click('#fw-card [data-src="file"]');
    await page.setInputFiles("#fw-file", { name: "gw.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(4096, 0xe9) });
    await page.focus("#fw-go");
    await page.keyboard.press("Enter");
    await (await dialog("Install gw.bin?")).click();
    await page.locator("#fw-lock:not(.hidden)").waitFor();
    assert.equal(await focusId(), "fw-lock");
    await page.evaluate(() => document.activeElement.blur());
    hold.release();
    await waitText("#fw-msg", /flash write failed/);
    assert.equal(await focusId(), "BODY", "the focus stays where the user put it");
    await page.unrouteAll({ behavior: "ignoreErrors" });
});

/* Issue #445 (refs #413): the card Security of the connections of the Status tab, with the text that
   the product owner approved on 2026-12-09 (decisions (a) to (e)). */
const SEC = "#st-sec";
/** The text of each cell of the row of @p name in the card, without the spaces at the ends. */
const secRow = (name) => page.$$eval(`${SEC} tr`, (trs, n) => {
    const r = trs.find((t) => t.querySelector("th")?.textContent.startsWith(n));
    return r ? [...r.children].map((c) => c.innerText.replace(/\s+/g, " ").trim()) : null;
}, name);
/** A copy of the fixture of GET /api/status with the marks: a 256-bit curve in the key exchange
 *  and in the certificate of the broker, and a download with the CA file of MQTT. */
function secMarks() {
    const s = fixture("GET /api/status"), t = s.tls;
    Object.assign(t.mqtt, { group: "x25519", group_256: true, version: "TLS 1.2" });
    Object.assign(t.mqtt.cert, { key: "EC P-256", sig: "ECDSA with SHA-256", key_256: true });
    Object.assign(t.ota, { started: true, version: "TLS 1.3", group: "P-384", ca_from_mqtt: true,
        cert: { key: "RSA 4096", sig: "RSA with SHA-256", key_256: false, self_signed: false } });
    return s;
}

test("the card Security of the connections gives the values of each connection (#445)", async () => {
    await open();
    await page.locator(`${SEC} table`).waitFor();
    // decision (d): below the card Network and MQTT
    assert.equal(await page.$eval("#sec-card", (c) => c.previousElementSibling.querySelector("h2").textContent), "Network and MQTT");
    assert.equal(await page.$eval("#sec-card h2", (h) => h.firstChild.textContent), "Security of the connections");
    assert.deepEqual(await page.$$eval(`${SEC} tr.hd th`, (ths) => ths.map((t) => t.textContent)),
        ["Connection", "TLS version", "Key exchange", "Server certificate", "Trust anchor"]);
    assert.deepEqual(await secRow("MQTT broker"), ["MQTT broker 192.168.1.10:8883", "TLS 1.3", "P-384", "EC P-384 · ECDSA with SHA-384", "ca.pem"]);
    assert.deepEqual(await secRow("Firmware download"), ["Firmware download", "No download since the restart", "ca.pem"]);
    assert.deepEqual(await secRow("Web UI"), ["Web UI The connection of this browser", "TLS 1.3", "P-384",
        "EC P-384 · ECDSA with SHA-384 Self-signed by the gateway", "— Your browser examines this certificate."]);
    assert.equal(await page.locator(SEC).getByText("256-bit curve").count(), 0, "no mark with P-384");

    // the marks: amber text below the value, in the cell of the key exchange and of the certificate
    await nextStatus(secMarks());
    assert.deepEqual(await secRow("MQTT broker"), ["MQTT broker 192.168.1.10:8883", "TLS 1.2", "x25519 256-bit curve",
        "EC P-256 · ECDSA with SHA-256 256-bit curve", "ca.pem"]);
    assert.deepEqual(await page.$$eval(`${SEC} .warn`, (es) => es.map((e) => [e.textContent, e.tagName, e.previousSibling?.nodeType])),
        [["256-bit curve", "DIV", 3], ["256-bit curve", "DIV", 3]], "the marks are amber text (.warn) in a line below the value");
    assert.deepEqual(await secRow("Firmware download"), ["Firmware download", "TLS 1.3", "P-384", "RSA 4096 · RSA with SHA-256", "ca.pem The CA file of MQTT"]);
    // decision (b): no summary line and no word "classical" in the card
    assert.doesNotMatch(await page.textContent("#sec-card"), /classical|post-quantum/i);

    // a value that the gateway does not know; a connection that is not connected keeps its trust anchor
    const s = secMarks();
    Object.assign(s.tls.web, { version: null, group: null });
    s.tls.ota.group = null;
    Object.assign(s.tls.mqtt, { ca_file: "" });
    Object.assign(s.tls.ota, { ca_file: "", ca_from_mqtt: false });
    s.mqtt.connected = false;
    await nextStatus(s);
    assert.deepEqual(await secRow("MQTT broker"), ["MQTT broker 192.168.1.10:8883", "Not connected", "Public root CAs"]);
    assert.deepEqual((await secRow("Web UI")).slice(1, 3), ["—", "—"]);
    assert.deepEqual((await secRow("Firmware download")).slice(2), ["—", "RSA 4096 · RSA with SHA-256", "Public root CAs"]);
});

test("the card Security of the connections shows only in normal mode (#445)", async () => {
    await open();
    await page.locator(`${SEC} table`).waitFor();
    const s = fixture("GET /api/status");
    s.mode = "recovery";
    delete s.tls;
    await nextStatus(s);
    await page.locator("#sec-card").waitFor({ state: "hidden" });
    await nextStatus(fixture("GET /api/status"));
    await page.locator("#sec-card").waitFor();
});

// decision (e), and the same form for the row Web UI when the page uses HTTP
test("a connection without TLS says that it is not encrypted and links to the card that turns on TLS (#445)", async () => {
    await open();
    const s = fixture("GET /api/status");
    s.tls.mqtt.enabled = false;
    Object.assign(s.tls.web, { https: false, https_config: false });
    await nextStatus(s);
    assert.deepEqual(await secRow("MQTT broker"), ["MQTT broker 192.168.1.10:8883",
        "No TLS: the connection is not encrypted Turn on TLS in Configuration › MQTT."]);
    assert.deepEqual(await secRow("Web UI"), ["Web UI", "No TLS: the connection is not encrypted Turn on HTTPS in Configuration › Web interface."]);
    assert.equal(await page.$$eval(`${SEC} td.gap .warn`, (es) => es.length), 2);
    // web.https on, but the server has no certificate and uses HTTP: the warning without the link
    s.tls.web.https_config = true;
    await nextStatus(s);
    assert.deepEqual(await secRow("Web UI"), ["Web UI", "No TLS: the connection is not encrypted"]);
    s.tls.web.https_config = false;
    await nextStatus(s);
    for (const [link, cc] of [["Configuration › MQTT", "mqtt"], ["Configuration › Web interface", "web"]]) {
        await tab("status");
        await page.locator(SEC).getByRole("link", { name: link }).click();
        await page.locator("#tab-config").waitFor();
        assert.equal(await page.getAttribute(COLL(cc), "aria-expanded"), "true", `${link}: the card is open`);
        await page.waitForFunction((c) => { const r = document.querySelector(`.card[data-cc="${c}"]`).getBoundingClientRect(); return r.top >= -1 && r.top < innerHeight; }, cc);
    }
});

// decision (c): the link to the documentation is in the explainer of the card (help.js)
const SECQ = '#sec-card button.qi[data-x="sec"]', DOC = "https://mijail.ar/mqtt-rs485-gateway/reference/tls-key-exchange/#security-of-the-connections";
test("the explainer of the card has the link to the documentation site, and the keyboard reaches it (#445)", async () => {
    await open();
    await page.locator(`${SEC} table`).waitFor();
    await page.focus(SECQ);
    await page.locator(XPL).waitFor();
    const link = page.locator("#xpl-b a");
    assert.deepEqual(await link.evaluate((a) => [a.textContent, a.href, a.target, a.rel]), ["TLS key exchange", DOC, "_blank", "noopener"]);
    assert.match(await page.textContent("#xpl-b"), /No connection has a post-quantum key exchange, because this firmware has none\./);
    assert.deepEqual(await page.evaluate(() => [document.getElementById("xpl").getAttribute("role"), document.getElementById("xpl").getAttribute("aria-labelledby")]),
        ["dialog", "xpl-t"], "a popup with a link is a dialog, not a tooltip");
    const inLink = () => page.evaluate(() => document.activeElement.matches("#xpl-b a"));
    await page.keyboard.press("Tab");
    assert.equal(await inLink(), true, "Tab: from the (?) button to the link");
    assert.equal(await xplOpen(), true);
    await page.keyboard.press("Shift+Tab");
    assert.equal(await hasFocus(SECQ), true, "Shift+Tab: back to the (?) button");
    assert.equal(await xplOpen(), true, "the explainer stays open");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Escape");
    await page.locator(XPL).waitFor({ state: "hidden" });
    assert.equal(await hasFocus(SECQ), true, "Esc in the link: the focus goes back to the (?) button");
    // Tab after the last link closes the popup and goes to the next control of the page
    await page.click(SECQ);
    await page.keyboard.press("Tab");
    assert.equal(await inLink(), true, "Tab: from the pinned popup to the link");
    await page.keyboard.press("Tab");
    // the next control of the fixture is the (?) button of the writes refused (card Modbus devices):
    // its own explainer opens, and the explainer of the card closes
    assert.equal(await page.evaluate(() => document.activeElement.dataset.x), "wref", "Tab after the link: the next control of the page");
    assert.equal(await page.getAttribute(SECQ, "aria-expanded"), "false", "the explainer of the card is closed");
    // the pointer: the popup stays open while the pointer goes to the link
    await page.mouse.move(0, 0);
    await page.hover(SECQ);
    await page.locator(XPL).waitFor();
    await link.hover();
    await page.waitForTimeout(300);
    assert.equal(await xplOpen(), true, "the pointer on the link keeps the popup open");
});

// the change of help.js is for all the explainers: an explainer without a link stays a tooltip
test("an explainer without a link stays a tooltip, and Tab leaves it as before (#445)", async () => {
    await open();
    await tab("config");
    await page.click(HOST);
    await page.locator(XPL).waitFor();
    assert.deepEqual(await page.evaluate(() => [document.getElementById("xpl").getAttribute("role"), document.querySelectorAll("#xpl a").length]), ["tooltip", 0]);
    await page.keyboard.press("Tab");
    await page.locator(XPL).waitFor({ state: "hidden" });
    assert.equal(await hasFocus('[data-p="syslog.host"]'), true, "Tab: the next field");
});

test("at a phone width the sheet of the card shows the link; Tab goes between Close and the link (#445)", async () => {
    await open();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(`${SEC} table`).waitFor();
    await page.click(SECQ);
    await page.locator(XPL).waitFor();
    assert.equal(await page.evaluate(() => document.getElementById("xpl").classList.contains("sheet")), true);
    const link = page.locator("#xpl-b a");
    await link.scrollIntoViewIfNeeded();
    assert.equal(await link.isVisible(), true, "the sheet shows the link");
    const at = () => page.evaluate(() => (document.activeElement.matches("#xpl .x") ? "close" : document.activeElement.matches("#xpl-b a") ? "link" : "other"));
    assert.equal(await at(), "close", "the click opens the sheet with the focus on Close");
    const seen = [];
    for (const k of ["Tab", "Tab", "Shift+Tab", "Shift+Tab"]) {
        await page.keyboard.press(k);
        seen.push(await at());
    }
    assert.deepEqual(seen, ["link", "close", "link", "close"], "Tab and Shift+Tab go in a cycle between Close and the link");
    await page.keyboard.press("Escape");
    await page.locator(XPL).waitFor({ state: "hidden" });
    assert.equal(await hasFocus(SECQ), true, "Esc: the focus goes back to the (?) button");
});

test("at 390 px each connection of the card is a block, and the page does not scroll to the side (#445)", async () => {
    await open();
    await page.setViewportSize({ width: 390, height: 844 });
    const s = secMarks();
    s.tls.mqtt.host = "fd00:1234:5678:9abc::10";   // an IPv6 literal: in brackets before the port
    s.tls.mqtt.cert.sig = "OID 1.2.156.10197.1.501.123456.7891011";
    await nextStatus(s);
    assert.deepEqual(await page.$$eval(`${SEC} tr`, (trs) => trs.map((t) => getComputedStyle(t).display)), ["none", "block", "block", "block"],
        "the header row is hidden, each connection is a block");
    assert.deepEqual(await page.$$eval(`${SEC} tr:not(.hd)`, (trs) => trs.map((t) => getComputedStyle(t).borderBottomStyle)), ["solid", "solid", "none"],
        "a line between the blocks");
    assert.equal(await page.$eval(`${SEC} td[data-l="Key exchange"]`, (td) => getComputedStyle(td, "::before").content), '"Key exchange"', "each value has its label");
    assert.equal(await page.textContent(`${SEC} tr:nth-child(2) th .mk`), "[fd00:1234:5678:9abc::10]:8883");
    assert.ok(await pageWidth() <= 390, `the page is ${await pageWidth()} px wide`);
    assert.ok(await page.$eval("#sec-card", (c) => c.scrollWidth <= c.clientWidth), "the card does not scroll to the side");
});

describe("web UI", { concurrency: JOBS }, () => {
    before(async () => {
        browser = await chromium.launch(process.env.GW_CHROMIUM ? { executablePath: process.env.GW_CHROMIUM } : {});
    });
    after(async () => { await browser?.close(); });
    for (const [name, fn] of TESTS) it(name, () => runTest(fn));
});

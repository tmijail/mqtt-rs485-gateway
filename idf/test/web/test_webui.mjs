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
import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { FULL_CONFIG, cfgApiPath, fixture, startMock } from "./mock_api.mjs";

const ROOT = join(new URL(".", import.meta.url).pathname, "../../..");
let browser, mock, page, errors;

before(async () => {
    browser = await chromium.launch(process.env.GW_CHROMIUM ? { executablePath: process.env.GW_CHROMIUM } : {});
});
after(async () => { await browser?.close(); });

/** Open the page on a new mock; @p opts go to startMock(). */
async function open(opts) {
    mock = await startMock(opts);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    page = await ctx.newPage();
    errors = [];
    page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
    // Chromium also logs each answer with an error status (the 400 of a validation): not an error
    page.on("console", (m) => {
        if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`);
    });
    // the page asks for each card of the Configuration tab at its first view: the tests start
    // with all the cards open (localStorage is empty in a new context)
    await page.goto(mock.url);
    await page.locator("#tab-status").waitFor();
    await waitRequest("GET", "/api/config");
}
beforeEach(() => { mock = null; page = null; });
afterEach(async () => {
    const e = errors, unknown = mock ? [...mock.unknown] : [];
    await page?.context().close();
    await mock?.close();
    assert.deepEqual(e ?? [], [], "the page writes no error");
    // a route that the mock does not know is a gap of the mock, or a wrong path of the page
    assert.deepEqual(unknown, [], "requests to routes that the mock does not know");
});

async function waitRequest(method, path) {
    for (let i = 0; i < 100; i++) {
        if (mock.requests.some((r) => r.method === method && r.path === path)) return;
        await page.waitForTimeout(50);
    }
    assert.fail(`no request ${method} ${path}`);
}

const tab = (name) => page.click(`nav button[data-tab="${name}"]`);
/** Wait until the text of @p sel matches @p re (the bar of changes updates after 150 ms). */
async function waitText(sel, re) {
    let t = "";
    for (let i = 0; i < 60; i++) {
        t = await page.textContent(sel);
        if (re.test(t)) return t;
        await page.waitForTimeout(50);
    }
    assert.match(t, re, sel);
}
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
    if ((m = /^local_io\.run_hours\.\d+$/.exec(path)) && (m = /^D([IO])\/(\d)$/.exec(v))) {
        return [`#lio-d${m[1].toLowerCase()} tr[data-i="${m[2] - 1}"] [data-lio="rh"]`, true];
    }
    if (/^local_io\.buzzer\.alarms\.\d+$/.test(path)) return [`[data-lio-al="${v}"]`, true];
    if ((m = /^local_io\.rules\.(\d+)\.(di|do)$/.exec(path))) {
        const r = exported().local_io.rules[m[1]];
        return [`#lio-do tr[data-i="${r.do - 1}"] [data-lio="rule"][data-perr="local_io.rules.${m[1]}"]`, String(r.di)];
    }
    if ((m = /^local_io\.fast_counters\.(\d+)\.di$/.exec(path))) {
        return [`#lio-di tr[data-i="${v - 1}"] [data-lio="cnt"][data-perr="local_io.fast_counters.${m[1]}"]`, "fast"];
    }
    return [`[data-p="${path}"],[data-perr="${path}"]`, v];
}
/** The value that the control @p sel shows: checked for a checkbox, the value of an input or a
 *  select, and the levels with ":" for the group of sparkplug.device_prefix (renderPrefix). */
const shown = (sel) => page.$eval(sel, (e) => e.type === "checkbox" ? e.checked
    : "value" in e ? e.value : [...e.querySelectorAll("[data-lvl]")].map((x) => x.value).join(":"));
/** The leaves of a JSON document: [path, value], with "." before an array index. */
function leaves(v, path = "", out = []) {
    if (v !== null && typeof v === "object" && Object.keys(v).length) {
        for (const [k, x] of Object.entries(v)) leaves(x, path ? `${path}.${k}` : k, out);
    } else out.push([path, v]);
    return out;
}
const exported = () => JSON.parse(execFileSync(cfgApiPath(), ["export", FULL_CONFIG, "mqtt,wifi,web"], { encoding: "utf8" }));
const rawJson = async () => JSON.parse(await page.inputValue("#raw"));

test("the full configuration of the tests has each key of the parser (#221)", () => {
    const out = execFileSync(cfgApiPath(), ["probe", FULL_CONFIG,
        join(ROOT, "idf/components/gw_core/src/gw_config.c")], { encoding: "utf8" });
    const r = JSON.parse(out);
    assert.deepEqual(r.missing, [], "keys that the parser accepts and fixtures/config-full.json does not have");
    assert.deepEqual(r.maps, ["devices[].params"], "the objects with free keys");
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
    assert.equal(await page.isVisible("#bar"), true);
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
    await waitText("#b-chg", /No changes/);
});

test("each key of the configuration document has a control in the Configuration tab (#221)", async () => {
    await open();
    await tab("config");
    const missing = [], wrong = [];
    for (const [path, v] of leaves(exported())) {
        const [sel, want] = keyControl(path, v);
        if (await page.locator(sel).count() === 0) { missing.push(path); continue; }
        const got = await shown(sel);
        if (typeof got === "boolean" ? got !== want : got !== String(want)) wrong.push(`${path}: ${got} (${want})`);
    }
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

test("Validate sends a dry run and shows the warnings at their fields", async () => {
    await open();
    await tab("config");
    await page.click("#b-check");
    await page.locator("#msg").getByText("The configuration is valid.").waitFor();
    const put = mock.requests.find((r) => r.method === "PUT");
    assert.equal(put.path, "/api/config?dry_run=1");
    assert.deepEqual(JSON.parse(put.body), exported(), "the body is the loaded document");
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
    await page.click("#b-save");
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    const put = mock.requests.filter((r) => r.method === "PUT").at(-1);
    assert.equal(put.path, "/api/config");
    const sent = JSON.parse(put.body);
    assert.equal(sent.mqtt.client_id, "gw01-new");
    assert.equal(sent.mqtt.password, "********", "the mask keeps the stored secret");
    assert.equal(mock.state.restarts, 1);
    assert.deepEqual(mock.state.secrets.sort(), ["mqtt", "web", "wifi"], "the secrets stay stored");
    await waitText("#b-chg", /No changes/);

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
    await page.click("#b-check");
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

    // a correct value and Validate again: the error goes away
    await page.fill('[data-p="mqtt.keepalive_s"]', "30");
    await page.click("#b-check");
    await page.locator("#msg").getByText("The configuration is valid.").waitFor();
    assert.equal(await page.locator(".ferr").count(), 0);
});

test("an error in a closed device row opens the row and shows at the tag field (#191)", async () => {
    await open();
    await tab("config");
    // close all the cards and rows, then put an error in the second tag of the first device
    await page.click("#cc-close");
    await tab("json");
    const j = await rawJson();
    j.devices[0].tags[1].address = 70000;
    await page.fill("#raw", JSON.stringify(j, null, 2));
    await tab("config");
    await page.click("#b-check");
    const f = '[data-p="devices.0.tags.1.address"]';
    await page.locator(`${f} + .ferr`).waitFor();
    assert.equal(await page.isVisible(f), true, "the card and the device row open");
    assert.match(await page.textContent("#msg"), /^1 error: Meter1 · Setpoint · /);
});

test("an error sent from the JSON tab links to its field in the form (#191)", async () => {
    await open();
    // the link needs the form: the Configuration tab made it before
    await tab("config");
    await tab("json");
    const j = await rawJson();
    j.rs485.baud = 5;
    await page.fill("#raw", JSON.stringify(j, null, 2));
    await page.click("#b-check");
    await page.locator("#msg").getByText(/^Error 400: rs485\.baud/).waitFor();
    await page.locator("#msg a").getByText("Show in the form").click();
    assert.equal(await page.isVisible("#tab-config"), true);
    await page.locator('[data-p="rs485.baud"] + .ferr').waitFor();
});

test("each (?) button opens its explainer (#190)", async () => {
    await open();
    await tab("config");
    const keys = await page.$$eval("#tab-config button.qi", (bs) => bs.map((b) => b.dataset.x));
    assert.ok(keys.length > 20, `only ${keys.length} explainers in the Configuration tab`);
    const empty = await page.evaluate((ks) => ks.filter((k) => !(typeof HELP[k] === "string" && HELP[k].trim())), keys);
    assert.deepEqual(empty, [], "(?) buttons without a text in HELP");
    const statusKeys = await page.$$eval("#tab-status button.qi", (bs) => bs.map((b) => b.dataset.x));
    assert.deepEqual(await page.evaluate((ks) => ks.filter((k) => !HELP[k]), statusKeys), []);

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
/** Wait for the confirmation dialog with the title @p title; returns its OK button. */
async function dialog(title) {
    await page.locator("#dlg[open]").waitFor();
    assert.equal(await page.textContent("#dlg-t"), title);
    return page.locator("#dlg-ok");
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
    await page.fill("#dlg-i", "erase");
    assert.equal(await ok.isDisabled(), true, "the word is case sensitive");
    await page.fill("#dlg-i", "ERASE");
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
    await page.fill('[data-p="web.password"]', "new-password-1");
    await page.locator("#pw2-f").waitFor();
    await page.fill("#i-pw2", "new-password-2");
    await page.click("#b-save");
    await page.locator("#i-pw2 + .ferr").waitFor();
    assert.deepEqual(writes(), [], "no save with two different values");

    await page.fill("#i-pw2", "new-password-1");
    await page.click("#b-save");
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    assert.equal(JSON.parse(mock.requests.at(-1).body).web.password, "new-password-1");
    assert.deepEqual(mock.state.secrets.sort(), ["mqtt", "web", "wifi"]);
});

test("a save that removes the web password or turns off the web UI asks first (#194)", async () => {
    await open();
    await tab("config");
    await page.fill('[data-p="web.password"]', "");
    await page.click("#b-save");
    await dialog("Remove the web password?");
    await page.click("#dlg-no");
    assert.deepEqual(writes(), []);
    await page.click("#b-save");
    await (await dialog("Remove the web password?")).click();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    assert.deepEqual(mock.state.secrets.sort(), ["mqtt", "wifi"], "the web password is removed");

    await page.reload();
    await page.locator("#tab-status").waitFor();
    await tab("config");
    await page.uncheck('[data-p="web.enabled"]');
    await page.click("#b-save");
    await dialog("Turn off the web interface?");
    await page.keyboard.press("Escape");
    assert.deepEqual(writes(), ["PUT /api/config"], "Esc sends nothing");
    await page.click("#b-save");
    await (await dialog("Turn off the web interface?")).click();
    await page.locator("#msg").getByText("Saved. The gateway restarts").waitFor();
    assert.equal(JSON.parse(mock.requests.at(-1).body).web.enabled, false);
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
    assert.deepEqual(j.devices[2], { name: "Dev3", unit_id: 3, poll_ms: 1000, offline_after: 3,
        tags: [{ name: "Tag1", area: "holding", address: 0, type: "uint16" }] });
    assert.deepEqual(j.devices[0].tags.map((t) => t.name), ["Voltage", "Status", "Serial", "Tag5"]);
    assert.deepEqual(j.device_types.map((t) => t.name), ["PumpType", "Type2"]);

    await tab("config");
    await page.click('[data-del-dt="1"]');
    await page.click('[data-del-dev="1"]');
    await tab("json");
    j = await rawJson();
    assert.deepEqual(j.devices.map((d) => d.name), ["Meter1", "Dev3"]);
    assert.deepEqual(j.device_types.map((t) => t.name), ["PumpType"]);
    await page.click("#b-check");
    await page.locator("#msg").getByText("The configuration is valid.").waitFor();
});

// Known gaps of #191 in index.html. Each test fails today: "todo" lets node --test report it
// without a failed run. Remove "todo" from a test when the page has the fix.
const GAP = "known gap of #191: index.html has no field for this error";

for (const [what, change, path] of [
    ["a duplicate channel in local_io.run_hours", (j) => { j.local_io.run_hours = ["DI/1", "DI/1"]; },
        "local_io.run_hours[1]"],
    ["a duplicate alarm in local_io.buzzer.alarms", (j) => { j.local_io.buzzer.alarms = ["mqtt_down", "mqtt_down"]; },
        "local_io.buzzer.alarms[1]"],
    ["a DI out of range in local_io.fast_counters", (j) => { j.local_io.fast_counters[0].di = 9; },
        "local_io.fast_counters[0].di"],
]) {
    test(`the error of ${what} shows at a field (#191)`, { todo: GAP }, async () => {
        await open();
        await tab("json");
        const j = await rawJson();
        change(j);
        await page.fill("#raw", JSON.stringify(j, null, 2));
        await tab("config");
        await page.click("#b-check");
        await page.locator("#msg").getByText(/^(1 error: |Error 400: )/).waitFor();
        const r = mock.requests.filter((x) => x.method === "PUT").at(-1);
        assert.ok(r, "the page sent the document");
        assert.match(await page.textContent("#msg"), /^1 error: /, `the error at ${path} shows only in the bar`);
        assert.equal(await page.locator("#tab-config .ferr").count(), 1, "no error below a field");
        assert.equal(await page.locator("#tab-config .ferr").isVisible(), true);
    });
}

test("an error sent from the JSON tab links to its field also before a view of the form (#191)",
    { todo: "known gap of #191: the link needs the form of the Configuration tab" }, async () => {
        await open();
        await tab("json");
        const j = await rawJson();
        j.rs485.baud = 5;
        await page.fill("#raw", JSON.stringify(j, null, 2));
        await page.click("#b-check");
        await page.locator("#msg").getByText(/^Error 400: rs485\.baud/).waitFor();
        assert.equal(await page.locator("#msg a").getByText("Show in the form").count(), 1,
            "no link to the field");
    });

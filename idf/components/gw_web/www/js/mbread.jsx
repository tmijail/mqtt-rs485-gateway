// Issue #332: the card Modbus test read (#182) as a Preact component. One read through the bus owner
// (POST /api/modbus/read); the read does not change the configuration.
import { signal } from "@preact/signals";
import { $, api, AREA, TYPE, WO } from "./core.js";
import { mount } from "./ui.jsx";

/* the result of the last read: {text, cls, busy} ("Reading…" and busy while the read runs) */
const res = signal({ text: "", cls: "mut" });
async function read() {
    if (res.peek().busy) return;   /* #376: the button keeps the focus during the read */
    const v = (id) => $(`#${id}`).value, q = { unit: Number(v("mb-unit")), area: v("mb-area"), address: Number(v("mb-addr")) }, c = v("mb-count").trim();
    if (c !== "") q.count = Number(c);
    if (v("mb-type")) { q.type = v("mb-type"); q.word_order = v("mb-wo"); }
    res.value = { text: "Reading…", cls: "mut", busy: true };
    const r = await api("POST", "/api/modbus/read", JSON.stringify(q)), j = r.json || {};
    res.value = r.status === 200 && j.ok
        ? { text: `Unit ${j.unit}, ${j.area} ${j.address}: ${j.values.join(" ")}` + ("value" in j ? ` = ${"value_text" in j ? j.value_text : JSON.stringify(j.value)} (${j.type}, ${j.word_order})` : ""), cls: "ok" }
        : { text: `Error ${r.status}: ${j.error || "no answer"}`, cls: "bad" };
}

/* the fields are not controlled (defaultValue): a new draw after a read keeps the typed values */
function MbRead() {
    const r = res.value;
    return <>
        <div class="grid">
            <label>Unit ID (1-247)<input id="mb-unit" defaultValue="1" /></label>
            <label>Area<select id="mb-area">{AREA.map((a) => <option selected={a === "holding"}>{a}</option>)}</select></label>
            <label>Address (0-65535)<input id="mb-addr" defaultValue="0" /></label>
            <label>Count (1-16, empty = 1 or the size of the type)<input id="mb-count" /></label>
            <label>Type<select id="mb-type"><option value="">(none: raw values only)</option>{TYPE.map((t) => <option>{t}</option>)}</select></label>
            {/* #250: no separate "(default)" option: big is selected and has the text "(default)" */}
            <label>Word order<select id="mb-wo">{WO.map((x) => <option value={x} selected={x === "big"}>{x === "big" ? "big (default)" : x}</option>)}</select></label>
        </div>
        <div class="row"><button id="mb-read" aria-disabled={r.busy ? "true" : undefined} aria-busy={r.busy ? "true" : undefined} onClick={read}>Read</button></div>
        <div id="mb-msg" class={r.cls} role="status">{r.text}</div>
    </>;
}

/* the wiring of this part: main.js calls it once */
export function init() { mount($("#f-mbr"), <MbRead />); }

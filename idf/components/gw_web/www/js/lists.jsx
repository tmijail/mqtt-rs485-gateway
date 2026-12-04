// Issue #329: the lists and groups of the configuration as Preact components: the card Time
// (ntp.servers, #312) and the allowed clients of Modbus TCP (one list of strings), the backup
// brokers of MQTT, the device prefix of Sparkplug (#172) and store & forward (#221).
// + and x of the three lists go to the list handler of actions.js (data-ladd, data-ldel and
// LISTS of network.js): readForms(), the change, renderForms(). The device prefix and store &
// forward write their key at each change.
import { Fragment } from "preact";
import { signal } from "@preact/signals";
import { $, cfg, pfx, setPfx } from "./core.js";
import { get, keyOf, notesOf, textOf, write } from "./store.js";
import { Control, mount, Notes, noteAttrs, Qi } from "./ui.jsx";
import { ccBool } from "./cards.js";
import { grp } from "./status.js";

/**
 * #201 #216 #221: a list of strings of the document: a row for each item, x removes it, + adds an
 * empty row (an empty row is an error at its field, #191; a duplicate item stays, #310). With
 * @p def (the card Time), one empty row without the key shows the default of the parser, and the
 * last row stays: its x is disabled. @p hint shows only at @p max with @p full, else always.
 */
function StrList({ k, path, label, help, cls, item, rm, add, max, ml, ph, def, hint, full }) {
    const a = keyOf(path).value, ns = notesOf(path).value, items = Array.isArray(a) ? a : undefined;
    const rows = items ?? (def === undefined ? [] : [""]);
    return <>
        <div data-perr={path} tabIndex={-1} {...noteAttrs(ns, cls)}>
            <span class="lbl"><span id={`l-${k}`}>{label}</span><Qi k={help} t={label} /></span>
            <div class="lst" role="group" aria-labelledby={`l-${k}`}>
                {rows.map((_, i) => (
                    <div class="lrow">
                        <span class="num">{i + 1}</span>
                        <Control path={`${path}.${i}`} kind="str" aria={`${item} ${i + 1}`} ml={ml}
                            ph={items || def === undefined ? ph : `${def} (default)`} />
                        <button type="button" aria-label={`Remove ${rm} ${i + 1}`} disabled={def !== undefined && rows.length < 2}
                            data-ldel={`${k}.${i}`}>x</button>
                    </div>
                ))}
            </div>
            <div class="row ladd">
                <button type="button" disabled={rows.length >= max} data-ladd={k}>{add}</button>
                {(!full || rows.length >= max) && <span class="hint">{hint}</span>}
            </div>
        </div>
        <Notes ns={ns} />
    </>;
}
const Time = () => <StrList k="ntp" path="ntp.servers" label="SNTP servers" help="ntp" cls="fld" item="SNTP server"
    rm="the server" add="+ server" max={3} ml={127} def="pool.ntp.org" hint="3 servers at most." full />;
const Clients = () => <StrList k="mbc" path="modbus_tcp.allowed_clients" label="Allowed clients" help="mbc" cls="fld lfld"
    item="Allowed client" rm="the client" add="+ client" max={8} ml={18} ph="a.b.c.d or a.b.c.d/n" hint="Up to 8. Empty = any client." />;

/* #216 #250: the backup brokers. The row of the primary broker shows Broker and Port of the card,
   and the port of the primary is the placeholder of each backup port (a backup without a port
   uses it). On a phone the placeholder says where the port comes from (prototype
   I221MqttTlsPhone); the table cell of the desktop is too narrow for that text. mqtt.tls.enabled
   is a control of the old code: bkLive() gives its state at each input */
const BKPH = matchMedia("(max-width:600px)");
const phone = signal(false), tls = signal(false);
export function bkLive() { tls.value = ccBool("mqtt.tls.enabled", false); }
function Brokers() {
    const a = keyOf("mqtt.backup_brokers").value, bk = Array.isArray(a) ? a : [];
    const port = textOf("mqtt.port") || (tls.value ? "8883" : "1883"), ph = phone.value ? `${port} (the port of the primary broker)` : port;
    return <>
        <div class="tbox"><table><colgroup><col /><col /><col /><col /></colgroup><tbody>
            <tr class="bkh"><th>Order</th><th>Host</th><th>Port</th><th /></tr>
            <tr class="bkp"><td class="mut"><span class="bko">Primary</span></td>
                <td class="mut"><span id="bk-h">{textOf("mqtt.host")}</span> <span class="hint">(Broker and Port above)</span></td>
                <td class="mut"><span id="bk-p">{port}</span></td><td /></tr>
            {bk.map((_, i) => {
                const h = `mqtt.backup_brokers.${i}.host`, q = `mqtt.backup_brokers.${i}.port`;
                return <tr>
                    <td class="bko">{`Backup ${i + 1}`}</td>
                    <td class="bkf"><label class="bkl" for={`i-${h}`}>Host</label><Control path={h} kind="str" aria={`Host of backup broker ${i + 1}`} ml={127} /></td>
                    <td class="bkf"><label class="bkl" for={`i-${q}`}>Port</label><Control path={q} kind="int" aria={`Port of backup broker ${i + 1}`} ph={ph} /></td>
                    <td class="bkx"><button type="button" data-ldel={`bk.${i}`} aria-label={`Remove backup broker ${i + 1}`}>x</button></td>
                </tr>;
            })}
        </tbody></table></div>
        <div class="row" style="margin-top:8px">
            <button type="button" data-ladd="bk" disabled={bk.length >= 3}>+ broker</button><span class="hint">Up to 3 backup brokers.</span>
        </div>
    </>;
}

/* #172: sparkplug.device_prefix as a list of levels (pfx of core.js while the form is open). An
   empty level stays in the form while the user edits it; the document gets only the levels with
   text. A field keeps its typed text until the levels draw again (+ level, x, renderForms()) */
const levels = signal({ n: 0, l: [] });
const PFX = "sparkplug.device_prefix";
function setLevels(l, focus) {
    setPfx(l);
    const v = l.filter((x) => x !== "").join(":");
    write(PFX, v === "" ? undefined : v);
    levels.value = { n: levels.value.n + 1, l: l.slice() };
    if (focus) { const i = document.querySelectorAll("[data-lvl]"); if (i.length) i[i.length - 1].focus(); }
}
function Prefix() {
    const { n, l } = levels.value;
    return <Fragment key={n}>
        {l.map((x, i) => (
            <span class="row" style="gap:2px">
                {i > 0 && <span class="mut">:</span>}
                <input data-lvl={i} value={x} maxLength={96} size={12} placeholder={`level ${i + 1}`} aria-label={`Level ${i + 1}`}
                    onInput={(ev) => {
                        const c = pfx.slice();
                        c[i] = ev.target.value.trim().replace(/:/g, "");
                        setPfx(c);
                        const v = c.filter((y) => y !== "").join(":");
                        write(PFX, v === "" ? undefined : v);
                    }} />
                <button data-del-lvl={i} title="Remove this level" onClick={() => setLevels(pfx.filter((_, j) => j !== i))}>x</button>
            </span>
        ))}
        <button data-add-lvl="1" onClick={() => setLevels([...pfx, ""], true)}>+ level</button>
    </Fragment>;
}

/* #221: sparkplug.store_forward is true, false or {enabled, sd: {enabled, max_kb}} (gw_config.c
   parse_store_forward). Decision of the product owner: the UI writes true or false when the spill
   keys have their defaults, and an object in the other cases. The form changes the key only when
   a control differs from the document of the last draw of the form, so the form alone gives no
   change. Without store & forward the two spill controls are disabled; the GPIO45 caution shows
   while the spill is on; the size in MB is below the field */
const SFP = "sparkplug.store_forward", SFKB = 131072;
function sfEff(v) {
    if (!v || typeof v !== "object" || Array.isArray(v)) return { en: v === true, sd: false, kb: String(SFKB) };
    const sd = v.sd && typeof v.sd === "object" ? v.sd : {};
    return { en: v.enabled === undefined ? true : !!v.enabled, sd: !!sd.enabled, kb: String(sd.max_kb === undefined ? SFKB : sd.max_kb) };
}
const sf = signal(sfEff(undefined));
let sfBase = null, sfDoc;
function sfSet(s) {
    sf.value = s;
    const t = s.kb.trim(), b = sfBase;
    if (s.en === b.en && s.sd === b.sd && (t === b.kb || (t === "" && b.kb === String(SFKB)))) {
        write(SFP, sfDoc === undefined ? undefined : structuredClone(sfDoc));
        return;
    }
    const kb = t === "" ? SFKB : Number(t);
    write(SFP, !s.sd && kb === SFKB ? s.en : { enabled: s.en, sd: { enabled: s.sd, max_kb: kb } });
}
function Sf() {
    const s = sf.value, ne = notesOf(`${SFP}.enabled`).value, nsd = notesOf(`${SFP}.sd.enabled`).value, nkb = notesOf(`${SFP}.sd.max_kb`).value;
    const t = s.kb.trim(), n = t === "" ? SFKB : Number(t);
    return <>
        <div class="fld"><span class="lbl"><label for="sf-en">Keep the changes without a session</label></span>
            <input type="checkbox" id="sf-en" data-perr="sparkplug.store_forward.enabled" checked={s.en} {...noteAttrs(ne)}
                onChange={(ev) => sfSet({ ...s, en: ev.target.checked, sd: ev.target.checked && s.sd })} />
            <Notes ns={ne} /></div>
        <div class="fld"><span class="lbl"><label for="sf-sd">Spill to the microSD card</label><Qi k="sfsd" t="Spill to the microSD card" /></span>
            <input type="checkbox" id="sf-sd" data-perr="sparkplug.store_forward.sd.enabled" aria-describedby="sf-sd-h" checked={s.sd} disabled={!s.en} {...noteAttrs(nsd)}
                onChange={(ev) => sfSet({ ...s, sd: ev.target.checked })} />
            <Notes ns={nsd} />
            <span id="sf-sd-h" class={!s.en ? "hint" : s.sd ? "lwarn" : "hidden"}>
                {!s.en ? "Turn on store & forward first." : s.sd && <>The board has a pull-up on D0 (GPIO45), a strapping pin. The spill does not change its level at reset: an eFuse of the module sets the voltage of the flash. <a href="https://mijail.ar/mqtt-rs485-gateway/reference/store-and-forward/#the-microsd-card-and-gpio45" target="_blank" rel="noopener">Read more</a></>}
            </span></div>
        <div class="fld"><span class="lbl"><label for="sf-kb">Space on the card (KB)</label><Qi k="sfkb" t="Space on the card (KB)" /></span>
            <input id="sf-kb" data-perr="sparkplug.store_forward.sd.max_kb" inputMode="numeric" placeholder={String(SFKB)} value={s.kb} aria-describedby="sf-kb-h" disabled={!s.en} {...noteAttrs(nkb)}
                onInput={(ev) => sfSet({ ...s, kb: ev.target.value })} />
            <Notes ns={nkb} />
            <span class="hint" id="sf-kb-h">{`${Number.isInteger(n) && n > 0 ? `= ${grp(Math.round(n / 102.4) / 10)} MB. ` : ""}64 to 4 194 304 KB.`}</span></div>
    </>;
}

/** renderForms() (form.js): draw the lists and groups again from the document. */
export function renderLists() {
    bkLive();
    phone.value = BKPH.matches;
    if (pfx === null) { const p = get(cfg, PFX); setPfx(typeof p === "string" && p !== "" ? p.split(":") : []); }
    levels.value = { n: levels.value.n + 1, l: pfx.slice() };
    sfDoc = structuredClone(get(cfg, SFP));
    sfBase = sfEff(sfDoc);
    sf.value = sfBase;
    mount($("#f-ntp"), <Time />);
    mount($("#f-mbc"), <Clients />);
    mount($("#f-bkm"), <Brokers />);
    mount($("#f-pfxm"), <Prefix />);
    mount($("#f-sfm"), <Sf />);
}

/* the wiring of this part: main.js calls it once */
export function init() {
    BKPH.addEventListener("change", () => { phone.value = BKPH.matches; });
}

// Issue #311: the Status tab: the header (#206), the DIs and DOs (#204 #217) and the poll of
// GET /api/status (one request at a time, q2 of #310). #334: the cards of this module are Preact
// components that read the signal of the last answer (stat): an answer draws only the changed
// parts, and an element that stays (a (?) button, a DO button) keeps the focus and its explainer.
import { signal } from "@preact/signals";
import { $, api } from "./core.js";
import { ask } from "./dialog.js";
import { plur } from "./cards.js";
import { rec290, upd191 } from "./save.js";
import { mount } from "./ui.jsx";
import { fwRender, fwUp, setFwCfgErr, setFwMode, setFwW } from "./firmware.js";
import { ap, idShow, sd } from "./maintenance.js";
import { lgChg } from "./log.js";

/* the last answer of GET /api/status, and the message of the last change of a DO ({text, bad}) */
const stat = signal(null), doMsg = signal(null);
/* the children @p ps without false, null and "", with the adjacent texts in one text (the text
   nodes of the HTML of before #334) */
const cat = (...ps) => ps.flat().filter((p) => p !== false && p != null && p !== "").reduce((a, p) => {
    if (typeof p === "string" && typeof a[a.length - 1] === "string") a[a.length - 1] += p; else a.push(typeof p === "number" ? String(p) : p);
    return a;
}, []);
const Yes = ({ b, t, f }) => <span class={b ? "ok" : "bad"}>{b ? t : f}</span>;
/* #196: "1 write refused", "<n> writes refused" in amber, and nothing for 0 */
const Wref = ({ d, i }) => d.write_refused > 0 && <><br /><span class="wr"><span class="warn">{`${plur(d.write_refused, "write")} refused`}</span>
    <button type="button" class="qi" data-x="wref" data-t="Writes refused" data-k={`wr-${i}`} aria-label="About Writes refused" aria-expanded="false" aria-controls="xpl">?</button></span></>;
/* #206: the name and the location of the gateway in the header and in the title of the browser
   tab; with no name, the header and the title of before */
const TITLE0 = document.title;
function hdr206(g, node) {
    const n = g.name || "", l = g.location || "";
    $("#hname").classList.toggle("hidden", !n); $("#hprod").classList.toggle("hidden", !!n); $("#hsub").classList.toggle("hidden", !n);
    if (n) $("#hsub").textContent = `Gateway RS485 \u2192 MQTT Sparkplug B${node ? ` \u00b7 ${node}` : ""}`;
    document.title = n ? (l ? `${n} \u00b7 ${l}` : n) : TITLE0;
}
function Hname() {
    const g = (stat.value && stat.value.gateway) || {}, n = g.name || "", l = g.location || "";
    return n ? cat(n, l && " ", l && <span class="mut" style="font-weight:400">{`\u00b7 ${l}`}</span>) : null;
}
const mins = (s) => `${Math.max(1, Math.ceil(s / 60))} min`;
export let st0 = null, sm0 = {};
export const grp = (v) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f");

function Dev() {
    const s = stat.value;
    if (!s) return null;
    const sm = s.safe_mode || {};
    return [["Firmware", s.firmware], ["Reset reason", s.reset_reason], ["Uptime", `${s.uptime_s} s`], ["Mode", sm.active ? `${s.mode} (safe mode)` : s.mode], ["Configuration", s.config.source],
        ["Free internal heap", `${s.heap.internal_free} B (min. ${s.heap.internal_min})`], ["Largest free internal block", `${s.heap.internal_largest} B`], ["Free PSRAM", `${s.heap.psram_free} B`],
        ["Chip temperature", s.temperature_c == null ? "not available" : `${s.temperature_c.toFixed(1)} \u00b0C`]].map(([k, v]) => <div><div class="mut">{k}</div>{String(v)}</div>);
}
function Net() {
    const s = stat.value;
    if (!s) return null;
    const tm = s.time || {};
    return <>
        <p>{cat("Network ", <Yes b={s.network.up} t="up" f="no IP" />, " · MQTT ", <Yes b={s.mqtt.connected} t="connected" f={tm.waiting ? "waiting for a valid clock" : "disconnected"} />, s.syslog && ` · syslog ${s.syslog}`)}</p>
        <table><tbody><tr><th>Interface</th><th>State</th><th>IPv4</th><th>IPv6</th></tr>
            {s.network.interfaces.map((i) => <tr><td>{`${i.name}${i.active ? " (active)" : ""}`}</td><td>{!i.configured ? "not configured" : !i.link ? "no link" : i.usable ? "up" : "no address"}</td>
                <td>{i.ipv4 || ""}</td><td>{(i.ipv6 || []).flatMap((x, k) => (k ? [<br />, x] : [x]))}</td></tr>)}
        </tbody></table>
    </>;
}
function Mb() {
    const s = stat.value;
    if (!s) return "no devices";
    if (!s.devices.length) return "no devices";
    return <table><tbody><tr><th>Device</th><th>Unit</th><th>State</th><th>Cycles / failed</th><th>OK / timeout / CRC / frame / exception</th><th>Values</th></tr>
        {s.devices.map((d, i) => (d.enabled === false
            ? <tr><td>{d.name}</td><td>{String(d.unit_id)}</td><td><span class="mut">disabled</span></td><td>—</td><td>—</td><td class="mut">not polled</td></tr>
            : <tr><td>{d.name}</td><td>{String(d.unit_id)}</td><td><Yes b={d.online} t="online" f="offline" /><Wref d={d} i={i} /></td><td>{`${d.cycles} / ${d.failed}`}</td>
                <td>{`${d.ok} / ${d.timeout} / ${d.crc} / ${d.frame} / ${d.exception}`}</td><td>{d.tags.map((t) => `${t.name}=${t.valid ? (t.value_text ?? t.value) : "—"}`).join(", ")}</td></tr>))}
    </tbody></table>;
}

/* #204 #217: the tables of the DIs and the DOs. A DO without a local rule has a button (only in
   normal mode, with the expander that answers); the first change of the page session asks first
   (#193). The run hours show in hours with one decimal. */
let doAsked = false;
const doBusy = signal(0);
const Rh = ({ v }) => (v == null ? <td class="mut">—</td> : <td class="num">{`${grp((v / 3600).toFixed(1))} h`}</td>);
const St = ({ b, u }) => (u ? <td class="bad">unknown</td> : <td class={b ? "ok" : "mut"}>{b ? "on" : "off"}</td>);
function Io() {
    const s = stat.value;
    if (!s) return null;
    const io = s.io, rh = io.run_hours || {}, pl = io.pulse_ms || [], ctl = s.mode === "normal" && io.do != null, m = doMsg.value;
    return <div class="cols">
        <div><h3>Digital inputs</h3><table><tbody><tr><th>DI</th><th>State</th><th>Counter</th><th>Run hours</th></tr>
            {[...Array(8)].map((_, i) => { const f = !!(io.fast >> i & 1), c = grp(io.counters[i]); return <tr><td class="ch">{`DI ${i + 1}`}</td><St b={io.di >> i & 1} /><td class="num">{cat(c, f && " ", f && <span class="mut">fast</span>)}</td><Rh v={(rh.di || [])[i]} /></tr>; })}
        </tbody></table></div>
        <div><h3>Digital outputs</h3><table><tbody><tr><th>DO</th><th>State</th><th>Control</th><th>Run hours</th></tr>
            {[...Array(8)].map((_, i) => {
                const on = io.do != null && (io.do >> i & 1), r = (io.rules || []).find((x) => x.do === i + 1), p = pl[i] || 0, n = i + 1, want = !!(p || !on);
                const c = r ? <span class="mut">{`Local rule: DI ${r.di}, ${r.mode}`}</span> : !ctl ? <span class="mut">—</span>
                    : <button data-do={n} data-on={want ? 1 : 0} data-pulse={p} disabled={doBusy.value === n} onClick={() => doClick(n, want, p, !!(io.do >> i & 1))}>{p ? `Pulse ${grp(p)} ms` : on ? "Turn off" : "Turn on"}</button>;
                return <tr><td class="ch">{`DO ${n}`}</td><St b={on} u={io.do == null} /><td class="ctl">{c}</td><Rh v={(rh.do || [])[i]} /></tr>;
            })}
        </tbody></table>
        {io.do == null && <p class="bad" style="margin:8px 0 0">{`The expander of the DOs does not answer (${io.expander.retrying ? "retrying, " : ""}${io.expander.attempts} attempts): the DOs are unknown.`}</p>}
        {m && <p class="mut" style="margin:8px 0 0" role="status">{m.bad ? <span class="bad">{m.text}</span> : m.text}</p>}
        </div>
    </div>;
}
/* a click on the button of DO @p n: @p on the new state, @p p the pulse (ms), @p now the state */
async function doClick(n, on, p, now) {
    const act = p ? `Pulse DO ${n}` : `Turn ${on ? "on" : "off"} DO ${n}`;
    if (!doAsked) {
        if (!await ask({ title: `${act}?`, action: act, danger: true, fact: `DO ${n} · now ${now ? "on" : "off"} · ${p ? `pulse DO, ${grp(p)} ms` : "no local rule"}`,
            html: `<p class="warnline">${on ? `Make sure that it is safe to start the machine on DO ${n}. A machine or a device on this output can start immediately.` : `Make sure that it is safe to stop the machine on DO ${n}. A machine or a device on this output can stop immediately.`}</p>` +
                `<ul>${p ? `<li>The DO is on for ${grp(p)} ms, and then off.</li>` : ""}<li>The new state goes to the Sparkplug host in the next NDATA, as for an NCMD.</li><li>An NCMD from a host, or the safe state (failsafe), can change the DO again.</li><li>This page does not ask again for the next changes. It asks again after you load the page again.</li></ul>` })) return;
        doAsked = true;
    }
    doBusy.value = n;
    const r = await api("POST", "/api/do", JSON.stringify({ do: n, on }));
    doMsg.value = r.status === 200 ? { text: p ? `DO ${n} is on for ${grp(p)} ms, then off. The host gets the two states in the next NDATA messages.` : `DO ${n} is ${on ? "on" : "off"}. The host gets the new state in the next NDATA.` }
        : { text: `DO ${n} did not change (${r.status}): ${(r.json || {}).error || "no answer"}`, bad: true };
    await poll(true);
    doBusy.value = 0;
}
const AL = { none: "silent", device_offline: "device offline", mqtt_down: "no MQTT session", config_error: "configuration rejected" };
function Io2() {
    const s = stat.value;
    if (!s) return null;
    const io = s.io, t = s.time;
    return cat("Safe state (failsafe): ", io.failsafe ? <span class="bad">applied (no Sparkplug session)</span> : "no",
        <br />, "Buzzer: ", s.buzzer.alarm === "none" ? "silent" : <span class="bad">{AL[s.buzzer.alarm]}</span>, ` (alarms: ${s.buzzer.enabled.map((a) => AL[a]).join(", ") || "none"})`,
        <br />, `Time: ${new Date(t.utc_s * 1000).toISOString()} · `, t.synced ? <Yes b t="synchronized by SNTP" f="" /> : t.source === "rtc" ? "from the RTC (not synchronized)" : t.source === "browser" ? "set from the browser (not synchronized)"
            : <span class="bad">no valid time: no MQTT session until the time is valid</span>,
        ` · RTC ${t.rtc.status}`, t.rtc.lost && " · ", t.rtc.lost && <span class="bad">the RTC lost the time: examine its battery</span>);
}

/* q2 of the decisions of #310: a poll starts only when the one before it has its answer (a slow
   gateway gets no queue of requests). The poll of an action (@again) then runs after it: the answer
   in progress can be from before the action */
let pollBusy=false,pollAgain=false;
export async function poll(again){
 if(fwUp)return;   /* #215: during an upload the gateway does not answer the other requests */
 if(pollBusy){pollAgain=pollAgain||again===true;return}
 pollBusy=true;try{await poll1()}finally{pollBusy=false}
 if(pollAgain){pollAgain=false;poll()}
}
async function poll1(){
 const r=await api("GET","/api/status");if(r.status!==200||!r.json)return;
 const s=r.json,ban=$("#banner");const rec0=rec290();st0=s;const sm=sm0=s.safe_mode||{};if(rec0!==rec290())upd191();
 $("#node").textContent=s.sparkplug?`${s.sparkplug.group_id} / ${s.sparkplug.edge_node_id}`:"";
 hdr206(s.gateway||{},$("#node").textContent);
 stat.value=s;
 const tm=s.time||{rtc:{}},bat=tm.rtc&&tm.rtc.lost?" The RTC lost the time while the power was off. Examine the RTC battery: use a rechargeable 3 V cell (for example ML1220). Do not use a CR1220.":"";
 if(s.mode!=="normal"){ban.classList.remove("hidden");ban.textContent=(s.mode==="fault"?`Hardware fault: ${s.fault}. The gateway does not start: no polling and no MQTT. Only the network, this page and the console operate.`:s.mode==="commissioning"?"Commissioning: there is no configuration. Load a configuration and save it to start the gateway.":sm.active?`Safe mode ${sm.cause==="request"?"on request":"after repeated crashes"}: no polling and no MQTT. It ends in ${mins(sm.left_s)}, or with a restart.`:`Configuration rejected (${s.config.source}): ${s.config.error}. No polling and no MQTT. Correct the configuration and save it.`)+bat}
 else{const w=tm.waiting?"Waiting for a valid clock. The gateway does not connect to the MQTT broker and sends no NBIRTH until the clock is valid. Make sure that the gateway can reach the SNTP server, or push \"Set the time from the browser\" (card \"Local I/O\").":"";ban.classList.toggle("hidden",!(w||bat));ban.textContent=(w+bat).trim()}
 if(s.identify_left_s>0&&!$("#ident").disabled)idShow(s.identify_left_s);
 $("#rr-safe").disabled=!!sm.active||s.mode==="fault";$("#rr-note").classList.toggle("hidden",!sm.active);
 $("#rr-restart").title=sm.active?"Ends safe mode. The gateway starts in normal mode.":"The gateway disconnects from MQTT, stops the polling and starts again.";
 lgChg(s.log_levels);
 const cd=s.core_dump||{};$("#st-cd").classList.toggle("hidden",!cd.present);$("#cd-txt").textContent=cd.present?`Core dump in flash: ${cd.size} B (${cd.state}). It can contain secrets: keep the file safe, and erase the dump after the download.`:"";
 sd(s);
 ap(s.ap);
 setFwMode(s.mode);setFwCfgErr((s.config||{}).error||"");
 const f=await api("GET","/api/firmware");if(f.status!==200||!f.json||fwUp)return;setFwW(f.json);fwRender();
}

/* the wiring of the elements of this part: main.js calls it once, in the order of the page */
export function init() {
    mount($("#hname"), <Hname />);
    mount($("#st-dev"), <Dev />);
    mount($("#st-net"), <Net />);
    mount($("#st-mb"), <Mb />);
    mount($("#st-io"), <Io />);
    mount($("#st-io2"), <Io2 />);
}

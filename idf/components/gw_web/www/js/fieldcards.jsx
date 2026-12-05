// Issue #328: the cards with fields only as Preact components: Gateway, Network (Ethernet), Wi-Fi
// with the list of the near networks (#208), IPv6, MQTT (without the backup brokers and the TLS
// files), Sparkplug (without the device prefix and store & forward), Firmware updates (without
// the CA file), Web interface, Modbus TCP (without the allowed clients) and RS485. Each field is
// a Field of ui.jsx; the parts that are not a field (the scan, the web warnings, the hint of
// Update from MQTT, the second field of a new web password) read the signals of store.js.
import { signal } from "@preact/signals";
import { useState } from "preact/hooks";
import { $, api, NAMING, PAR, PROTO, ROLE, WEBOFF } from "./core.js";
import { keyOf, newPw, notesOf, shownOf, textOf } from "./store.js";
import { busyAttrs, Control, Field, mount, Notes, noteAttrs, Qi } from "./ui.jsx";
import { narrow } from "./help.js";
import { OtaCa, Tls } from "./files.jsx";


const Gateway = () => <>
    <Field path="gateway.name" label="Name" kind="str" ml={63} help="gname" ph="Pump panel 2" />
    <Field path="gateway.location" label="Location" kind="str" ml={63} help="gloc" ph="Plant 2, hall B" />
    <Field path="gateway.comment" label="Comment" kind="str" ml={255} help="gcom" wide />
</>;

/* the IPv4 fields of the Ethernet and of the Wi-Fi interface (#226: ip4Blur() of ip4.js) */
const Ip4 = ({ p }) => <>
    <Field path={`${p}.dhcp`} label="DHCP" kind="bool" def />
    <Field path={`${p}.ip`} label="IP" kind="str" />
    <Field path={`${p}.netmask`} label="Netmask" kind="str" />
    <Field path={`${p}.gateway`} label="Gateway" kind="str" />
    <Field path={`${p}.dns`} label="DNS" kind="str" />
</>;
const Net = () => <>
    <Ip4 p="network" />
    <Field path="network.hostname" label="Hostname" kind="str" help="host" />
    <Field path="network.mdns" label="mDNS (.local)" kind="bool" def help="mdns" />
</>;

/* #208: the Wi-Fi networks near the gateway (GET /api/wifi/scan). The state stays when the form
   draws again: busy (a scan runs), nets and sim (the last list) or err. The list shows after the
   first scan */
const scan = signal({ busy: false, nets: null, sim: false, err: "" });
const opened = (s) => !!(s.busy || s.err || s.nets);
async function wifiScan() {
    if (scan.value.busy) return;
    scan.value = { ...scan.value, busy: true };
    let r = await api("GET", "/api/wifi/scan?new=1");
    const end = Date.now() + 20000;
    while (r.status === 202 && Date.now() < end) {
        await new Promise((f) => setTimeout(f, 1000));
        r = await api("GET", "/api/wifi/scan");
    }
    scan.value = r.status === 200 && r.json && r.json.state === "done"
        ? { busy: false, nets: r.json.networks || [], sim: !!r.json.simulated, err: "" }
        : { busy: false, nets: null, sim: false, err: `No list of the networks (${r.status}): ${(r.json || {}).error || "the search did not end"}` };
}
const WifiA = () => <>
    <Field path="network.wifi.enabled" label="Enabled" kind="bool" def={false} />
    <Field path="network.wifi.role" label="Role" kind="sel" opts={ROLE} def="backup" help="role" />
    <Field path="network.wifi.failback_s" label="Failback (s)" kind="int" help="fb" ph="30" />
</>;
/* only the button reads the state of the scan */
function FindBtn() {
    const s = scan.value;
    /* #376: during the search the button keeps the focus (aria-disabled; wifiScan() ignores a click) */
    return <button type="button" id="w-find" aria-expanded={String(opened(s))} aria-controls="w-nets" {...busyAttrs(s.busy)} onClick={wifiScan}>{s.busy ? "Finding networks…" : "Find networks"}</button>;
}
function WifiB() {
    return <>
        <div class="fld span2">
            <span class="lbl"><label for="i-network.wifi.ssid">SSID</label><Qi k="ssid" t="SSID" /></span>
            <div class="srow">
                <Control path="network.wifi.ssid" kind="str" ml={32} />
                <FindBtn />
            </div>
        </div>
        <Field path="network.wifi.password" label="Password" kind="pw" ml={64} help="wpw" />
    </>;
}
const Bars = ({ r }) => {
    const n = r >= -55 ? 4 : r >= -67 ? 3 : r >= -77 ? 2 : 1;
    return <span class="bars" aria-hidden="true">{[1, 2, 3, 4].map((i) => <i class={i <= n ? "f" : undefined} />)}</span>;
};
/* a click puts the SSID into the field as a typed value: the input event of the field also goes
   to the listeners of the page (the bar of the changes, the summary of the card) */
function pick(ssid) {
    const i = document.getElementById("i-network.wifi.ssid");
    if (!i) return;
    i.value = ssid;
    i.dispatchEvent(new Event("input", { bubbles: true }));
}
function WifiNets() {
    const s = scan.value;
    let body = null;
    if (s.busy) body = <div class="nhd"><span>The gateway looks for Wi-Fi networks. This takes approximately 3 s.</span></div>;
    else if (s.err) body = <div class="nhd"><span class="bad">{s.err}</span></div>;
    else if (s.nets) {
        const cur = textOf("network.wifi.ssid");
        body = <>
            <div class="nhd">
                <b>{s.nets.length} network{s.nets.length === 1 ? "" : "s"} near the gateway</b>
                <span>Strongest first. 2.4 GHz only.{s.sim ? " Simulated list: QEMU has no radio." : ""}</span>
                <span class="grow">{narrow() ? "Tap" : "Click"} a network to put its SSID into the field.</span>
            </div>
            <div class="ncol nth" aria-hidden="true"><span>SSID</span><span>Signal</span><span>Security</span><span /></div>
            {s.nets.map((w, i) => {
                const on = w.ssid === cur;
                return <button type="button" class={`net ncol${w.supported ? "" : " no"}${on ? " on" : ""}`} data-net={i}
                    aria-pressed={w.supported ? String(on) : undefined} aria-disabled={w.supported ? undefined : "true"}
                    onClick={() => { if (w.supported) pick(w.ssid); }}>
                    <span class="ss">{w.ssid}</span><span class="sg"><Bars r={w.rssi} />{w.rssi} dBm</span>
                    <span class="sec">{w.security}</span>
                    <span class="use">{!w.supported ? "Not supported" : on ? "In the field" : ""}</span>
                </button>;
            })}
        </>;
    }
    /* #376: one live region, always in the page, gives the state of the search and its result */
    const said = s.busy ? "The gateway looks for Wi-Fi networks." : s.err || (s.nets ? `${s.nets.length} network${s.nets.length === 1 ? "" : "s"} near the gateway.` : "");
    return <>
        <span class="vh" id="w-said" role="status">{said}</span>
        <div class={opened(s) ? "nets" : "nets hidden"} id="w-nets" role="group" aria-label="Wi-Fi networks near the gateway">{body}</div>
    </>;
}

const V6 = () => <>
    <Field path="network.ipv6.enabled" label="Enabled" kind="bool" def={false} help="v6en" />
    <Field path="network.ipv6.slaac" label="SLAAC" kind="bool" def help="slaac" />
    <Field path="network.ipv6.address" label="Static address (Ethernet)" kind="str" help="v6addr" />
    <Field path="network.ipv6.dns" label="DNS (IPv6)" kind="str" help="v6dns" />
</>;

const Mqtt = () => <>
    <Field path="mqtt.host" label="Broker" kind="str" help="broker" />
    <Field path="mqtt.port" label="Port" kind="int" />
    <Field path="mqtt.client_id" label="Client ID" kind="str" help="cid" />
    <Field path="mqtt.username" label="User" kind="str" />
    <Field path="mqtt.password" label="Password" kind="pw" />
    <Field path="mqtt.keepalive_s" label="Keepalive (s)" kind="int" help="keep" />
    <Field path="mqtt.protocol" label="Protocol" kind="sel" opts={PROTO} def="3.1.1" help="proto" />
</>;
const Failover = () => <>
    <Field path="mqtt.failover_after" label="Failover after (attempts)" kind="int" help="fo" ph="3" />
    <Field path="mqtt.primary_return_s" label="Back to the primary after (s)" kind="int" help="ret" ph="0" hint="0 = stay on the backup until it fails" />
</>;

const Spb = () => <>
    <Field path="sparkplug.group_id" label="Group ID" kind="str" ml={32} help="group" />
    <Field path="sparkplug.edge_node_id" label="Edge node ID" kind="str" ml={32} help="edge" />
    <Field path="sparkplug.primary_host_id" label="Primary host ID" kind="str" ml={32} help="phost" />
    <Field path="sparkplug.naming" label="Naming" kind="sel" opts={NAMING} def="sparkplug" help="naming" />
    <Field path="sparkplug.diagnostics_s" label="Diagnostics period (s)" kind="int" help="diag" ph="60" hint="0 = only in the NBIRTH" />
</>;

/* #223: ota.mqtt, the only control of the card (an update from the Status tab is always possible);
   its hint names the NCMD topic of this Edge Node. Only the hint reads the two keys */
const OtaHint = () => `Off by default. Turn it on only when the broker lets only your Sparkplug host publish to spBv1.0/${textOf("sparkplug.group_id")}/NCMD/${textOf("sparkplug.edge_node_id")}.`;
const Ota = () => <>
    <Field path="ota.mqtt" label="Update from MQTT" kind="bool" def={false} help="otamqtt" hid="h-otamqtt" hint={<OtaHint />} />
    <OtaCa />
</>;

/* #221: web.enabled and web.https, with their warning @p text (and @p children, a link) at the field
   while they are off (#193). #377: the warning is then the description of the checkbox
   (aria-describedby), as a hint. #409: @p say(t) puts the text of the warning in the live region of
   the card after the user clears the checkbox, and clears the region after the user sets it */
function WebBool({ p, text, children, say, ...f }) {
    /* #373: no warning for a value of a wrong type (shownOf gives null): the note of the field tells it */
    const off = shownOf(p, "bool", null, true) === false, id = `lw-${p}`;
    return <Field path={p} kind="bool" def {...f} hid={off ? id : undefined} onUser={(on) => say(on ? "" : text)}>
        {off && <span class="lwarn" id={id}>{text}{children && " "}{children}</span>}</Field>;
}
/* #194: the second field of a new web password, while the password field has a new value. It
   is empty again when it shows again. save.jsx examines the two values before a save (same194);
   its note goes to the notes of the key "i-pw2" (note191: a control without data-p) */
function Pw2() {
    const on = newPw(keyOf("web.password").value) !== null, ns = notesOf("i-pw2").value;
    return <div class={on ? "fld" : "fld hidden"} id="pw2-f">
        <span class="lbl"><label for="i-pw2">Confirm the password</label></span>
        <input key={on} id="i-pw2" type="password" autocomplete="new-password" maxLength={63} {...noteAttrs(ns)} />
        <Notes ns={ns} />
        <span class="hint">After the restart, the browser asks for the new password. The Wi-Fi password of the access point changes to the new password.</span>
    </div>;
}
/* #409: one live region of the card, empty at each draw (a load, an edit in the JSON tab): only a
   change of a checkbox by the user puts a warning in it */
function Web() {
    const [said, say] = useState("");
    return <>
    <span class="vh" id="web-said" role="status">{said}</span>
    <WebBool p="web.enabled" label="Enabled" help="webon" say={say} text="After the restart, the web UI stops. To turn it on again, push the BOOT button for 2 to 10 s (1 beep).">
        <a href={WEBOFF} target="_blank" rel="noopener">How to turn it on again</a></WebBool>
    <WebBool p="web.https" label="HTTPS" help="https" say={say} text="Plain HTTP: the password and the configuration go over the network as clear text." />
    <Field path="web.https_port" label="HTTPS port" kind="int" ph="443" />
    <Field path="web.port" label="HTTP port" kind="int" help="http" ph="80" />
    <Field path="web.username" label="User" kind="str" />
    <Field path="web.password" label="Password (8 to 63)" kind="pw" ml={63} help="webpw" />
    <Pw2 />
    </>;
}

/* #216: Modbus TCP; the allowed clients between the two parts are a list (network.jsx) */
const MbTcp = () => <>
    <Field path="modbus_tcp.enabled" label="Enabled" kind="bool" def={false} help="mben" hint="No authentication. Limit the clients below." />
    <Field path="modbus_tcp.port" label="Port" kind="int" ph="502" />
    <Field path="modbus_tcp.idle_timeout_s" label="Idle timeout (s)" kind="int" help="idle" ph="60" />
</>;
const MbLocal = () => <>
    <Field path="modbus_tcp.local_unit_id" label="Local unit ID" kind="int" help="lunit" ph="0 = off" />
    <Field path="modbus_tcp.local_writes" label="Local writes (DOs)" kind="bool" def={false} help="lwr" />
</>;

const Rs485 = () => <>
    <Field path="rs485.baud" label="Baud rate" kind="int" help="baud" />
    <Field path="rs485.parity" label="Parity" kind="sel" opts={PAR} def="none" />
    <Field path="rs485.stop_bits" label="Stop bits" kind="int" />
    <Field path="rs485.response_timeout_ms" label="Timeout (ms)" kind="int" help="tmo" />
    <Field path="rs485.retries" label="Retries" kind="int" help="retry" />
    <Field path="rs485.inter_frame_delay_ms" label="Inter-frame delay (ms)" kind="int" help="ifd" />
</>;

const CARDS = [["#f-gw", Gateway], ["#f-net", Net], ["#f-wifi", WifiA], ["#f-wifi2", WifiB], ["#f-wnets", WifiNets],
    ["#f-wifi-ip", () => <Ip4 p="network.wifi" />], ["#f-v6", V6], ["#f-mqtt", Mqtt], ["#f-tls", Tls], ["#f-bk2", Failover], ["#f-spb", Spb],
    ["#f-ota", Ota], ["#f-web", Web], ["#f-mbtcp", MbTcp], ["#f-mbloc", MbLocal], ["#f-rs485", Rs485]];
/** renderForms() (form.js): draw the cards with fields only again. */
export function renderFieldCards() { CARDS.forEach(([sel, C]) => mount($(sel), <C />)); }

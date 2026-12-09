// Issue #330: the PEM files of the gateway (#221) and the HTTPS certificate of this page (#205)
// as Preact components: the file fields (mqtt.tls.*_file, ota.ca_file), the card Certificates
// and its dialogs. The list of the files and the certificate are signals: a load or a removal
// changes each file field and the card at once.
import { useRef, useState } from "preact/hooks";
import { signal } from "@preact/signals";
import { $, api, cfg, setCfg, tab } from "./core.js";
import { input, keyOf, notesOf, set, textOf, write } from "./store.js";
import { Field, lines, mount, Notes, noteAttrs, Qi } from "./ui.jsx";
import { ask, RST } from "./dialog.jsx";
import { ccSum, plur } from "./cards.js";
import { upd191 } from "./save.jsx";

/** GET /api/files (the list in .files) and GET /api/web/certificate: null when the gateway did not
 *  send it, undefined before the first answer (the cards say "Reading…"). */
export const pf = signal(undefined), wc = signal(undefined);
/* the message below each part of the card Certificates: {t: text, c: class} or null */
const pfMsg = signal(null), wcMsg = signal(null);
export async function loadFiles() {
    const r = await api("GET", "/api/files");
    pf.value = r.status === 200 && r.json ? r.json : null;
    pfMsg.value = null;
    ccSum();
}
export async function loadCert() {
    const r = await api("GET", "/api/web/certificate");
    wc.value = r.status === 200 && r.json ? r.json : null;
    wcMsg.value = null;
    ccSum();
}
const filesOf = () => (pf.value ? pf.value.files : null);

/* #205 #221: each PUT of PEM text (the file fields, the card Certificates): {status, json} */
async function pemPut(path, text) {
    let r, j = null;
    try { r = await fetch(path, { method: "PUT", headers: { "Content-Type": "application/x-pem-file", "X-Requested-With": "gateway" }, body: text, cache: "no-store" }); } catch (x) { return { status: 0, json: { error: `no answer from the gateway (${x.message})` } }; }
    try { j = await r.json(); } catch { /* no JSON */ }
    return { status: r.status, json: j };
}

const days = (d) => Math.floor((Date.parse(`${d}T00:00:00Z`) - Date.now()) / 864e5), kib = (n) => `${(n / 1024).toFixed(1)} KB`;
const cn = (s) => { const m = /(?:^|,\s*)CN=([^,]*)/.exec(s || ""); return m ? `CN=${m[1]}` : s || ""; };

/* ---- the file fields ---- */
/* below a file: the subject and the expiry of its first certificate, or the type of the key */
/* the text before a date and its warning (one text node, as the HTML of the old code) */
function dated(t, w) { return <>{`${t}${w ? " " : ""}`}{w}</>; }
function untilWarn(d) {
    const n = days(d);
    return n < 0 ? <span class="bad">(expired)</span> : n <= 90 ? <span class="warn">{`(in ${n} days)`}</span> : null;
}
function Info({ path, kind }) {
    const fs = filesOf() || [], f = fs.find((x) => x.name === textOf(path));
    if (kind === "key") {
        const c = textOf("mqtt.tls.cert_file");
        return f && f.kind === "key" ? `Private key, ${f.key_type}${c && (f.agrees_with || []).includes(c) ? ` · agrees with ${c}` : ""}` : null;
    }
    const c = f && f.certs && f.certs[0];
    return c ? dated(`${c.subject} · until ${c.not_after}`, untilWarn(c.not_after)) : null;
}
/* the empty option of ota.ca_file: the CA of the download */
function otaNone() {
    /* #396: only a stored true is TLS on (a value of a wrong type is not, #373) */
    const t = keyOf("mqtt.tls.enabled").value === true, ca = textOf("mqtt.tls.ca_file");
    return t && ca ? `(empty: the MQTT CA file, ${ca})` : "(empty: the public root CAs)";
}
/**
 * A key that names a PEM file of the gateway: a select of the files of @p kind ("certificates"
 * or "key"), the facts of the selected file and "Load a file…". @p none: the text of the empty
 * option. A stored name that is not in the gateway stays as an option of its own.
 */
function FileField({ path, label, help, kind, none }) {
    const v = keyOf(path).value, ns = notesOf(path).value, fs = filesOf();
    const names = (fs || []).filter((f) => f.kind === kind).map((f) => f.name), o = [["", none]].concat(names.map((n) => [n, n]));
    if (v && !names.includes(v)) o.push([v, fs ? `${v} (not in the gateway)` : v]);
    return <div class="fld">
        <span class="lbl"><label for={`i-${path}`}>{label}</label><Qi k={help} t={label} /></span>
        <select id={`i-${path}`} data-p={path} data-k="sel" {...noteAttrs(ns)} onChange={(ev) => input(path, "sel", ev.target.value)}>
            {o.map(([x, t]) => <option value={String(x)} selected={x === (v || "")}>{t}</option>)}
        </select>
        <Notes ns={ns} />
        <span class="info" id={`fi-${path}`}><Info path={path} kind={kind} /></span>
        <button type="button" class="fload" data-load={path} data-kind={kind} data-lbl={label} aria-label={`Load a file for ${label}`}
            onClick={() => { const i = $("#tls-file"); i.onchange = (e) => fieldLoad(e, { p: path, kind, lbl: label }); i.click(); }}>Load a file…</button>
    </div>;
}
export const OtaCa = () => <FileField path="ota.ca_file" label="CA file of the image server" help="otaca" kind="certificates" none={otaNone()} />;
/* #221: the TLS keys of mqtt */
export const Tls = () => <>
    <Field path="mqtt.tls.enabled" label="Encrypt (TLS)" kind="bool" def={false} help="tlsen" />
    <FileField path="mqtt.tls.ca_file" label="CA file" help="ca" kind="certificates" none="(none: public root CAs)" />
    <Field path="mqtt.tls.server_name" label="Server name" kind="str" ml={127} ph="the host of each broker" help="sn" />
    <FileField path="mqtt.tls.cert_file" label="Client certificate" help="crt" kind="certificates" none="(none)" />
    <FileField path="mqtt.tls.key_file" label="Client key" help="key" kind="key" none="(none)" />
</>;

/* ---- the card Certificates ---- */
const USEDBY = { "mqtt.tls.ca_file": "MQTT · CA file", "mqtt.tls.cert_file": "MQTT · Client certificate", "mqtt.tls.key_file": "MQTT · Client key", "ota.ca_file": "Firmware updates · CA file" };
const WCSRC = { "first-boot": "Self-signed by the gateway (first boot)", new: "Self-signed by the gateway (made on request)", loaded: "Loaded: plant CA", "self-signed": "Self-signed" };
const wcShort = (c) => (c.source === "loaded" ? "from the plant CA" : "self-signed");
function wcUntil(d) {
    const n = days(d);
    return dated(d, n < 0 ? <span class="bad">(expired)</span> : n < 90 ? <span class="warn">{`(in ${n} days)`}</span> : n < 3650 ? <span class="mut">{`(in ${n} days)`}</span> : null);
}
/* the names of a certificate (its SANs, else its CN), and the address of this page in them */
function wcNames(c) {
    const n = (c.sans || "").split(",").map((x) => x.replace(/^(DNS|IP):/, "").trim().toLowerCase()).filter((x) => x);
    if (!n.length) { const m = /(?:^|,\s*)CN=([^,]*)/.exec(c.subject || ""); if (m) n.push(m[1].toLowerCase()); }
    return n;
}
const pageHost = () => location.hostname.replace(/^\[|\]$/g, "").toLowerCase();
function wcNamesPage(c) {
    const h = pageHost();
    return wcNames(c).some((n) => n === h || (n.startsWith("*.") && h.endsWith(n.slice(1)) && h.split(".").length === n.split(".").length));
}
/* the message of a part of the card: only this element draws again when it changes */
function Msg({ id, m }) { const v = m.value; return <div id={id} class={v ? v.c : "mut"} aria-live="polite">{v ? v.t : ""}</div>; }

function Cert() {
    if (wc.value === undefined) return <p class="mut">Reading…</p>;
    const w = wc.value, c = w && w.current, p = w && w.pending, h = w ? w.hostname : "", ph = pageHost();
    const same = ph === h.toLowerCase() || ph === `${h}.local`.toLowerCase();
    return <>
        {!w ? <p class="mut">The gateway did not send its certificate.</p> : <>
            {!w.https && <p class="lwarn" style="margin:0 0 10px">HTTPS is off (card Web interface). The web server does not use this certificate now.</p>}
            {c && !c.hostname_in_sans && <div class="wbox" role="status"><b>{`The SANs do not contain the hostname ${h}.`}</b>{` The browser gives a name warning at https://${h}.local/. Make a new self-signed certificate, or load a certificate with ${h}.local in the SANs.`}</div>}
            {c && w.https && location.protocol === "https:" && !wcNamesPage(c) && !(same && !c.hostname_in_sans) &&
                <div class="wbox" role="status"><b>{`The certificate does not name the address of this page, ${ph}.`}</b>{` The browser gives a name warning for this address. Open the page with a name in the SANs, or load a certificate with ${ph} in the SANs.`}</div>}
            {p && <div class="pend" role="status">
                <div><b>A new certificate waits for the restart.</b><br />{`${cn(p.subject)} · ${p.self_signed ? "self-signed" : `issuer ${cn(p.issuer)}`} · until ${p.not_after}`}<br /><span class="mut">Until the restart, this page uses the certificate below.</span></div>
                <button type="button" id="wc-rst" onClick={wcRestart}>Restart now</button><button type="button" id="wc-dis" onClick={wcDiscard}>Discard</button>
            </div>}
            {c ? <dl class="kv"><dt>Source</dt><dd>{WCSRC[c.source] || c.source}</dd><dt>Subject</dt><dd class="mono">{c.subject}</dd>{!c.self_signed && <><dt>Issuer</dt><dd class="mono">{c.issuer}</dd></>}<dt>SANs</dt><dd class="mono">{(c.sans || "none").replace(/,/g, ", ")}</dd><dt>Valid until</dt><dd>{wcUntil(c.not_after)}</dd><dt>Key</dt><dd>{c.key_type}</dd><dt>SHA-256</dt><dd class="mono">{c.sha256}</dd></dl>
                : <p class="mut">No certificate yet. The gateway makes one at the next boot with HTTPS on.</p>}
        </>}
        <div class="row"><button type="button" id="wc-load" onClick={wcLoad}>Load a certificate…</button><button type="button" id="wc-new" onClick={wcNew}>Make a new self-signed certificate</button></div>
        <Msg id="wc-msg" m={wcMsg} />
    </>;
}
/* the message after a request: @p okT with the status @p s, else the error of the gateway after @p badT */
const outcome = (r, s, okT, badT) => (r.status === s ? { t: okT, c: "ok" } : { t: `${badT} (${r.status}): ${(r.json || {}).error || ""}`, c: "bad" });
async function wcNew() {
    const w = wc.value, c = w && w.current, h = w ? w.hostname : "gateway";
    if (!await ask({ title: "Make a new self-signed certificate?", action: "Make a new certificate", danger: true,
        fact: c ? `Now: ${cn(c.subject)} · ${wcShort(c)} · until ${c.not_after}` : "",
        body: <ul><li>{`The gateway makes a new key (EC P-384) and a certificate for ${h}.local and ${h}, valid until 2099-12-31.`}</li><li>{c && c.source === "loaded" ? "It deletes the certificate of the plant and its key. To use them again, load them again." : "It replaces the current certificate and its key."}</li><li><b>The new certificate applies after a restart.</b></li><li>Then the browser gives a warning, because no CA signs the new certificate. Compare its SHA-256 fingerprint with the console of the gateway.</li></ul> })) return;
    const r = await api("POST", "/api/web/certificate/new");
    await loadCert();
    wcMsg.value = outcome(r, 201, "A new self-signed certificate waits for the restart.", "No new certificate");
}
async function wcDiscard() {
    const r = await api("DELETE", "/api/web/certificate/pending");
    await loadCert();
    wcMsg.value = outcome(r, 200, "The new certificate is discarded. The gateway keeps the current certificate.", "Not discarded");
}
async function wcRestart() {
    if (!await ask(RST)) return;
    const r = await api("POST", "/api/restart");
    wcMsg.value = outcome(r, 202, "Restarting… Open this page again after the restart. With a new self-signed certificate, the browser asks you to accept it again.", "Not restarted");
}

/* the kind of a file, the key that agrees with it, a date with its warning, the keys that use it */
function kindText(f) {
    if (f.kind === "key") return `Private key, ${f.key_type}`;
    if (f.kind !== "certificates") return null;
    const ca = (f.certs || []).length && (f.certs || []).every((c) => c.ca);
    return f.count > 1 ? `${f.count} ${ca ? "CA certificates" : "certificates"}` : ca ? "CA certificate" : "Certificate";
}
const Kind = ({ f }) => kindText(f) ?? <span class="bad">Not PEM</span>;
const agrees = (f) => { const a = f.agrees_with || []; return a.length ? `Agrees with ${a.join(", ")}` : "Agrees with no certificate file"; };
/* a date with its warning: a span, or the text of the date */
function pfDate(d) {
    const n = days(d);
    return n < 0 ? <span class="bad">{`${d} (expired)`}</span> : n < 90 ? <span class="warn">{`${d} (in ${n} days)`}</span> : d;
}
const used = (f) => (f.used_by || []).map((k) => USEDBY[k] || k);

function Files() {
    if (pf.value === undefined) return <p class="mut">Reading…</p>;
    const i = pf.value || {}, fs = filesOf(), known = i.config_known !== false;
    /* #379: the name of the file in the name of each button. A file that Remove cannot remove has
       aria-disabled (not disabled): Tab reaches the button, and pf-note gives the reason */
    const rp = (f) => <button type="button" data-pfrep={f.name} aria-label={`Replace ${f.name}`} onClick={() => pfDialog(f)}>Replace</button>;
    const rm = (f) => { const off = (f.used_by || []).length > 0 || !known;
        return <button type="button" class="danger" data-pfrm={f.name} aria-label={`Remove ${f.name}`} aria-disabled={off ? "true" : undefined} aria-describedby={off ? "pf-note" : undefined}
            onClick={off ? undefined : () => pfRemove(f.name)}>Remove</button>; };
    return <>
        {!fs ? <p class="mut">The gateway did not send the list of the files.</p> : !fs.length ? <p class="mut">There are no PEM files in the gateway.</p> : <>
            <div class="tbox pf-t"><table><colgroup><col /><col /><col /><col /><col /><col /></colgroup><tbody>
                <tr><th>File</th><th>Content</th><th>Subject</th><th>Valid until</th><th>Used by</th><th /></tr>
                {fs.map((f) => { const many = f.kind === "certificates" && (f.certs || []).length > 1;
                    /* #443, option 1b of the product owner: a file of more certificates has one cell
                       over Subject and Valid until, with one grid line for each certificate, so a
                       subject that wraps does not move a date; a file of one certificate as before */
                    return <tr class={many ? "mc" : undefined}>
                    <td class="mono">{f.name}</td><td><Kind f={f} /></td>
                    {many ? <td colSpan={2}>{f.certs.map((c) => <div class="cr"><span class="mono">{c.subject}</span><span>{pfDate(c.not_after)}</span></div>)}</td> : <>
                    <td class="mono">{f.kind === "key" ? <span class="mut">{agrees(f)}</span> : lines((f.certs || []).map((c) => c.subject))}</td>
                    <td>{f.kind === "certificates" ? lines((f.certs || []).map((c) => pfDate(c.not_after))) : <span class="mut">—</span>}</td></>}
                    <td>{used(f).length ? lines(used(f)) : <span class="mut">Not used</span>}</td>
                    <td class="act">{rp(f)}{" "}{rm(f)}</td>
                </tr>; })}
            </tbody></table></div>
            <div class="pf-l">{fs.map((f) => <div class="fi">
                <div class="hd"><span class="fn">{f.name}</span><span class="mut">{used(f).join(", ") || "Not used"}</span></div>
                <div><Kind f={f} /></div>
                {f.kind === "certificates" ? (f.certs || []).map((c) => { const x = pfDate(c.not_after);
                    return <div class="mut">{typeof x === "string" ? `${c.subject} · until ${x}` : <>{`${c.subject} · until `}{x}</>}</div>; }) : f.kind === "key" && <div class="mut">{agrees(f)}</div>}
                <div class="two">{rp(f)}{rm(f)}</div>
            </div>)}</div>
        </>}
        <p class="hint" id="pf-note" style="margin:6px 0 10px">{`You cannot remove a file that the saved configuration uses. Select another file in the card MQTT or Firmware updates, save, and then remove it. The gateway never sends a private key back to the browser.${known ? "" : " The gateway cannot read the saved configuration, so it removes no file."}`}</p>
        <div class="row"><button type="button" id="pf-load" disabled={!!(fs && ((i.max_files && i.count >= i.max_files) || (i.max_total_bytes && i.total_bytes >= i.max_total_bytes)))} onClick={() => pfDialog(null)}>Load a file…</button>
            <span class="mut">{fs ? `${plur(i.count || fs.length, "file")} · ${kib(i.total_bytes || 0)}` : ""}</span>
            {i.max_files ? <span class="hint">{`Up to ${i.max_files} files, ${Math.round(i.max_file_bytes / 1024)} KB each, ${Math.round(i.max_total_bytes / 1024)} KB in total.`}</span> : null}</div>
        <Msg id="pf-msg" m={pfMsg} />
    </>;
}

/* ---- the dialogs of the card Certificates (#193: a sheet on a phone) ---- */
/* the dialog of a load: @p Body gets ctl, the handle of the dialog (ask() of dialog.jsx), and sets
   ctl.go (does the load, gives true to close the dialog); ctl.ready(), ctl.title() and ctl.action()
   change the dialog only while it is open (#343, #346) */
function certDlg(title, action, fact, Body) {
    return ask({ title, action, locked: true, fact, body: (h) => { h.go = async () => false; return <Body ctl={h} />; } });
}
/* a file picker of a dialog: the button, the name and the size of the chosen file; @p onFile gets
   {name, size, text} (the text of a file up to 64 KB) */
function Pick({ id, label, none, file, onFile }) {
    const inp = useRef(null);
    return <div class="dfld">
        <span id={`pl-${id}`}>{label}</span>
        <div class="pick"><button type="button" data-pick={id} aria-describedby={`pl-${id}`} onClick={() => inp.current.click()}>Choose a file</button>
            <span class="mono" id={`pn-${id}`}>{file ? file.name : none || "No file"}</span><span class="mut" id={`ps-${id}`}>{file ? `· ${kib(file.size)}` : ""}</span></div>
        <input type="file" class="hidden" id={`pi-${id}`} accept=".pem,.crt,.cer,.key,application/x-pem-file" ref={inp}
            onChange={async (ev) => { const f = ev.target.files[0]; if (f) onFile({ name: f.name, size: f.size, text: f.size <= 65536 ? await f.text() : "" }); }} />
    </div>;
}
const NotPem = ({ n }) => <div class="exam bad" role="alert"><b class="bad">Not loaded: the file is not PEM.</b><p>A PEM file is text that starts with <code>-----BEGIN</code>. To convert a DER file, use for example:</p><p><code>{`openssl x509 -inform der -in ${n} -out ${n.replace(/\.[^.]*$/, "")}.pem`}</code></p></div>;
const ExamBad = ({ t, p }) => <div class="exam bad" role="alert"><b class="bad">{`Not loaded: ${t}`}</b>{p && <p>{p.charAt(0).toUpperCase() + p.slice(1)}</p>}</div>;
const Busy = ({ n }) => <div class="exam mut">{`The gateway examines the file${n > 1 ? "s" : ""}…`}</div>;
/* the size and the PEM text of the chosen files: an error, or null */
function badFile(fs, max, what) {
    for (const x of fs) {
        if (x.size > max) return <ExamBad t={`${x.name} has ${x.size} bytes.`} p={what} />;
        if (!x.text.includes("-----BEGIN")) return <NotPem n={x.name} />;
    }
    return null;
}
/* the text of one file of a load: what the gateway found in it */
function pfLine(f) {
    if (f.kind === "key") return `${kindText(f)}${f.agrees ? " · agrees with the certificate" : ""}`;
    const c = (f.certs || [])[0] || {};
    return `${kindText(f) ?? "Not PEM"} · ${cn(c.subject)} · until ${c.not_after || "?"}${f.count > 1 ? ` (and ${f.count - 1} more)` : ""}`;
}
/* the limit of one PEM file: from GET /api/files, else GW_PEM_FILE_MAX_BYTES (#443) */
const pemMax = () => (pf.value && pf.value.max_file_bytes) || 32768;
/* a certificate and its key in one PEM text */
const pemJoin = (a, b) => a.text + (a.text.endsWith("\n") ? "" : "\n") + b.text;
const nameOk = (n) => /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,31}$/.test(n) && !/\.(json|tmp)$/.test(n) && !n.startsWith("config.json");

/* Load (f null) or Replace (f: the file of the list) of the PEM files */
function pfDialog(f) {
    const fs = filesOf() || [], max = pemMax();
    const ckey = fs.find((x) => (x.used_by || []).includes("mqtt.tls.key_file")), ccert = fs.find((x) => (x.used_by || []).includes("mqtt.tls.cert_file"));
    /* a replaced certificate can come with its key: the configured key, else a key that agrees with it */
    const pkey = f && f.kind === "certificates" ? (ccert && ccert.name === f.name && ckey ? ckey.name : (fs.find((x) => x.kind === "key" && (x.agrees_with || []).includes(f.name)) || {}).name) : null;
    const isKey = f && f.kind === "key", c0 = f && (f.certs || [])[0];
    const fact = !f ? "A CA file, or a client certificate with its key. PEM only." : `${used(f).join(", ") || "Not used"} · now ${f.kind === "key" ? f.key_type : `${cn(c0 && c0.subject)} · until ${c0 ? c0.not_after : "?"}`}`;
    const title = (k) => (f ? `Replace ${f.name}${k ? ` and ${pkey}` : ""}` : "Load a file"), act = (k) => (f ? `Replace the file${k ? "s" : ""}` : "Load the file");
    function Body({ ctl }) {
        /* the chosen files and the names; each change examines them again (check) */
        const st = useRef({ ff: null, kk: null, n: "", kn: "", seq: 0, req: null }).current, [, redraw] = useState(0), [ex, setEx] = useState(null);
        const change = (patch) => { Object.assign(st, patch); redraw((x) => x + 1); check(); };
        function check() {
            const { ff, kk, n, kn } = st, my = ++st.seq;
            st.req = null; ctl.ready(false); setEx(null);
            ctl.title(title(!!(f && kk))); ctl.action(act(!!(f && kk)));
            if (!ff) return;
            const bad = badFile([ff, kk].filter((x) => x), max, `The maximum is ${max} bytes.`);
            if (bad) { setEx(bad); return; }
            const name = f ? f.name : n.trim(), kname = kk ? (f ? pkey : kn.trim()) : "";
            if (!nameOk(name) || (kk && !nameOk(kname))) { setEx(<ExamBad t="the name is not correct." p="Use 1 to 32 characters: A-Z a-z 0-9 . _ -. The name cannot start with a dot or end with .json or .tmp." />); return; }
            const q = `/api/files?name=${encodeURIComponent(name)}${kk ? `&key_name=${encodeURIComponent(kname)}` : ""}${f ? "&replace=1" : ""}`;
            const text = kk ? pemJoin(ff, kk) : ff.text;
            setEx(<Busy n={kk ? 2 : 1} />);
            pemPut(`${q}&dry_run=1`, text).then((r) => {
                const j = r.json || {};
                if (my !== st.seq) return;
                if (r.status === 200 && j.files) {
                    const fl = j.files.map((x, i) => ({ ...x, agrees: kk && i === 1 }));
                    setEx(<div class="exam" role="status"><b class="ok">{`The gateway examined the file${fl.length > 1 ? "s" : ""}.`}</b>{fl.map((x) => <p>{pfLine(x)}</p>)}{!f && !fl.some((x) => x.replaced) && <p class="mut">A new file. After the load, select it in the card MQTT or Firmware updates, and save.</p>}</div>);
                    st.req = { q, text, n: name, kn: kname }; ctl.ready(true); return;
                }
                const er = j.error || `no answer (${r.status})`;
                setEx(r.status === 409 ? <ExamBad t="a file with this name is in the gateway." p="Give another name, or select Replace in the list of the files." />
                    : /does not agree/.test(er) ? <ExamBad t="the key does not agree with the certificate." p={er.replace(/^the key does not agree with the certificate:? ?/, "")} /> : <ExamBad t={er} />);
            });
        }
        ctl.go = async () => {
            const q = st.req, my = st.seq;
            if (!q) return false;
            const r = await pemPut(q.q, q.text), j = r.json || {}, again = my !== st.seq;
            /* a new pick during the load: its examination stays, and the dialog stays open for it */
            if (r.status !== 201) { if (!again) setEx(<ExamBad t={j.error || `no answer (${r.status})`} />); return false; }
            await loadFiles();
            const inUse = (j.files || []).some((x) => (x.used_by || []).length), names = [q.n, q.kn].filter((x) => x).join(" and ");
            pfMsg.value = { t: f ? `${names} replaced.${inUse ? " MQTT uses the new file after the next restart (Save and restart, or Restart)." : ""}` : `${names} loaded. Select it in the card MQTT or Firmware updates, and save.`, c: "ok" };
            return !again;
        };
        return <>
            <Pick id="f" label={isKey ? "Private key (PEM, not encrypted)" : f ? "Certificate (PEM)" : "File (PEM)"} file={st.ff}
                onFile={(x) => change({ ff: x, n: !f && !st.n ? x.name.slice(0, 32) : st.n })} />
            {!f ? <Pick id="k" label="Private key (only with a client certificate)" file={st.kk} onFile={(x) => change({ kk: x, kn: st.kn || x.name.slice(0, 32) })} />
                : pkey && <Pick id="k" label="Private key (PEM, not encrypted)" none={`No file: keep ${pkey}`} file={st.kk} onFile={(x) => change({ kk: x })} />}
            {!f && <>
                <div class="dfld"><label for="pf-n">Name in the gateway</label><input id="pf-n" maxLength={32} autocapitalize="off" spellcheck={false} value={st.n} onInput={(ev) => change({ n: ev.target.value })} /><span class="hint">1 to 32 characters: A-Z a-z 0-9 . _ -</span></div>
                <div class={st.kk ? "dfld" : "dfld hidden"} id="pf-kf"><label for="pf-kn">Name of the key in the gateway</label><input id="pf-kn" maxLength={32} autocapitalize="off" spellcheck={false} value={st.kn} onInput={(ev) => change({ kn: ev.target.value })} /></div>
            </>}
            <div id="pf-ex">{ex}</div>
            {f && (f.used_by || []).length > 0 && <p class="mut" style="margin:10px 0 0" id="pf-names">{`The name${st.kk ? "s stay" : " stays"} ${f.name}${st.kk ? ` and ${pkey}` : ""}. The MQTT connection uses the new file${st.kk ? "s" : ""} after the next restart.`}</p>}
        </>;
    }
    return certDlg(title(false), act(false), fact, Body);
}
async function pfRemove(n) {
    const f = (filesOf() || []).find((x) => x.name === n);
    if (!f) return;
    const c = (f.certs || [])[0];
    if (!await ask({ title: `Remove ${n}?`, action: "Remove the file", danger: true,
        fact: `${kindText(f) ?? "Not PEM"}${c ? ` · ${cn(c.subject)} · ${days(c.not_after) < 0 ? "expired" : "until"} ${c.not_after}` : ""} · not used`,
        body: <p>The gateway deletes the file from its flash. You cannot get it back from the gateway.</p> })) return;
    const r = await api("DELETE", `/api/files/${encodeURIComponent(n)}`);
    await loadFiles();
    pfMsg.value = outcome(r, 200, `${n} removed.`, `${n} is not removed`);
}
/* the load of the certificate of the plant: the certificate (with its chain) and its key, examined first */
function wcLoad() {
    const w = wc.value, c = w && w.current, h = w ? w.hostname : "";
    function Body({ ctl }) {
        const st = useRef({ cc: null, kk: null, seq: 0, req: null }).current, [, redraw] = useState(0), [ex, setEx] = useState(null);
        const change = (patch) => { Object.assign(st, patch); redraw((x) => x + 1); check(); };
        function check() {
            const { cc, kk } = st, my = ++st.seq;
            st.req = null; ctl.ready(false); setEx(null);
            if (!cc || !kk) return;
            const wmax = (w && w.max_cert_bytes) || 3999;
            const bad = badFile([cc, kk], wmax, `The gateway keeps ${wmax} bytes at most for the certificate with its chain, and for the key.`);
            if (bad) { setEx(bad); return; }
            const text = pemJoin(cc, kk);
            setEx(<Busy n={2} />);
            pemPut("/api/web/certificate?dry_run=1", text).then((r) => {
                const j = r.json || {}, e = j.certificate;
                if (my !== st.seq) return;
                if (r.status === 200 && e) {
                    setEx(<div class="exam" role="status"><b class="ok">The gateway examined the files.</b><p class="mono">{e.subject}</p>
                        <p>{`Issuer ${cn(e.issuer)} · chain of ${e.chain} certificate${e.chain > 1 ? "s" : ""} · until ${e.not_after}`}</p>
                        <p class="mono">{(e.sans || "no SANs").replace(/,/g, ", ")}</p><p>The key agrees with the certificate.</p>
                        {!e.hostname_in_sans && <p class="warn">{`The SANs do not contain the hostname ${h}.`}</p>}
                        {!wcNamesPage(e) && location.protocol === "https:" && <p class="warn">{`The certificate does not name the address of this page, ${pageHost()}.`}</p>}</div>);
                    st.req = text; ctl.ready(true); return;
                }
                const er = j.error || `no answer (${r.status})`;
                setEx(/does not agree/.test(er) ? <ExamBad t="the key does not agree with the certificate." p={`${kk.name} is not the key of ${er.replace(/^the key does not agree with the certificate /, "")}. Choose the key that the plant CA sent with this certificate.`} /> : <ExamBad t={er} />);
            });
        }
        ctl.go = async () => {
            if (!st.req) return false;   /* #346: no examined certificate (a new pick started) */
            const my = st.seq, r = await pemPut("/api/web/certificate", st.req), j = r.json || {}, again = my !== st.seq;
            /* a new pick during the load: its examination stays, and the dialog stays open for it */
            if (r.status !== 201) { if (!again) setEx(<ExamBad t={j.error || `no answer (${r.status})`} />); return false; }
            await loadCert();
            wcMsg.value = { t: "The certificate of the plant waits for the restart.", c: "ok" };
            return !again;
        };
        return <>
            <Pick id="c" label="Certificate (PEM, with the chain)" file={st.cc} onFile={(x) => change({ cc: x })} />
            <Pick id="k" label="Private key (PEM, not encrypted)" file={st.kk} onFile={(x) => change({ kk: x })} />
            <div id="wc-ex">{ex}</div>
            <ul class="cl"><li><b>The new certificate applies after a restart.</b> Until then, this page uses the current certificate.</li><li>The gateway keeps the key in NVS with the secrets. It never sends the key back.</li><li>Your computer must trust the plant CA. If not, the browser gives a warning also for the new certificate.</li></ul>
        </>;
    }
    return certDlg("Load the HTTPS certificate of the plant", "Load the certificate", c ? `Now: ${wcShort(c)} · ${cn(c.subject)} · until ${c.not_after}` : "", Body);
}

/* #221: "Load a file…" of a file field: the PEM file goes to the gateway (PUT /api/files).
   Decision of the product owner (option A): after the load, that field selects the new file; the
   bar shows the change, and the TLS connection changes only after Save and restart. A file of
   the other kind (a key for a certificate field) is loaded, but the field does not select it.
   The JSON tab keeps its text: only the key of the field changes in it. A file with the same
   name is refused here (409): the card Certificates replaces it. */
async function fieldLoad(e, to) {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f || !to) return;
    const m = $(to.p.startsWith("ota.") ? "#ota-msg" : "#tls-msg"), say = (t, c) => { m.textContent = t; m.className = c; };
    const max = pemMax();
    if (f.size > max) { say(`${f.name}: ${f.size} B. The maximum is ${max} B.`, "bad"); return; }
    say(`Loading ${f.name}…`, "mut");
    const r = await pemPut(`/api/files?name=${encodeURIComponent(f.name)}`, await f.text()), j = r.json;
    if (r.status !== 201 || !j || !j.file) { say(r.status === 409 ? `${f.name} is already in the gateway. Replace it in the card Certificates, or give the file another name.` : `${f.name} is not loaded (${r.status}): ${(j || {}).error || ""}`, "bad"); return; }
    const fi = j.file, ok = fi.kind === to.kind;
    await loadFiles();
    /* #427: draw the summaries of the closed cards again after the write: loadFiles() drew them
       before it, and the debounce of the last click can come before the answer */
    if (ok && tab === "config") { write(to.p, fi.name); ccSum(); }
    else if (ok && tab === "json") {
        let c;
        try { c = JSON.parse($("#raw").value); } catch { say(`${fi.name} is in the gateway. The JSON is not valid: write "${fi.name}" into ${to.p} yourself.`, "warn"); return; }
        set(c, to.p, fi.name); setCfg(c); $("#raw").value = JSON.stringify(cfg, null, 2);
    } else if (ok) set(cfg, to.p, fi.name);   /* the Status tab: cfg holds the forms (show) */
    if (!ok) { say(`${fi.name} is in the gateway, but it is ${fi.kind === "key" ? "a private key" : "a certificate file"}. The field ${to.lbl} does not show it.`, "warn"); return; }
    say(`${fi.name} is in the gateway. The field ${to.lbl} shows it. Select Save and restart to use it.`, "ok");
    upd191();
}

/* #205 #221: the card Certificates (approved prototype of #195, rows "#221 · Load, replace and
   remove the PEM files" and "#205 · HTTPS certificate of the web UI"). Each button changes the
   gateway at once, without Save and restart:
   - the HTTPS certificate of this page: GET /api/web/certificate (also the certificate that waits
     for the restart), PUT /api/web/certificate (the certificate of the plant with its key; a dry
     run first), POST /api/web/certificate/new, DELETE /api/web/certificate/pending (Discard).
     Decisions of the product owner: a warning when the SANs do not contain the hostname, and a
     warning when the certificate does not name the address of this page (warnings only);
   - the PEM files: GET /api/files, PUT /api/files (one file, or a certificate with its key; a dry
     run first; replace=1 keeps the name), DELETE /api/files/<name> (409 when the saved
     configuration uses the file). Decision of the product owner: no Restart button in the
     replace dialog; the dialog says that MQTT uses the new file after the next restart.
   The wiring of this part: main.js calls init() once */
export function init() {
    mount($("#wc"), <Cert />);
    mount($("#pf"), <Files />);
}

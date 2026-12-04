// Issue #332, part 3: the card Devices and tags as Preact components. A device row has its header,
// the fields of the device, the field Device type (#213), the panel More device settings (#197),
// the topics of the device (#170), and the parameters of its type (#276) with a link to the type,
// or its own TagTable of tags.jsx. A device with Enabled off gets the notice and a dashed border
// (#214).
// + device, + tag, x, Remove device, the field Device type, Make a type from these tags and Go to
// the type go to the handlers of actions.js (#add-dev, data-add-tag, data-del-tag, data-del-dev,
// the change of the field Device type, data-mk-type, data-goto-dt): readForms(), the change,
// renderForms(). The summary of a device row (.tsum) is ccSum() of cards.js.
import { batch, signal } from "@preact/signals";
import { $, cfg } from "./core.js";
import { devClosed, devSave, plur } from "./cards.js";
import { keyOf, notesOf, shownOf, sig, textOf, typedOf, write } from "./store.js";
import { Field, mount, Notes, noteAttrs, Qi } from "./ui.jsx";
import { TagTable, tblUpd } from "./tags.jsx";
import { dtNames, parText, PTYPES } from "./types.js";

/* for each device row, from the document of the draw of the form: its open state (devClosed, open
   by default), its type and the names of the types (the field Device type changes only with the
   handler of actions.js, which draws the form again) */
let opens = [], drawn = [], names = [], types = [];
/** Open or close the device row @p i; @p save keeps the state in devClosed (cards.js). */
export function devApply(i, open, save) {
    const s = opens[+i];
    if (!s) return;
    s.value = open;
    if (save) { const n = textOf(`devices.${i}.name`); if (open) devClosed.delete(n); else devClosed.add(n); devSave(); }
    if (open) tblUpd();
}

/* #197: the panel More device settings of each device (a removal of a device closes them all) */
const dmore = new Map();
const dmoreOf = (i) => sig(dmore, String(i), () => false);
/** Open the panel More device settings of the device @p i (revealField() of tags.js). */
export function openDmore(i) { dmoreOf(i).value = true; }
/** A removal of a device closes the panels (the listener of tags.js). */
export function closeDmores() { batch(() => dmore.forEach((s) => { s.value = false; })); }

/* the header of a device row: the markup of ccHead() of cards.js (data-dcc) */
function DevHead({ i }) {
    const open = !!opens[i] && opens[i].value, name = textOf(`devices.${i}.name`);
    return <div class="dhd">
        <button type="button" class="coll" data-dcc={i} aria-expanded={String(open)} aria-controls={`dbody-${i}`}><span class="car" aria-hidden="true">{open ? "▾" : "▸"}</span><span class="ct">{name || `Device ${i + 1}`}</span></button>
        <span class="tsum" /><span class="ebadge hidden" />
    </div>;
}

/* #213: the field Device type. It writes nothing: the handler of actions.js asks first when the
   device has own tags, then writes the key and draws the form again. A value that the parser
   refuses shows as "(invalid value)" (q8 of #310) */
function DevType({ i }) {
    const d = drawn[i], v = d.type == null ? "" : String(d.type), bad = d.type != null && (typeof d.type !== "string" || !names.includes(v)), id = `i-devices.${i}.type`;
    return <div class="fld">
        <span class="lbl"><label for={id}>Device type</label><Qi k="type" t="Device type" /></span>
        <select id={id} data-p={`devices.${i}.type`} data-k="sel">
            {bad && <option value={v} data-inv="" selected>(invalid value)</option>}
            {[["", "(none: own tags)"], ...names.map((n) => [n, n])].map(([x, t]) => <option value={x} selected={!bad && x === v}>{t}</option>)}
        </select>
    </div>;
}

/* #197 #221: the rare keys of a device. The count gives the keys with a value (a checkbox at its
   default without the key does not count); the placeholder of Slow poll interval is 10 × the poll
   interval, at most 3 600 000 (gw_config.c) */
function DevMore({ i }) {
    const p = (k) => `devices.${i}.${k}`, open = dmoreOf(i).value, poll = textOf(p("poll_ms")).trim(), pn = poll === "" || isNaN(+poll) ? 1000 : +poll;
    const bool = (k, def) => keyOf(p(k)).value !== undefined || shownOf(p(k), "bool", null, def) !== def;
    const n = [textOf(p("slow_poll_ms")).trim() !== "", bool("block_reads", true), textOf(p("max_gap")).trim() !== "", bool("write_multiple", false)].filter(Boolean).length;
    return <>
        <div class="row" style="margin-top:8px">
            <button type="button" class="more dmore" data-dmore={i} aria-expanded={String(open)} aria-controls={`dset-${i}`} onClick={() => { dmoreOf(i).value = !open; }}>
                {`${open ? "▾" : "▸"} More device settings${n ? ` (${n})` : ""}`}
            </button>
        </div>
        <div class={open ? "dsub" : "dsub hidden"} id={`dset-${i}`}><div class="grid">
            <Field path={p("slow_poll_ms")} label="Slow poll interval (ms)" kind="int" help="slow" ph={String(Math.min(10 * pn, 3600000))} />
            <Field path={p("block_reads")} label="Block reads" kind="bool" def help="blk" cls="ck" />
            <Field path={p("max_gap")} label="Max gap" kind="int" help="gap" ph="0" />
            <Field path={p("write_multiple")} label="Write with FC15/FC16" kind="bool" def={false} help="fc16" cls="ck" />
        </div></div>
    </>;
}

/* #170: the UMH topic of a metric, with the rules of UMH Core (docs/reference/umh-names-and-topics.md):
   the device ID gives the location (':' and '.' start a level), each character outside
   [A-Za-z0-9._-] becomes '_', two or more '.' become one, no '.' at the start or the end. The
   metric name is split at its last ':', else at its last '/', else at its last '.'. */
const umhSan = (s) => s.replace(/[^A-Za-z0-9._-]/g, "_").replace(/\.{2,}/g, ".").replace(/^\.+|\.+$/g, "");
const umhLevels = (id) => umhSan(id.replace(/:/g, ".")).split(".").filter((l) => l !== "");
function umhTag(name) {
    let i = name.lastIndexOf(":");
    if (i < 0) i = name.lastIndexOf("/");
    if (i < 0) i = name.lastIndexOf(".");
    const vp = i < 0 ? "" : umhSan(name.slice(0, i).replace(/[:/]/g, ".")), tn = umhSan(name.slice(i + 1).replace(/[:/]/g, "_"));
    return (vp ? vp + "." : "") + tn;
}
/* the parts of a line: adjacent texts become one text, as the HTML text of the old code */
const join = (parts) => parts.reduce((a, x) => { if (typeof x === "string" && typeof a[a.length - 1] === "string") a[a.length - 1] += x; else a.push(x); return a; }, []);
/* the Sparkplug topic of the DDATA of the device and the UMH topic of its first tag; they follow the
   typed values of the form. A level that starts with _ is red: UMH Core reads it as the data contract */
function Topic({ i }) {
    const px0 = keyOf("sparkplug.device_prefix").value, px = typeof px0 === "string" ? px0 : "", name = textOf(`devices.${i}.name`), id = px ? `${px}:${name}` : name;
    const ty = drawn[i].type, j = ty != null && ty !== "" ? names.indexOf(String(ty)) : -1;
    const t = textOf(j >= 0 ? `device_types.${j}.tags.0.name` : `devices.${i}.tags.0.name`) || "<tag>";
    const loc = umhLevels(id).flatMap((l, k) => [k ? "." : "", l[0] === "_" ? <span class="bad" title="UMH Core reads a level that starts with _ as the data contract">{l}</span> : l]);
    return <div class="topic" data-topic={i}>{join([`Sparkplug: spBv1.0/${textOf("sparkplug.group_id")}/DDATA/${textOf("sparkplug.edge_node_id")}/${id} `,
        <span class="mut">{`(${new TextEncoder().encode(id).length} bytes)`}</span>, <br />, "UMH: umh.v1.", ...loc, `._raw.${umhTag(t)}`])}</div>;
}

/* #276: the parameters of the type of a device: one field for each, in the form of the other fields
   of the device. An empty field uses the default of the type, which shows in grey; a bool parameter
   is a list with Default (…), Yes and No. A type without parameters has no block. The fields have
   no data-p: a name can have a dot or a space, which a path cannot hold */
function DevParams({ i, ps }) {
    const P = `devices.${i}.params`, ns = notesOf(P).value;
    return <>
        <div data-perr={P} tabIndex={-1} {...noteAttrs(ns, "sect")}><span class="lbl">Parameters<Qi k="dpar" t="Parameters" /></span></div>
        <Notes ns={ns} />
        <div class="grid">{ps.map((q, k) => <DevParam i={i} k={k} q={q && typeof q === "object" ? q : {}} />)}</div>
    </>;
}
/* the field of a parameter writes devices[].params at each change. An empty field (or Default)
   removes the value of the device; a number that is not a number stays as its text, so that the
   validation shows the error at the field */
function DevParam({ i, k, q }) {
    const n = q.name == null ? "" : String(q.name), ty = PTYPES.includes(q.type) ? q.type : "string", P = `devices.${i}.params`, perr = `${P}.${k}`, id = `i-${perr}`;
    const o0 = keyOf(P).value, own = o0 && typeof o0 === "object" && !Array.isArray(o0) ? o0 : {}, has = Object.prototype.hasOwnProperty.call(own, n), v = own[n], ns = notesOf(perr).value;
    const set = (r) => {
        const o = { ...own };
        if (ty === "bool") { if (r === "") delete o[n]; else if (r !== "raw") o[n] = r === "true"; }
        else if (ty === "string") { if (r === "") delete o[n]; else o[n] = r; }
        else if (r.trim() === "") delete o[n];
        else { const x = Number(r); o[n] = Number.isFinite(x) ? x : r; }
        write(P, Object.keys(o).length ? o : undefined);
    };
    const a = { id, "data-dpar": i, "data-pn": n, "data-pt": ty, "data-perr": perr, ...noteAttrs(ns) };
    let c;
    if (ty === "bool") {
        const bad = has && typeof v !== "boolean", s = !has ? "" : bad ? "raw" : String(v);
        const opts = [["", `Default (${q.default === true ? "yes" : "no"})`], ["true", "Yes"], ["false", "No"], ...(bad ? [["raw", `${parText(v)} (not valid)`]] : [])];
        c = <select {...a} onChange={(ev) => set(ev.target.value)}>{opts.map(([x, l]) => <option value={x} selected={x === s}>{l}</option>)}</select>;
    } else {
        /* the typed text of a number stays while the user types ("1." before "1.5") */
        const tp = typedOf(perr), t = ty === "string" ? null : tp.value, shown = has ? String(v) : "";
        c = <input {...a} maxLength={ty === "string" ? 63 : undefined} placeholder={q.default == null ? (ty === "string" ? "" : "0") : String(q.default)}
            value={t !== null && (t.trim() === "" ? !has : Number(t) === v) ? t : shown}
            onInput={(ev) => batch(() => { if (ty !== "string") tp.value = ev.target.value; set(ev.target.value); })} />;
    }
    return <div class="fld"><span class="lbl"><label for={id}>{n}</label></span>{c}<Notes ns={ns} /></div>;
}

/* #213: the tags of a device with a type: the number of tags of the type and a link to the type */
function DevTinfo({ i, ty }) {
    const j = names.indexOf(String(ty)), t = types[j], n = t && Array.isArray(t.tags) ? t.tags.length : 0, P = `devices.${i}.tags`, ns = notesOf(P).value;
    return <>
        <div data-perr={P} tabIndex={-1} {...noteAttrs(ns, "tinfo")}><p>{j < 0
            ? <>{"Tags: no device type "}<b>{String(ty)}</b>{" in the card Device types. Select a type in the list."}</>
            : <>{`Tags: the ${plur(n, "tag")} of the device type `}<b>{String(ty)}</b>{". Edit them in the card Device types. "}<a href={`#dt-${j}`} data-goto-dt={j}>{`Go to the type ${ty}`}</a></>}</p></div>
        <Notes ns={ns} />
    </>;
}

function DevRow({ i }) {
    const d = drawn[i], typed = d.type != null && d.type !== "", open = !!opens[i] && opens[i].value, p = (k) => `devices.${i}.${k}`;
    const on = shownOf(p("enabled"), "bool", null, true), ps = typed ? typePars(d.type) : [];
    return <div class={on ? "card" : "card dis"} data-dev={i}>
        <DevHead i={i} />
        <div class={open ? "dbody" : "dbody hidden"} id={`dbody-${i}`}>
            <div class="grid">
                <Field path={p("enabled")} label="Enabled" kind="bool" def help="en" cls="ck" />
                <Field path={p("name")} label="Name" kind="str" ml={39} help="name" />
                <Field path={p("unit_id")} label="Unit ID" kind="int" help="unit" />
                <Field path={p("poll_ms")} label="Poll interval (ms)" kind="int" help="poll" />
                <Field path={p("offline_after")} label="Offline after (cycles)" kind="int" help="off" />
                <DevType i={i} />
            </div>
            <p class={on ? "offnote hidden" : "offnote"} id={`off-${i}`}>Disabled. The gateway does not poll this device and sends no DBIRTH. The validation still examines it.</p>
            <DevMore i={i} />
            <Topic i={i} />
            {typed ? <>{ps.length > 0 && <DevParams i={i} ps={ps} />}<DevTinfo i={i} ty={d.type} /></> : <TagTable base={`devices.${i}`} />}
            <div class="row" style="margin-top:10px">
                {!typed && <><button data-add-tag={`devices.${i}`}>+ tag</button><button data-mk-type={i}>Make a type from these tags</button></>}
                <button data-del-dev={i}>Remove device</button>
            </div>
        </div>
    </div>;
}
/* the parameters of the type @p n in the document of the draw */
function typePars(n) { const t = types[names.indexOf(String(n))]; return t && Array.isArray(t.params) ? t.params : []; }

/* the rows of the devices of the draw: a list of devices changes only with renderForms(), which
   mounts the card again (drawn() before it gives the signals new values while the old rows exist) */
const Devices = () => drawn.map((_, i) => <DevRow i={i} />);

/** renderForms() (form.js): draw the card again from the document. */
export function renderDevices() {
    const ds = Array.isArray(cfg.devices) ? cfg.devices : [];
    drawn = ds.map((d) => (d && typeof d === "object" ? d : {}));
    names = dtNames();
    types = Array.isArray(cfg.device_types) ? cfg.device_types : [];
    opens = ds.map((d) => signal(!devClosed.has(d && d.name)));
    mount($("#f-dev"), <Devices />);
}

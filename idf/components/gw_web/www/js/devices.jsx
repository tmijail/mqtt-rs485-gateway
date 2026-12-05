// Issue #332, part 3: the card Devices and tags as Preact components. A device row has its header,
// the fields of the device, the field Device type (#213), the panel More device settings (#197),
// the topics of the device (#170), and the parameters of its type (#276) with a link to the type,
// or its own TagTable of tags.jsx. A device with Enabled off gets the notice and a dashed border
// (#214).
// + device, + tag, x, Remove device, the field Device type, Make a type from these tags and Go to
// the type go to the handlers of actions.jsx (#add-dev, data-add-tag, data-del-tag, data-del-dev,
// the change of the field Device type, data-mk-type, data-goto-dt): the change,
// renderForms(). The header of a device row and its summary follow the signals (RowHead of ui.jsx).
import { useRef } from "preact/hooks";
import { batch } from "@preact/signals";
import { $ } from "./core.js";
import { devClosed, devSave, jn, plur } from "./cards.js";
import { keyOf, notesOf, refOf, shownOf, sig, textOf, typedOf, typeNote, write } from "./store.js";
import { Field, mount, Notes, noteAttrs, Qi, RowHead, rowApply, rowOf, sameNum, withType } from "./ui.jsx";
import { TagTable, tblUpd } from "./tags.jsx";
import { dtNamesDrawn, parText, ptype } from "./types.js";

/* the rows read the document of the draw of the form (refOf of store.js): a list of devices and the
   type of a device change only with renderForms() (the field Device type writes nothing: the
   handler of actions.jsx draws the form again) */
const listOf = (p) => { const a = refOf(p); return Array.isArray(a) ? a : []; };
/* the device @p i of the draw (an item that is not an object gives {}) */
const devOf = (i) => { const d = refOf(`devices.${i}`); return d && typeof d === "object" ? d : {}; };
/* the type of the device @p i of the draw ("" without a type) and its index j in the types of the
   draw (-1: no type, or no type with this name) */
function typeOfDev(i) {
    const v = devOf(i).type, ty = v == null || v === "" ? "" : String(v);
    return { ty, j: ty ? dtNamesDrawn().indexOf(ty) : -1 };
}
/* the length of the list of the key @p p (a signal) */
const lenOf = (p) => { const a = keyOf(p).value; return Array.isArray(a) ? a.length : 0; };
/* the number of tags of the device @p i: its own tags, or the tags of its type @p j */
const tagN = (i, ty, j) => (!ty ? lenOf(`devices.${i}.tags`) : j < 0 ? 0 : lenOf(`device_types.${j}.tags`));
/** The summary of the card Devices and tags (ccSum() of cards.js): the number of devices of the
 *  draw and the number of their tags. */
export function devTotals() {
    const n = listOf("devices").length;
    let tags = 0;
    for (let i = 0; i < n; i++) { const { ty, j } = typeOfDev(i); tags += tagN(i, ty, j); }
    return { n, tags };
}

/* the open state of each device row (devClosed of cards.js: open by default); renderDevices() makes
   the map again */
let opens = new Map();
const openOf = (i) => rowOf(opens, i, (k) => !devClosed.has(devOf(k).name));
/** Open or close the device row @p i; @p save keeps the state in devClosed (cards.js). */
export function devApply(i, open, save) {
    rowApply(openOf(i), open, save && { set: devClosed, open: false, name: textOf(`devices.${i}.name`), save: devSave });
    /* the shade of all the tables: a TagTable does not draw again when the row opens */
    if (open) tblUpd();
}

/* #197: the panel More device settings of each device (a removal of a device closes them all) */
const dmore = new Map();
const dmoreOf = (i) => sig(dmore, String(i), () => false);
/** Open the panel More device settings of the device @p i (revealField() of tags.js). */
export function openDmore(i) { dmoreOf(i).value = true; }
/** A removal of a device closes the panels (the listener of tags.js). */
export function closeDmores() { batch(() => dmore.forEach((s) => { s.value = false; })); }

/* #396: the state Enabled in the summary: "disabled", or "enabled ?" for a value of a wrong type */
const enSum = (on) => (on === false ? "disabled" : on === null ? "enabled ?" : "");
/* the header of a device row (data-dcc) with its summary: the unit, the type of the draw, the
   number of tags and the state Enabled */
function DevHead({ i, ty, j }) {
    const p = (k) => `devices.${i}.${k}`, name = textOf(p("name"));
    const sum = jn([`unit ${textOf(p("unit_id"))}`, ty ? `type ${ty}` : "", plur(tagN(i, ty, j), "tag"), enSum(shownOf(p("enabled"), "bool", null, true))]);
    return <RowHead attr="data-dcc" i={i} body={`dbody-${i}`} title={name || `Device ${i + 1}`} open={openOf(i).value} sum={sum} />;
}

/* #213: the field Device type. It writes nothing: the handler of actions.jsx asks first when the
   device has own tags, then writes the key and draws the form again. A value that the parser
   refuses shows as "(invalid value)" (q8 of #310) */
/* the notes of the key (#191): the select is in the mount of the card, so note191() gives them to the store */
function DevType({ i }) {
    const d = devOf(i), names = dtNamesDrawn(), v = d.type == null ? "" : String(d.type), bad = d.type != null && (typeof d.type !== "string" || !names.includes(v)), id = `i-devices.${i}.type`;
    const ns = notesOf(`devices.${i}.type`).value;
    return <div class="fld">
        <span class="lbl"><label for={id}>Device type</label><Qi k="type" t="Device type" /></span>
        <select id={id} data-p={`devices.${i}.type`} data-k="sel" {...noteAttrs(ns)}>
            {bad && <option value={v} data-inv="" selected>(invalid value)</option>}
            {[["", "(none: own tags)"], ...names.map((n) => [n, n])].map(([x, t]) => <option value={x} selected={!bad && x === v}>{t}</option>)}
        </select>
        <Notes ns={ns} />
    </div>;
}

/* #197 #221: the rare keys of a device. The count gives the keys with a value (a checkbox at its
   default without the key does not count); the placeholder of Slow poll interval is 10 × the poll
   interval, at most 3 600 000 (gw_config.c) */
function DevMore({ i }) {
    const p = (k) => `devices.${i}.${k}`, open = dmoreOf(i).value, poll = textOf(p("poll_ms")).trim(), pn = poll === "" || isNaN(+poll) ? 1000 : +poll;
    const bool = (k) => keyOf(p(k)).value !== undefined;
    const n = [textOf(p("slow_poll_ms")).trim() !== "", bool("block_reads"), textOf(p("max_gap")).trim() !== "", bool("write_multiple")].filter(Boolean).length;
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
const ENC = new TextEncoder();
/* the Sparkplug topic of the DDATA of the device and the UMH topic of its first tag; they follow the
   typed values of the form. A level that starts with _ is red: UMH Core reads it as the data contract.
   @p j: the index of the type of the device (-1: its own tags) */
function Topic({ i, j }) {
    const px0 = keyOf("sparkplug.device_prefix").value, px = typeof px0 === "string" ? px0 : "", name = textOf(`devices.${i}.name`), id = px ? `${px}:${name}` : name;
    const t = textOf(j >= 0 ? `device_types.${j}.tags.0.name` : `devices.${i}.tags.0.name`) || "<tag>";
    const loc = umhLevels(id).flatMap((l, k) => [k ? "." : "", l[0] === "_" ? <span class="bad" title="UMH Core reads a level that starts with _ as the data contract">{l}</span> : l]);
    return <div class="topic" data-topic={i}>{[`Sparkplug: spBv1.0/${textOf("sparkplug.group_id")}/DDATA/${textOf("sparkplug.edge_node_id")}/${id} `,
        <span class="mut">{`(${ENC.encode(id).length} bytes)`}</span>, <br />, "UMH: umh.v1.", ...loc, `._raw.${umhTag(t)}`]}</div>;
}

/* #276: the parameters of the type of a device: one field for each, in the form of the other fields
   of the device. An empty field uses the default of the type, which shows in grey; a bool parameter
   is a list with Default (…), Yes and No. A type without parameters has no block. The fields have
   no data-p: a name can have a dot or a space, which a path cannot hold. @p j: the index of the type,
   @p ps: its parameters in the document of the draw */
function DevParams({ i, j, ps }) {
    const P = `devices.${i}.params`, ns = notesOf(P).value;
    return <>
        <div data-perr={P} tabIndex={-1} {...noteAttrs(ns, "sect")}><span class="lbl">Parameters<Qi k="dpar" t="Parameters" /></span></div>
        <Notes ns={ns} />
        <div class="grid">{ps.map((q, k) => <DevParam i={i} j={j} k={k} q={q && typeof q === "object" ? q : {}} />)}</div>
    </>;
}
/* the field of a parameter writes devices[].params at each change. An empty field (or Default)
   removes the value of the device; a number that is not a number stays as its text, so that the
   validation shows the error at the field. The placeholder follows the default of the parameter in
   the type (#362) */
function DevParam({ i, j, k, q }) {
    const n = q.name == null ? "" : String(q.name), [ty, known] = ptype(q.type), P = `devices.${i}.params`, perr = `${P}.${k}`, id = `i-${perr}`;
    const df = keyOf(`device_types.${j}.params.${k}.default`).value, o0 = keyOf(P).value, own = o0 && typeof o0 === "object" && !Array.isArray(o0) ? o0 : {}, has = Object.prototype.hasOwnProperty.call(own, n), v = own[n];
    /* #373: a stored number or string of a wrong type, while the field shows it (a typed text that is
       not a number stays a text); the bool has its option "(… not valid)"; no note while the type of
       the parameter is not valid (its type is not known) */
    const typed = useRef(false), kind = known && ty !== "bool" && (ty === "string" ? "str" : "num"), r0 = refOf(P), stored = has && typeNote(r0 && typeof r0 === "object" && !Array.isArray(r0) ? r0[n] : undefined, kind);
    const ns = withType(notesOf(perr).value, !typed.current && stored, `tn-${perr}`, !typed.current || !typeNote(v, kind) ? stored : null);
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
        const opts = [["", `Default (${df === true ? "yes" : "no"})`], ["true", "Yes"], ["false", "No"], ...(bad ? [["raw", `${parText(v)} (not valid)`]] : [])];
        c = <select {...a} onChange={(ev) => set(ev.target.value)}>{opts.map(([x, l]) => <option value={x} selected={x === s}>{l}</option>)}</select>;
    } else {
        /* the typed text of a number stays while the user types ("1." before "1.5") */
        const tp = typedOf(perr), t = ty === "string" ? null : tp.value, shown = has ? String(v) : "";
        c = <input {...a} maxLength={ty === "string" ? 63 : undefined} placeholder={df == null ? (ty === "string" ? "" : "0") : String(df)}
            value={t !== null && sameNum(t, v) ? t : shown}
            onInput={(ev) => batch(() => { typed.current = true; if (ty !== "string") tp.value = ev.target.value; set(ev.target.value); })} />;
    }
    return <div class="fld"><span class="lbl"><label for={id}>{n}</label></span>{c}<Notes ns={ns} /></div>;
}

/* #213: the tags of a device with a type: the number of tags of the type and a link to the type.
   @p ty: the name of the type, @p j: its index (-1: no type with this name), @p t: the type of the draw */
function DevTinfo({ i, ty, j, t }) {
    const n = Array.isArray(t.tags) ? t.tags.length : 0, P = `devices.${i}.tags`, ns = notesOf(P).value;
    return <>
        <div data-perr={P} tabIndex={-1} {...noteAttrs(ns, "tinfo")}><p>{j < 0
            ? <>{"Tags: no device type "}<b>{String(ty)}</b>{" in the card Device types. Select a type in the list."}</>
            : <>{`Tags: the ${plur(n, "tag")} of the device type `}<b>{String(ty)}</b>{". Edit them in the card Device types. "}<a href={`#dt-${j}`} data-goto-dt={j}>{`Go to the type ${ty}`}</a></>}</p></div>
        <Notes ns={ns} />
    </>;
}

function DevRow({ i }) {
    const { ty, j } = typeOfDev(i), t0 = j >= 0 ? refOf(`device_types.${j}`) : null, t = t0 && typeof t0 === "object" ? t0 : {};
    const open = openOf(i).value, p = (k) => `devices.${i}.${k}`, on = shownOf(p("enabled"), "bool", null, true), ps = ty && Array.isArray(t.params) ? t.params : [];
    return <div class={on === false ? "card dis" : "card"} data-dev={i}>
        <DevHead i={i} ty={ty} j={j} />
        <div class={open ? "dbody" : "dbody hidden"} id={`dbody-${i}`}>
            <div class="grid">
                <Field path={p("enabled")} label="Enabled" kind="bool" def help="en" cls="ck" />
                <Field path={p("name")} label="Name" kind="str" ml={39} help="name" />
                <Field path={p("unit_id")} label="Unit ID" kind="int" help="unit" />
                <Field path={p("poll_ms")} label="Poll interval (ms)" kind="int" help="poll" />
                <Field path={p("offline_after")} label="Offline after (cycles)" kind="int" help="off" />
                <DevType i={i} />
            </div>
            <p class={on === false ? "offnote" : "offnote hidden"} id={`off-${i}`}>Disabled. The gateway does not poll this device and sends no DBIRTH. The validation still examines it.</p>
            <DevMore i={i} />
            <Topic i={i} j={j} />
            {ty ? <>{ps.length > 0 && <DevParams i={i} j={j} ps={ps} />}<DevTinfo i={i} ty={ty} j={j} t={t} /></> : <TagTable base={`devices.${i}`} />}
            <div class="row" style="margin-top:10px">
                {!ty && <><button data-add-tag={`devices.${i}`}>+ tag</button><button data-mk-type={i}>Make a type from these tags</button></>}
                <button data-del-dev={i}>Remove device</button>
            </div>
        </div>
    </div>;
}
/* the rows of the devices of the draw: a list of devices changes only with renderForms(), which
   mounts the card again (drawn() before it gives the signals new values while the old rows exist) */
const Devices = () => listOf("devices").map((_, i) => <DevRow i={i} />);

/** renderForms() (form.js): draw the card again from the document. */
export function renderDevices() {
    opens = new Map();
    mount($("#f-dev"), <Devices />);
}

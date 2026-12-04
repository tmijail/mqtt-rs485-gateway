// Issue #332, part 2: the card Device types (#213) with the template parameters (#276) as Preact
// components. A type has a name, a list of parameters and a tag list (the TagTable of tags.jsx).
// "Remove type" is disabled while devices use the type (decision of the product owner); the
// validation also refuses a device with a type that does not exist.
// + tag, x, Remove type, + parameter, x of a parameter, a new name of a type or a parameter and
// another type of a parameter go to the handlers of actions.js (data-add-tag, data-del-tag,
// data-del-dt, data-add-par, data-del-par, data-parn, data-part): readForms(), the change,
// renderForms(). The summary of a type row (.tsum) is ccSum() of cards.js.
import { signal } from "@preact/signals";
import { $, cfg } from "./core.js";
import { ccApply, ccSt, plur, typeOpen, typeSave } from "./cards.js";
import { keyOf, notesOf, refOf, textOf } from "./store.js";
import { Control, Field, mount, Notes, noteAttrs, Qi } from "./ui.jsx";
import { TagTable, tblUpd } from "./tags.jsx";
import { PMAX, PTYPES } from "./types.js";

/* the open state of each type row, from typeOpen at the draw of the form (closed by default) */
let opens = [];
/** #213: open or close the type row @p j; @p save keeps the state in typeOpen (cards.js). */
export function dtApply(j, open, save) {
    const s = opens[+j];
    if (!s) return;
    s.value = open;
    if (save) { const n = textOf(`device_types.${j}.name`); if (open) typeOpen.add(n); else typeOpen.delete(n); typeSave(); }
    if (open) tblUpd();
}

/* the devices of the document that use the type @p n */
function dtUsers(n) {
    return (Array.isArray(cfg.devices) ? cfg.devices : []).map((d, i) => (d && d.type != null && d.type !== "" && String(d.type) === n ? d.name || `Device ${i + 1}` : null)).filter((x) => x !== null);
}

function TypeRow({ j }) {
    const t = keyOf(`device_types.${j}`).value, o = t && typeof t === "object" ? t : {}, n0 = o.name != null ? String(o.name) : "", u = dtUsers(n0), open = !!opens[j] && opens[j].value;
    const name = textOf(`device_types.${j}.name`), b = `tbody-${j}`;
    return <div class="card" data-dt={j} id={`dt-${j}`}>
        <div class="dhd">
            <button type="button" class="coll" data-tcc={j} aria-expanded={String(open)} aria-controls={b}><span class="car" aria-hidden="true">{open ? "▾" : "▸"}</span><span class="ct">{name || `Type ${j + 1}`}</span></button>
            <span class="tsum" /><span class="ebadge hidden" />
        </div>
        <div class={open ? "dbody" : "dbody hidden"} id={b}>
            <div class="grid"><Field path={`device_types.${j}.name`} label="Name" kind="str" ml={39} help="tname" /></div>
            <div class="used">{u.length ? `Used by ${plur(u.length, "device")}: ${u.join(", ")}` : "Used by no device"}</div>
            <Params j={j} />
            <TagTable base={`device_types.${j}`} />
            <div class="row" style="margin-top:10px">
                <button data-add-tag={`device_types.${j}`}>+ tag</button>
                <button data-del-dt={j} disabled={u.length > 0} aria-describedby={u.length ? `dtu-${j}` : undefined}>Remove type</button>
                {u.length > 0 && <span class="mut" id={`dtu-${j}`}>{`Used by ${plur(u.length, "device")}. Give them another type first.`}</span>}
            </div>
        </div>
    </div>;
}

/* #276: the parameters of the type @p j: a list of {name, type, default}, a maximum of PMAX. The
   field Default follows the type of the parameter; a type that the parser refuses shows as
   "(invalid value)" (q8 of #310), and its default is a text field */
function Params({ j }) {
    const b = `device_types.${j}.params`, a = keyOf(b).value, ps = Array.isArray(a) ? a : [], ns = notesOf(b).value;
    return <>
        <div class="sect"><span class="lbl">Parameters<Qi k="params" t="Parameters" /></span></div>
        <p class="snote">Fixed values of each device of the type, for example the manufacturer. The gateway sends them in the birth messages.</p>
        {ps.length ? <div data-perr={b} tabIndex={-1} {...noteAttrs(ns, "pars")}>
            <div class="prow phd" aria-hidden="true"><span>Parameter</span><span>Type</span><span>Default</span><span /></div>
            {ps.map((_, k) => <Param j={j} k={k} />)}
        </div> : <p style="font-size:13px;margin:6px 0 0" data-perr={b} tabIndex={-1} {...noteAttrs(ns, "mut")}>This type has no parameters.</p>}
        <Notes ns={ns} />
        <div class="row" style="margin-top:10px"><button data-add-par={j} disabled={ps.length >= PMAX}>+ parameter</button><span class="cnt">{`${ps.length} of ${PMAX}`}</span></div>
        <div class="sect">Tags</div>
    </>;
}
function Param({ j, k }) {
    const p = (f) => `device_types.${j}.params.${k}.${f}`, ty0 = keyOf(p("type")).value, ty = PTYPES.includes(ty0) ? ty0 : "string";
    /* data-prev: the name of the document of the last draw (the new name of a parameter, actions.js) */
    const n0 = refOf(p("name")), id = `${j}|${k}`;
    return <div class="prow">
        <label><span class="pl">Parameter</span><Control path={p("name")} kind="str" ml={39} aria="Parameter" x={{ "data-parn": id, "data-prev": n0 == null ? "" : String(n0) }} /></label>
        <label><span class="pl">Type</span><Control path={p("type")} kind="sel" opts={PTYPES} aria="Type" x={{ "data-part": id }} /></label>
        <label><span class="pl">Default</span>{ty === "bool" ? <Control path={p("default")} kind="bool" aria="Default" />
            : <Control path={p("default")} kind={ty === "string" ? "str" : "num"} ml={ty === "string" ? 63 : undefined} aria="Default" />}</label>
        <button data-del-par={id} aria-label="Remove the parameter">x</button>
    </div>;
}

function Types() {
    const a = keyOf("device_types").value, n = Array.isArray(a) ? a.length : 0;
    return <>
        {n ? <p class="mut" style="font-size:12.5px;margin:0 0 8px">A device type holds the tag list one time. Each device of the type uses these tags.</p>
            : <div class="empty">No device types. A device type holds the tag list one time for devices of the same model. A device can also have its own tags, with no type.</div>}
        {[...Array(n)].map((_, j) => <TypeRow j={j} />)}
    </>;
}

/** renderForms() (form.js): draw the card again from the document. Without types the card opens,
 *  if the user did not close it. */
export function renderTypes() {
    const ts = Array.isArray(cfg.device_types) ? cfg.device_types : [];
    opens = ts.map((t) => signal(typeOpen.has(t && typeof t === "object" && t.name != null ? String(t.name) : "")));
    mount($("#f-dt"), <Types />);
    const c = $("#dt-card");
    if (!ts.length && ccSt.dtypes === undefined && c && !c.classList.contains("open")) ccApply(c, true);
}

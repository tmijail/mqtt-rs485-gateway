// Issue #332, part 2: the card Device types (#213) with the template parameters (#276) as Preact
// components. A type has a name, a list of parameters and a tag list (the TagTable of tags.jsx).
// "Remove type" is disabled while devices use the type (decision of the product owner); the
// validation also refuses a device with a type that does not exist.
// + tag, x, Remove type, + parameter, x of a parameter, a new name of a type or a parameter and
// another type of a parameter go to the handlers of actions.js (data-add-tag, data-del-tag,
// data-del-dt, data-add-par, data-del-par, and the change of a field): readForms(), the change,
// renderForms(). The summary of a type row (.tsum) is ccSum() of cards.js until the device card
// moves (#332, part 3): it reads the device names of that card.
import { signal, useComputed } from "@preact/signals";
import { $, cfg } from "./core.js";
import { ccApply, ccSt, plur, typeOpen, typeSave } from "./cards.js";
import { keyOf, notesOf, textOf } from "./store.js";
import { Control, Field, mount, Notes, noteAttrs, Qi } from "./ui.jsx";
import { TagTable, tblUpd } from "./tags.jsx";
import { dtNames, PMAX, PTYPES } from "./types.js";

/* for each type row, from the document of the draw of the form: its open state (typeOpen, closed
   by default; a new name of a type changes typeOpen only at the change of the field) and the
   devices that use the type */
let opens = [], users = [];
/** #213: open or close the type row @p j; @p save keeps the state in typeOpen (cards.js). */
export function dtApply(j, open, save) {
    const s = opens[+j];
    if (!s) return;
    s.value = open;
    if (save) { const n = textOf(`device_types.${j}.name`); if (open) typeOpen.add(n); else typeOpen.delete(n); typeSave(); }
    /* the shade of the tables of the row: a TagTable does not draw again when the row opens */
    if (open) document.querySelectorAll(`#tbody-${j} .tw`).forEach((w) => tblUpd(w));
}

/* the devices of the document that use the type @p n */
function dtUsers(n) {
    return (Array.isArray(cfg.devices) ? cfg.devices : []).map((d, i) => (d && d.type != null && d.type !== "" && String(d.type) === n ? d.name || `Device ${i + 1}` : null)).filter((x) => x !== null);
}

/* the header of a type row: the markup of ccHead() of cards.js (data-tcc); only this part draws
   again at each input in the name */
function TypeHead({ j }) {
    const open = !!opens[j] && opens[j].value, name = textOf(`device_types.${j}.name`);
    return <div class="dhd">
        <button type="button" class="coll" data-tcc={j} aria-expanded={String(open)} aria-controls={`tbody-${j}`}><span class="car" aria-hidden="true">{open ? "▾" : "▸"}</span><span class="ct">{name || `Type ${j + 1}`}</span></button>
        <span class="tsum" /><span class="ebadge hidden" />
    </div>;
}

function TypeRow({ j }) {
    const u = users[j] || [], open = !!opens[j] && opens[j].value;
    return <div class="card" data-dt={j} id={`dt-${j}`}>
        <TypeHead j={j} />
        <div class={open ? "dbody" : "dbody hidden"} id={`tbody-${j}`}>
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
    /* the list draws again only when the number of parameters changes */
    const b = `device_types.${j}.params`, n = useComputed(() => { const a = keyOf(b).value; return Array.isArray(a) ? a.length : 0; }).value, ns = notesOf(b).value;
    return <>
        <div class="sect"><span class="lbl">Parameters<Qi k="params" t="Parameters" /></span></div>
        <p class="snote">Fixed values of each device of the type, for example the manufacturer. The gateway sends them in the birth messages.</p>
        {n ? <div data-perr={b} tabIndex={-1} {...noteAttrs(ns, "pars")}>
            <div class="prow phd" aria-hidden="true"><span>Parameter</span><span>Type</span><span>Default</span><span /></div>
            {[...Array(n)].map((_, k) => <Param j={j} k={k} />)}
        </div> : <p style="font-size:13px;margin:6px 0 0" data-perr={b} tabIndex={-1} {...noteAttrs(ns, "mut")}>This type has no parameters.</p>}
        <Notes ns={ns} />
        <div class="row" style="margin-top:10px"><button data-add-par={j} disabled={n >= PMAX}>+ parameter</button><span class="cnt">{`${n} of ${PMAX}`}</span></div>
        <div class="sect">Tags</div>
    </>;
}
function Param({ j, k }) {
    const p = (f) => `device_types.${j}.params.${k}.${f}`, ty0 = keyOf(p("type")).value, ty = PTYPES.includes(ty0) ? ty0 : "string";
    return <div class="prow">
        <label><span class="pl">Parameter</span><Control path={p("name")} kind="str" ml={39} aria="Parameter" /></label>
        <label><span class="pl">Type</span><Control path={p("type")} kind="sel" opts={PTYPES} aria="Type" /></label>
        <label><span class="pl">Default</span><Control path={p("default")} kind={ty === "bool" ? "bool" : ty === "string" ? "str" : "num"} ml={ty === "string" ? 63 : undefined} aria="Default" /></label>
        <button data-del-par={`${j}|${k}`} aria-label="Remove the parameter">x</button>
    </div>;
}

function Types() {
    /* the card draws again only when the number of types changes */
    const n = useComputed(() => { const a = keyOf("device_types").value; return Array.isArray(a) ? a.length : 0; }).value;
    return <>
        {n ? <p class="mut" style="font-size:12.5px;margin:0 0 8px">A device type holds the tag list one time. Each device of the type uses these tags.</p>
            : <div class="empty">No device types. A device type holds the tag list one time for devices of the same model. A device can also have its own tags, with no type.</div>}
        {[...Array(n)].map((_, j) => <TypeRow j={j} />)}
    </>;
}

/** renderForms() (form.js): draw the card again from the document. Without types the card opens,
 *  if the user did not close it. */
export function renderTypes() {
    const ns = dtNames();
    opens = ns.map((n) => signal(typeOpen.has(n)));
    users = ns.map(dtUsers);
    mount($("#f-dt"), <Types />);
    const c = $("#dt-card");
    if (!ns.length && ccSt.dtypes === undefined && c && !c.classList.contains("open")) ccApply(c, true);
}

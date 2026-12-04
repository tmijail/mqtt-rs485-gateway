// Issue #332: the tag table (#189) of a device and of a device type (#213) as a Preact component.
// A row has the frequent fields; "More (n)" opens a details row with the other fields (n = the
// fields with a value). The details row shows only the fields that apply to the type of the tag
// (#202, #221), the placeholders of Write min and Write max tell if the tag is writable (#196),
// and Bit width gives the bits. The table scrolls in its box on a narrow screen: the Tag column
// stays at the left, the details row stays in view, a shade shows more columns.
// + tag, x and the removal of a device or a type go to tagOps() of actions.js (data-add-tag,
// data-del-tag): readForms(), the change, renderForms().
import { batch, signal } from "@preact/signals";
import { useLayoutEffect, useRef } from "preact/hooks";
import { AREA, TYPE, WO } from "./core.js";
import { keyOf, notesOf, textOf } from "./store.js";
import { Control, mount, Notes, noteAttrs, Qi } from "./ui.jsx";

const TCOL = [["name", "Tag", "tag"], ["area", "Area", "area"], ["address", "Address", "addr"], ["type", "Type", "type_t"], ["word_order", "Word order", "wo"], ["scale", "Scale", "scale"], ["units", "Units", "units"], ["writable", "Writable", "wr"]];
const TDET = [["offset", "Offset", "offs"], ["deadband", "Deadband", "db"], ["eng_low", "Eng. low", "englo"], ["eng_high", "Eng. high", "enghi"], ["write_min", "Write min", "wmin"], ["write_max", "Write max", "wmax"], ["bit_offset", "Bit offset", "bit"], ["bit_width", "Bit width", "bitw"], ["length", "Length (registers)", "len"], ["scan", "Scan", "scan"]];
/* the control of each key: {kind, opts, def (the default option of a sel), ml, ph} */
const TK = {
    name: { kind: "str", ml: 39 }, area: { kind: "sel", opts: AREA }, address: { kind: "int" }, type: { kind: "sel", opts: TYPE },
    word_order: { kind: "sel", opts: WO, def: "big" }, scale: { kind: "num" }, units: { kind: "str", ml: 15 }, writable: { kind: "bool" },
    offset: { kind: "num" }, deadband: { kind: "num" }, eng_low: { kind: "num" }, eng_high: { kind: "num" }, write_min: { kind: "num" }, write_max: { kind: "num" },
    bit_offset: { kind: "int", ph: "0-15" }, bit_width: { kind: "int", ph: "1-16" }, length: { kind: "int", ph: "1-16" }, scan: { kind: "sel", opts: ["fast", "slow"], def: "fast" },
};
/* the fields of the details row that apply to a tag (gw_config.c); a field with a value stays, so
   that its error shows. Bit offset and Bit width: a bool or uint16 tag in holding or input */
const TAPPLY = { offset: (t) => t.num, eng_low: (t) => t.num, eng_high: (t) => t.num, write_min: (t) => t.num, write_max: (t) => t.num,
    deadband: (t) => !t.blob, bit_offset: (t) => t.reg, bit_width: (t) => t.reg, length: (t) => t.blob, scan: () => true };
/* the first field of the second line of the details row */
const NL = ["bit_offset", "bit_width", "length", "scan"];

/* the open details rows: a signal for each key "<base>|<k>", so that More draws only its row (a
   removal of a tag, a device or a type closes them all) */
const detOpen = new Map();
const detOf = (key) => { let s = detOpen.get(key); if (!s) detOpen.set(key, (s = signal(false))); return s; };
/* the shade of the table of the row: the details row changes the width of the table */
function setDet(key, open) {
    detOf(key).value = open;
    const b = document.querySelector(`[data-more="${key}"]`);
    if (b) tblUpd(b.closest(".tw"));
}
/** Open the details row of the tag @p key ("<base>|<k>"); revealField() of tags.js calls it. */
export function openDet(key) { if (!detOf(key).value) setDet(key, true); }

/* the text that the control of @p f shows: the typed text of a field, the option of a select (the
   default option or, without one, the first option for an absent key) or the state of a checkbox */
function shown(p, f) {
    const c = TK[f];
    if (c.kind === "sel") { const v = keyOf(p).value; return v == null ? (c.def ?? c.opts[0]) : String(v); }
    if (c.kind === "bool") return !!keyOf(p).value;
    return textOf(p);
}

/** #191: the notes of the tag list (data-perr) after the table. A new draw of the table (a note
 *  changes its classes) updates its shade; after the mount, tagsInit() of tags.js updates all the
 *  tables at one time. */
export function TagTable({ base }) {
    const a = keyOf(`${base}.tags`).value, n = Array.isArray(a) ? a.length : 0, P = `${base}.tags`, ns = notesOf(P).value, tw = useRef(null), drawn = useRef(false);
    useLayoutEffect(() => { if (drawn.current) tblUpd(tw.current); drawn.current = true; });
    return <>
        <p class="tnote hidden">Push the table to the side for more columns.</p>
        <div ref={tw} data-perr={P} tabIndex={-1} {...noteAttrs(ns, "tw")}>
            <div class="tbox"><table class="tags">
                <colgroup>{TCOL.map(() => <col />)}<col /></colgroup>
                <tbody>
                    <tr>{TCOL.map(([, l, h]) => <th><span class="lbl">{l}<Qi k={h} t={l} /></span></th>)}<th /></tr>
                    {[...Array(n)].map((_, k) => <TagRow base={base} k={k} />)}
                </tbody>
            </table></div>
            <div class="fade" aria-hidden="true" />
        </div>
        <Notes ns={ns} />
    </>;
}

function TagRow({ base, k }) {
    const p = (f) => `${base}.tags.${k}.${f}`, key = `${base}|${k}`, id = `det-${base.replace(".", "-")}-${k}`, open = detOf(key).value;
    const ty = shown(p("type"), "type"), ar = shown(p("area"), "area"), t = { blob: ty === "string" || ty === "bytes" };
    t.num = ty !== "bool" && !t.blob;
    t.reg = (ty === "bool" || ty === "uint16") && (ar === "holding" || ar === "input");
    /* the fields of the details row with a value; a select always shows one */
    const has = Object.fromEntries(TDET.map(([f]) => { const v = shown(p(f), f); return [f, typeof v === "string" && v.trim() !== ""]; }));
    const cnt = TDET.filter(([f]) => has[f]).length, ph = shown(p("writable"), "writable") ? "no limit" : "writable only";
    let nl = false;
    const det = TDET.map(([f, l, h]) => {
        const on = TAPPLY[f](t) || has[f], first = on && !nl && NL.includes(f);
        if (first) nl = true;
        return <DetField path={p(f)} f={f} l={l} h={h} cls={`fld${on ? "" : " hidden"}${first ? " nl" : ""}`} ph={f === "write_min" || f === "write_max" ? ph : TK[f].ph}>
            {f === "bit_width" && <BitHint p={p} />}
        </DetField>;
    });
    return <>
        <tr>
            {TCOL.map(([f, l]) => { const c = TK[f]; return <td class={c.kind === "bool" ? "chk" : undefined}><Control path={p(f)} {...c} aria={l} /></td>; })}
            <td>
                <button type="button" class="more" data-more={key} aria-expanded={String(open)} aria-controls={id} onClick={() => setDet(key, !open)}>
                    {`${open ? "▾" : "▸"} More${cnt ? ` (${cnt})` : ""}`}
                </button>
                <button data-del-tag={key} aria-label="Remove the tag">x</button>
            </td>
        </tr>
        <tr class={open ? "det" : "det hidden"} id={id}><td colSpan={9}><div class="dgrid">{det}</div></td></tr>
    </>;
}

/* a field of the details row (the field() of fields.js, with the classes of the details row) */
const DetField = ({ path, f, l, h, cls, ph, children }) => (
    <div class={cls}>
        <span class="lbl"><label for={`i-${path}`}>{l}</label><Qi k={h} t={l} /></span>
        <Control path={path} {...TK[f]} ph={ph} />
        {children}
    </div>
);

/* #202: Bit width gives the bits and the values of the field */
function BitHint({ p }) {
    const o = textOf(p("bit_offset")).trim(), n = textOf(p("bit_width")).trim(), a = +o, b = +n;
    const ok = /^\d+$/.test(o) && /^\d+$/.test(n) && b >= 2 && b <= 16 && a + b <= 16;
    return <span class={ok ? "hint" : "hint hidden"} id={`h-i-${p("bit_width")}`}>{ok ? `Bits ${a} to ${a + b - 1}: values 0 to ${2 ** b - 1}` : ""}</span>;
}

/** The shade and the note of a table that scrolls in its box (all the tables without @p tw). */
export function tblUpd(tw) {
    (tw ? [tw] : document.querySelectorAll(".tw")).forEach((w) => {
        const b = w.firstElementChild, s = b.scrollWidth > b.clientWidth + 1;
        w.classList.toggle("scr", s && b.scrollLeft + b.clientWidth < b.scrollWidth - 1);
        w.previousElementSibling.classList.toggle("hidden", !s);
        w.style.setProperty("--bw", b.clientWidth + "px");
    });
}

/** renderForms() (form.js): the tag table in each container data-tags (the device and type cards). */
export function mountTags() { document.querySelectorAll("[data-tags]").forEach((el) => mount(el, <TagTable base={el.dataset.tags} />)); }
/** A removal of a tag, a device or a type closes the details rows (tagOps() of actions.js). */
export function closeDets() { batch(() => detOpen.forEach((s) => { s.value = false; })); }

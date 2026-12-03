<!-- Issue #312: a field of a configuration key, as field() of fields.js: the label, the explainer
     (#190), the control, the error at the field (#191) and the hint. The control writes its value
     into the document (ui.doc) at each change, with the rules of readForms() (form.js):
       str   an empty value of an absent key adds no key
       int   an empty value removes the key, else the number
       bool  the default of an absent key (def) adds no key
       sel   the default of an absent key (def) adds no key; "(invalid value)" keeps the stored
             value until a selection (q8 of #310)
     "Absent" is the state of the document at the mount: renderForms() mounts the card again.
     x = {ml: maxlength, help: a key of HELP, ph: a placeholder, hint, ck: a checkbox field} -->
<script>
  import { untrack } from "svelte";
  import { ui } from "./state.svelte.js";
  import { get, set } from "./fields.js";
  import { unset } from "./form.js";
  import Qi from "./Qi.svelte";
  import Note from "./Note.svelte";

  let { path, label, kind, opts = [], def, x = {} } = $props();
  const id = $derived(`i-${path}`);
  /* the document at the mount (on purpose: a change of the control does not change these) */
  const { v0, had, bad, shown } = untrack(() => {
    const v = get(ui.doc, path);
    return { v0: v, had: v !== undefined, bad: kind === "sel" && v != null && !opts.includes(v),
             shown: kind === "sel" ? (v ?? def) : kind === "bool" ? (v == null ? def : !!v) : (v ?? "") };
  });
  const note = $derived(ui.notes[path]);
  const err = $derived(note?.cls === "err" ? "true" : undefined);

  function input(e) {
    const t = e.currentTarget, v = t.value;
    if (kind === "int") { if (v.trim() === "") unset(path); else set(ui.doc, path, Number(v)); }
    else if (kind === "bool") { if (!had && t.checked === def) unset(path); else set(ui.doc, path, t.checked); }
    else if (kind === "sel") {
      if (t.selectedOptions[0]?.hasAttribute("data-inv") || (had && v === v0)) set(ui.doc, path, v0);
      else if (!had && v === def) unset(path);
      else set(ui.doc, path, v);
    }
    else if (v === "" && !had) unset(path);
    else set(ui.doc, path, v);
  }
</script>

<div class="fld" class:ck={x.ck}>
  <span class="lbl"><label for={id}>{label}</label>{#if x.help}<Qi k={x.help} t={label} />{/if}</span>
  {#if kind === "bool"}
    <input type="checkbox" {id} data-p={path} data-own data-k="bool" data-def={def ? 1 : 0} checked={shown}
           class={note?.cls} aria-invalid={err} aria-describedby={note?.id} onchange={input}>
  {:else if kind === "sel"}
    <select {id} data-p={path} data-own data-k="sel" data-def={def} class={note?.cls} aria-invalid={err}
            aria-describedby={note?.id} onchange={input}>
      {#if bad}<option value={String(v0)} data-inv selected>(invalid value)</option>{/if}
      {#each opts as o (o)}<option value={o} selected={!bad && o === shown}>{o === def ? `${o} (default)` : o}</option>{/each}
    </select>
  {:else}
    <input {id} data-p={path} data-own data-k={kind} maxlength={x.ml} placeholder={x.ph} value={shown}
           class={note?.cls} aria-invalid={err} aria-describedby={note?.id} oninput={input}>
  {/if}
  <Note {note} />
  {#if x.hint}<span class="hint">{x.hint}</span>{/if}
</div>

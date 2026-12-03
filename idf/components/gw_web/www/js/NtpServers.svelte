<!-- Issue #312: the card Time (#201 #208 #221), the key ntp.servers in the state of Svelte
     (ui.doc). A row for each server, x removes it, + server adds an empty row (an empty row is an
     error at its field, #191). Without the key, one empty row shows the default server of the
     parser, and a view of the form adds no key. renderNet() (network.js) mounts it.
     The controls keep data-p (the error at its field, the IPv4 form of #226, the summary of the
     card) and have data-own: readForms() does not read them. + and x remove the errors at the
     fields (redraw191), as renderForms() did before #312. Svelte escapes each value: no esc(). -->
<script>
  import { tick } from "svelte";
  import { ui } from "./state.svelte.js";
  import { get, set } from "./fields.js";
  import { unset } from "./form.js";
  import { redraw191 } from "./save.js";
  import Qi from "./Qi.svelte";
  import Note from "./Note.svelte";

  const P = "ntp.servers", MAX = 3, DEF = "pool.ntp.org";
  const had = Array.isArray(get(ui.doc, P));
  /* null: the key is not in the document; the card shows one empty row (the default server) */
  const list = $derived.by(() => { const a = get(ui.doc, P); return Array.isArray(a) ? a : null; });
  const rows = $derived(list ?? [""]);

  function input(i, v) {
    if (list) list[i] = v;
    else if (v !== "") set(ui.doc, P, [v]);
    /* the one row of an absent key, empty again: no key, as readForms() */
    if (!had && list?.length === 1 && v === "") unset(P);
  }
  async function add() {
    if (!list) set(ui.doc, P, [DEF]);
    if (list.length < MAX) list.push("");
    redraw191();
    await tick();
    document.getElementById(`i-${P}.${list.length - 1}`)?.focus();
  }
  function remove(i) {
    list.splice(i, 1);
    if (!list.length) unset(P);
    redraw191();
  }
</script>

<div class={["fld", ui.notes[P]?.cls]} data-perr={P} data-own tabindex="-1"
     aria-invalid={ui.notes[P]?.cls === "err" ? "true" : undefined} aria-describedby={ui.notes[P]?.id}>
  <span class="lbl"><span id="l-ntp">SNTP servers</span><Qi k="ntp" t="SNTP servers" /></span>
  <div class="lst" role="group" aria-labelledby="l-ntp">
    {#each rows as r, i (i)}
      {@const note = ui.notes[`${P}.${i}`]}
      <div class="lrow">
        <span class="num">{i + 1}</span>
        <input id="i-{P}.{i}" data-p="{P}.{i}" data-own aria-label="SNTP server {i + 1}" data-k="str" maxlength="127"
               placeholder={list ? null : `${DEF} (default)`} value={r} oninput={(e) => input(i, e.currentTarget.value)}
               class={note?.cls} aria-invalid={note?.cls === "err" ? "true" : undefined} aria-describedby={note?.id}>
        <Note {note} />
        <button type="button" aria-label="Remove the server {i + 1}" disabled={rows.length < 2} onclick={() => remove(i)}>x</button>
      </div>
    {/each}
  </div>
  <div class="row ladd">
    <button type="button" disabled={rows.length >= MAX} onclick={add}>+ server</button>
    {#if rows.length >= MAX}<span class="hint">{MAX} servers at most.</span>{/if}
  </div>
</div>
<Note note={ui.notes[P]} />

<!-- Issue #312: the card Time (#201 #208 #221), the first part of the page in Svelte. The key
     ntp.servers: a row for each server, x removes it, + server adds an empty row (an empty row is
     an error at its field, #191). Without the key, one empty row shows the default server of the
     parser, and a view of the form adds no key. renderNet() (network.js) mounts it again at each
     renderForms(), thus it starts from the document each time.
     The controls keep data-p: readForms() writes their values into the document, upd191() shows an
     error at its field, ip4.js gives the IPv4 form (#226) and cards.js the summary of the card.
     Svelte escapes each value: no esc(). -->
<script>
  import { tick } from "svelte";
  import { cfg } from "./core.js";
  import { get, set } from "./fields.js";
  import { readForms, unset } from "./form.js";
  import Qi from "./Qi.svelte";

  const P = "ntp.servers", MAX = 3, DEF = "pool.ntp.org";
  let n = 0;
  /* the rows of the document, each with a key: the error of a row stays at its row */
  const load = () => { const a = get(cfg, P); return Array.isArray(a) ? a.map((v) => ({ id: n++, v })) : null; };
  /* null: the key is not in the document; the card shows one empty row (the default server) */
  let list = $state.raw(load());
  const rows = $derived(list ?? [{ id: -1, v: "" }]);
  let inputs = $state([]);

  /* the change of the list goes into the document; readForms() first takes the typed values */
  function edit(change) {
    readForms();
    const ids = list ? list.map((r) => r.id) : [];
    let a = get(cfg, P);
    if (!Array.isArray(a)) { a = [DEF]; set(cfg, P, a); ids.push(n++); }
    change(a, ids);
    if (!a.length) unset(P);
    list = a.length ? a.map((v, i) => ({ id: ids[i] ?? n++, v })) : null;
  }
  async function add() {
    edit((a, ids) => { if (a.length < MAX) { a.push(""); ids.push(n++); } });
    await tick();
    inputs[rows.length - 1]?.focus();
  }
  const remove = (i) => edit((a, ids) => { a.splice(i, 1); ids.splice(i, 1); });
</script>

<div class="fld" data-perr={P} tabindex="-1">
  <span class="lbl"><span id="l-ntp">SNTP servers</span><Qi k="ntp" t="SNTP servers" /></span>
  <div class="lst" role="group" aria-labelledby="l-ntp">
    {#each rows as r, i (r.id)}
      <div class="lrow">
        <span class="num">{i + 1}</span>
        <input id="i-{P}.{i}" data-p="{P}.{i}" aria-label="SNTP server {i + 1}" data-k="str" maxlength="127"
               placeholder={list ? null : `${DEF} (default)`} value={r.v} bind:this={inputs[i]}>
        <button type="button" aria-label="Remove the server {i + 1}" disabled={rows.length < 2} onclick={() => remove(i)}>x</button>
      </div>
    {/each}
  </div>
  <div class="row ladd">
    <button type="button" disabled={rows.length >= MAX} onclick={add}>+ server</button>
    {#if rows.length >= MAX}<span class="hint">{MAX} servers at most.</span>{/if}
  </div>
</div>

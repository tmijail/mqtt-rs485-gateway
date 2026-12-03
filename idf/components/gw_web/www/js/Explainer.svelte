<!-- Issue #312: the one explainer of the (?) buttons (#190), from the state ui.xpl. It reads the
     text in HELP: "\n" starts a paragraph, "\n~" the last line (in grey), `x` is code. help.js
     opens it, closes it and gives its place (left, top); at the width of a phone it is a sheet at
     the bottom of the screen (a dialog) on a scrim. Svelte escapes each text: no esc(). -->
<script>
  import { ui } from "./state.svelte.js";
  import { HELP } from "./help.js";

  const x = $derived(ui.xpl);
  const paras = $derived.by(() => {
    const [main, last] = (x ? HELP[x.key] || "" : "").split("\n~");
    const ps = x ? main.split("\n").map((t) => ({ t, mut: false })) : [];
    if (last) ps.push({ t: last, mut: true });
    return ps.map((p) => ({ mut: p.mut, parts: p.t.split("`") }));
  });
</script>

<div class="scrim" class:hidden={!x?.sheet}></div>
<div id="xpl" class="xpl" class:hidden={!x} class:sheet={x?.sheet} role={x?.sheet ? "dialog" : "tooltip"}
     aria-modal={x?.sheet ? "true" : undefined} aria-labelledby={x?.sheet ? "xpl-t" : undefined}
     style:left={x?.sheet ? "" : x?.left} style:top={x?.sheet ? "" : x?.top}>
  <div class="hd"><b id="xpl-t">{x?.title ?? ""}</b><button type="button" class="x" aria-label="Close">&times;</button></div>
  <div id="xpl-b">
    {#each paras as p, i (i)}
      <p class={p.mut ? "mut" : undefined}>{#each p.parts as s, j (j)}{#if j % 2}<code>{s}</code>{:else}{s}{/if}{/each}</p>
    {/each}
  </div>
</div>

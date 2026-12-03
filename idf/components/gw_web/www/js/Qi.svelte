<!-- Issue #312: the (?) button of an explainer (#190), as qi() of help.js. The listeners of help.js
     open the explainer (Explainer.svelte); the button shows the state ui.xpl. -->
<script>
  import { ui } from "./state.svelte.js";

  let { k, t } = $props();
  let btn = $state();
  const on = $derived(!!btn && ui.xpl?.el === btn);
</script>

<button type="button" class="qi" class:on bind:this={btn} data-own data-x={k} data-t={t} aria-label="About {t}"
        aria-expanded={on ? "true" : "false"} aria-controls="xpl" aria-describedby={on ? "xpl" : undefined}>?</button>

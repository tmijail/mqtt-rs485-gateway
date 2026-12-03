<!-- Issue #312: the (?) button of an explainer (#190), as qi() of help.js. help.js opens the
     explainer of HELP[k] at a click, a hover or the keyboard focus (one listener on the document). -->
<script>
  let { k, t } = $props();
</script>

<button type="button" class="qi" data-x={k} data-t={t} aria-label="About {t}" aria-expanded="false" aria-controls="xpl">?</button>

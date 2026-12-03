<!-- Issue #312: the error or the warning of the last check at a field of a component (#191 #290),
     from the state ui.notes (save.js gives it through bridge.js). -->
<script>
  let { note } = $props();
</script>

{#if note}<span class={note.cls === "err" ? "ferr" : "fwarn"} id={note.id} data-own>{note.text}</span>{/if}

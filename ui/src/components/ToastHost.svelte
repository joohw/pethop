<script lang="ts">
  import { toast } from '../lib/toast';
</script>

<div class="toast-region" aria-live="polite" aria-atomic="true">
  {#if $toast}
    <p class="global-toast" class:error={$toast.kind === 'error'} role={$toast.kind === 'error' ? 'alert' : 'status'}>
      {$toast.message}
    </p>
  {/if}
</div>

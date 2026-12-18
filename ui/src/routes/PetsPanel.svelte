<script lang="ts">
  import PetDetailPage from './PetDetailPage.svelte';
  import PetsPage from './PetsPage.svelte';

  let detailKey = $state('');
</script>

{#if detailKey}
  <PetDetailPage
    petKey={detailKey}
    onBack={() => (detailKey = '')}
    onRemoved={() => (detailKey = '')}
  />
{:else}
  <PetsPage onOpenPet={(key) => (detailKey = key)} />
{/if}

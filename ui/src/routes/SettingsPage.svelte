<script lang="ts">
  import { onMount } from 'svelte';
  import { panelClient } from '../lib/panel-client';
  import { showToast } from '../lib/toast';

  let { version }: { version: string } = $props();
  let avoidSystemBars = $state(false);
  let loadingSettings = $state(true);
  let savingSystemBars = $state(false);

  onMount(() => {
    void panelClient.getAppSettings().then((settings) => {
      avoidSystemBars = settings.avoidSystemBars;
      loadingSettings = false;
    });
  });

  async function toggleSystemBars(enabled: boolean) {
    savingSystemBars = true;
    const previousValue = avoidSystemBars;
    avoidSystemBars = enabled;
    const result = await panelClient.setAvoidSystemBars(enabled);
    savingSystemBars = false;
    if (!result.ok) {
      avoidSystemBars = previousValue;
      showToast(result.error || '无法保存系统栏避让设置', 'error');
      return;
    }
    if (result.value) avoidSystemBars = result.value.avoidSystemBars;
  }
</script>

<section class="panel">
  <dl class="settings-list">
    <div>
      <dt>
        避开系统栏
      </dt>
      <dd>
        <label class="switch" title="让宠物避开系统栏">
          <input
            type="checkbox"
            role="switch"
            aria-label="避开系统栏"
            checked={avoidSystemBars}
            disabled={loadingSettings || savingSystemBars}
            onchange={(event) => void toggleSystemBars(event.currentTarget.checked)}
          >
          <span></span>
        </label>
      </dd>
    </div>
    <div>
      <dt>应用版本</dt>
      <dd>v{version || '…'}</dd>
    </div>
  </dl>
</section>

<script lang="ts">
  import { onMount } from 'svelte';

  let { version }: { version: string } = $props();
  let petnetServerUrl = $state('');
  let saving = $state(false);
  let message = $state('');
  let error = $state('');

  onMount(() => {
    void window.pethopAdmin.getPetnetSettings().then((settings) => {
      petnetServerUrl = settings.serverUrl;
    });
  });

  async function savePetnetServer(event: SubmitEvent) {
    event.preventDefault();
    saving = true;
    message = '';
    error = '';
    const result = await window.pethopAdmin.setPetnetServerUrl(petnetServerUrl);
    saving = false;
    if (!result.ok || !result.value) {
      error = result.error || '无法保存宠联网服务器';
      return;
    }
    petnetServerUrl = result.value.serverUrl;
    message = '宠联网服务器已保存';
  }
</script>

<section class="panel">
  <dl class="settings-list">
    <div>
      <dt>应用版本</dt>
      <dd>v{version || '…'}</dd>
    </div>
    <div>
      <dt>局域网 WebSocket</dt>
      <dd>17654</dd>
    </div>
    <div>
      <dt>UDP 自动发现</dt>
      <dd>17655</dd>
    </div>
    <div>
      <dt>
        宠联网主服务器
        <small>登录并返回具体房间服务器地址；正式发布后将由应用内置。</small>
      </dt>
      <dd>
        <form class="settings-server-form" onsubmit={savePetnetServer}>
          <input
            aria-label="宠联网主服务器地址"
            placeholder="https://api.pethop.example"
            maxlength="2048"
            bind:value={petnetServerUrl}
            disabled={saving}
            required
          >
          <button class="button compact primary" type="submit" disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </button>
        </form>
      </dd>
    </div>
    <div>
      <dt>宠物包格式</dt>
      <dd>pethop v3</dd>
    </div>
  </dl>
</section>

{#if message}<p class="toast success">{message}</p>{/if}
{#if error}<p class="toast error">{error}</p>{/if}

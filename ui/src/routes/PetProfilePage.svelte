<script lang="ts">
  import FloppyDiskIcon from 'phosphor-svelte/lib/FloppyDiskIcon';
  import { onMount } from 'svelte';
  import { panelClient } from '../lib/panel-client';
  import { showToast } from '../lib/toast';
  import type { NetworkStatus } from '../types';

  let status = $state<NetworkStatus | null>(null);
  let displayName = $state('');
  let savingName = $state(false);

  function acceptStatus(value: NetworkStatus) {
    status = value;
    if (document.activeElement?.id !== 'display-name') {
      displayName = value.identity.displayName;
    }
  }

  onMount(() => {
    const removeStatus = panelClient.onNetworkStatus(acceptStatus);
    void panelClient.getNetworkStatus().then((value) => {
      if (value) acceptStatus(value);
    });
    return removeStatus;
  });

  async function saveDisplayName(event: SubmitEvent) {
    event.preventDefault();
    savingName = true;
    const result = await panelClient.setDisplayName(displayName);
    savingName = false;
    if (!result.ok) {
      showToast(result.error || '无法保存显示名称', 'error');
      return;
    }
    displayName = result.displayName || displayName;
    showToast('显示名称已保存并同步');
  }

</script>

{#if status}
  <section class="panel">
    <div class="panel-heading">
      <div>
        <h2>显示名称</h2>
        <p>显示在宠物上方，并同步给已连接玩家。</p>
      </div>
    </div>
    <form class="inline-form" onsubmit={saveDisplayName}>
      <input id="display-name" maxlength="40" bind:value={displayName} required>
      <button class="button primary" type="submit" disabled={savingName}>
        <FloppyDiskIcon size={16} weight="bold" aria-hidden="true" />
        {savingName ? '保存中…' : '保存'}
      </button>
    </form>
  </section>

  <section class="panel todo-panel">
    <div class="panel-heading">
      <div>
        <p class="eyebrow">FUTURE</p>
        <h2>成长与睡眠行为</h2>
        <p>此区域目前仅预留页面结构，不会改变宠物行为。</p>
      </div>
      <span class="tag">TODO</span>
    </div>
    <div class="future-grid">
      <article>
        <strong>属性加点</strong>
        <p>设计属性点来源、分配、重置和存档格式。</p>
      </article>
      <article>
        <strong>睡眠倾向</strong>
        <p>用可配置属性控制入睡条件、持续时间和唤醒响应。</p>
      </article>
      <article>
        <strong>联网边界</strong>
        <p>所有者负责行为计算，只同步必要的公开状态。</p>
      </article>
    </div>
  </section>

{:else}
  <div class="loading-state">正在读取宠物身份…</div>
{/if}

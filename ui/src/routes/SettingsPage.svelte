<script lang="ts">
  let { version }: { version: string } = $props();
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
      <dt>宠物包格式</dt>
      <dd>pethop v4（兼容 v3）</dd>
    </div>
  </dl>
</section>

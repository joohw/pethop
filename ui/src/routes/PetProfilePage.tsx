import { Button } from '../components/ui/button';
import { useState, useEffect, useEffectEvent } from 'react';
import { FloppyDiskIcon } from '@phosphor-icons/react/dist/csr/FloppyDisk';

import { panelClient } from '../lib/panel-client';
import { showToast } from '../lib/toast';
import type { NetworkStatus } from '../types';

export default function PetProfilePage() {
  const [status, setStatus] = useState<NetworkStatus | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [savingName, setSavingName] = useState(false);

  function acceptStatus(value: NetworkStatus) {
    setStatus(value);
    if (!editingName && !savingName) {
      setDisplayName(value.identity.displayName);
    }
  }

  const handleStatus = useEffectEvent(acceptStatus);
  useEffect(() => {
    const removeStatus = panelClient.onNetworkStatus(handleStatus);
    void panelClient.getNetworkStatus().then((value) => {
      if (value) handleStatus(value);
    });
    return removeStatus;
  }, []);

  async function saveDisplayName(event: React.FormEvent) {
    event.preventDefault();
    setSavingName(true);
    const result = await panelClient.setDisplayName(displayName);
    setSavingName(false);
    if (!result.ok) {
      showToast(result.error || '无法保存显示名称', 'error');
      return;
    }
    setDisplayName(result.displayName || displayName);
    showToast('显示名称已保存并同步');
  }

  return status ? (
    <>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>显示名称</h2>
            <p>显示在宠物上方，并同步给已连接玩家。</p>
          </div>
        </div>
        <form className="inline-form" onSubmit={saveDisplayName}>
          <input
            id="display-name"
            maxLength={40}
            value={displayName}
            onChange={(event) => setDisplayName(event.currentTarget.value)}
            required
            onFocus={() => setEditingName(true)}
            onBlur={() => setEditingName(false)}
          />
          <Button variant="default" type="submit" disabled={savingName}>
            <FloppyDiskIcon size={16} weight="bold" aria-hidden="true" />
            {savingName ? '保存中…' : '保存'}
          </Button>
        </form>
      </section>

      <section className="panel todo-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">FUTURE</p>
            <h2>成长与睡眠行为</h2>
            <p>此区域目前仅预留页面结构，不会改变宠物行为。</p>
          </div>
          <span className="tag">TODO</span>
        </div>
        <div className="future-grid">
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
    </>
  ) : (
    <div className="loading-state">正在读取宠物身份…</div>
  );
}

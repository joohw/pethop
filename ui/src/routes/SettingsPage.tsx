import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../components/ui/select';
import { Button } from '../components/ui/button';
import { MonitorIcon } from '@phosphor-icons/react/dist/csr/Monitor';
import { BoundingBoxIcon } from '@phosphor-icons/react/dist/csr/BoundingBox';
import { CubeIcon } from '@phosphor-icons/react/dist/csr/Cube';
import { PowerIcon } from '@phosphor-icons/react/dist/csr/Power';
import { useState, useEffect } from 'react';

import { panelClient } from '../lib/panel-client';
import { showToast } from '../lib/toast';
import type { ClientState } from '../types';

export default function SettingsPage({
  dialogPortalTarget
}: {
  dialogPortalTarget: HTMLElement | null;
}) {
  const [version, setVersion] = useState('');
  const [displays, setDisplays] = useState<ClientState['displays']>({ activeId: null, items: [] });
  const [switching, setSwitching] = useState(false);
  const [avoidSystemBars, setAvoidSystemBars] = useState(false);
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [savingSystemBars, setSavingSystemBars] = useState(false);

  useEffect(() => {
    void panelClient.getAppSettings().then((settings) => {
      setAvoidSystemBars(settings.avoidSystemBars);
      setLoadingSettings(false);
    });
    return panelClient.watchState((state) => {
      setVersion(state.version);
      setDisplays(state.displays);
    });
  }, []);

  async function selectDisplay(id: number) {
    if (switching || id === displays.activeId) return;
    setSwitching(true);
    try {
      const result = await panelClient.selectDisplay(id);
      if (!result.ok) showToast(result.error, 'error');
    } catch {
      showToast('无法切换显示器', 'error');
    } finally {
      setSwitching(false);
    }
  }

  async function quit() {
    const result = await panelClient.quit();
    if (!result.ok) showToast(result.error, 'error');
  }

  async function toggleSystemBars(enabled: boolean) {
    setSavingSystemBars(true);
    const previousValue = avoidSystemBars;
    setAvoidSystemBars(enabled);
    const result = await panelClient.setAvoidSystemBars(enabled);
    setSavingSystemBars(false);
    if (!result.ok) {
      setAvoidSystemBars(previousValue);
      showToast(result.error || '无法保存系统栏避让设置', 'error');
      return;
    }
    if (result.value) setAvoidSystemBars(result.value.avoidSystemBars);
  }

  return (
    <section className="panel">
      <dl className="settings-list">
        {displays.items.length > 1 ? (
          <div>
            <dt>
              <MonitorIcon size={17} weight="duotone" aria-hidden="true" />
              活动显示器<small>桌宠和 HUD 将一起移动</small>
            </dt>
            <dd>
              <Select
                value={String(displays.activeId ?? '')}
                disabled={switching}
                onValueChange={(value) => void selectDisplay(Number(value))}
              >
                <SelectTrigger aria-label="活动显示器" aria-busy={switching}>
                  <SelectValue placeholder="选择显示器" />
                </SelectTrigger>
                <SelectContent
                  container={dialogPortalTarget}
                  position="popper"
                  align="end"
                  collisionBoundary={dialogPortalTarget?.parentElement ?? undefined}
                  collisionPadding={8}
                >
                  {displays.items.map((display) => (
                    <SelectItem
                      key={display.id}
                      value={String(display.id)}
                      textValue={display.label}
                    >
                      <span className="display-option">
                        <span>{display.label}</span>
                        <small>{display.detail}</small>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </dd>
          </div>
        ) : null}
        <div>
          <dt>
            <BoundingBoxIcon size={17} weight="duotone" aria-hidden="true" />
            避开系统栏
          </dt>
          <dd>
            <label className="switch" title="让宠物避开系统栏">
              <input
                type="checkbox"
                role="switch"
                aria-label="避开系统栏"
                checked={avoidSystemBars}
                disabled={loadingSettings || savingSystemBars}
                onChange={(event) => void toggleSystemBars(event.currentTarget.checked)}
              />
              <span></span>
            </label>
          </dd>
        </div>
        <div>
          <dt>
            <CubeIcon size={17} weight="duotone" aria-hidden="true" />
            应用版本
          </dt>
          <dd>v{version || '…'}</dd>
        </div>
        <div>
          <dt>
            <PowerIcon size={17} weight="duotone" aria-hidden="true" />
            退出应用
          </dt>
          <dd>
            <Button variant="destructive" type="button" onClick={() => void quit()}>
              退出 PetHop
            </Button>
          </dd>
        </div>
      </dl>
    </section>
  );
}

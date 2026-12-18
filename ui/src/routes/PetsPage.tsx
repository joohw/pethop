import { Button } from '../components/ui/button';
import { useState, useEffect, useRef } from 'react';
import { CheckCircleIcon } from '@phosphor-icons/react/dist/csr/CheckCircle';
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash';

import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight';
import PetPreview from '../components/PetPreview';
import { panelClient } from '../lib/panel-client';
import { showToast } from '../lib/toast';
import type { PetEntry } from '../types';

export default function PetsPage({
  previewKey,
  onBrowse,
  onOpenPet
}: {
  previewKey: string;
  onBrowse: (key: string) => void;
  onOpenPet: (key: string) => void;
}) {
  const [pets, setPets] = useState<PetEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingKey, setPendingKey] = useState('');
  const [hoveredKey, setHoveredKey] = useState('');
  const previewRef = useRef<HTMLButtonElement>(null);

  async function loadPets() {
    setLoading(true);
    setPets(await panelClient.listPets());
    setLoading(false);
  }

  useEffect(() => {
    const removeChanged = panelClient.onPetsChanged((value) => {
      setPets(value);
      setLoading(false);
    });
    void loadPets();
    return removeChanged;
  }, []);

  async function activate(pet: PetEntry) {
    const preview = previewRef.current;
    setPendingKey(pet.key);
    const result = await panelClient.activatePet(pet.kind, pet.id);
    setPendingKey('');
    if (!result.ok) {
      showToast(result.error || '无法启用宠物', 'error');
      return;
    }
    if (result.pets) setPets(result.pets);
    if (preview && preview === previewRef.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      preview.querySelector('.pet-preview-shell')?.animate([
        { translate: '0 0', easing: 'ease-out' },
        { translate: '0 -26px', offset: 0.4, easing: 'ease-in' },
        { translate: '0 0', offset: 0.8, easing: 'ease-out' },
        { translate: '0 -3px', offset: 0.9, easing: 'ease-in' },
        { translate: '0 0' }
      ], 520);
    }
  }

  async function removePet(pet: PetEntry) {
    if (!confirm(`确定删除宠物“${pet.name}”吗？此操作会删除本地宠物包文件。`)) return;
    setPendingKey(pet.key);
    const result = await panelClient.removePet(pet.id);
    setPendingKey('');
    if (!result.ok) {
      showToast(result.error || '无法删除宠物', 'error');
      return;
    }
    if (result.pets) setPets(result.pets);
    showToast(`已删除“${pet.name}”`);
  }

  if (loading) return <div className="loading-state">正在读取宠物库…</div>;
  const pet = pets.find(item => item.key === previewKey) ?? pets.find(item => item.selected) ?? pets[0];
  if (!pet) return <div className="loading-state">暂无宠物，请导入宠物包</div>;

  function browse(step: number) {
    const index = (pets.indexOf(pet) + step + pets.length) % pets.length;
    onBrowse(pets[index].key);
  }

  return (
    <section className="pet-carousel" aria-label="宠物">
      {pet.removable && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="danger-text pet-card-delete"
          title="删除宠物包"
          aria-label={`删除${pet.name}`}
          disabled={!!pendingKey}
          onClick={() => void removePet(pet)}
        >
          <TrashIcon size={16} weight="bold" aria-hidden="true" />
        </Button>
      )}
      <div className="pet-stage">
        {pets.length > 1 && (
          <Button variant="ghost" size="icon" aria-label="上一个宠物" onClick={() => browse(-1)}>
            <CaretLeftIcon size={22} aria-hidden="true" />
          </Button>
        )}
        <button
          className="pet-card-preview"
          key={pet.key}
          ref={previewRef}
          type="button"
          onMouseEnter={() => setHoveredKey(pet.key)}
          onMouseLeave={() => setHoveredKey('')}
          onClick={() => onOpenPet(pet.key)}
          aria-label={`查看 ${pet.name} 的动作`}
        >
          <PetPreview pet={pet} size={176} playing={hoveredKey === pet.key} />
        </button>
        {pets.length > 1 && (
          <Button variant="ghost" size="icon" aria-label="下一个宠物" onClick={() => browse(1)}>
            <CaretRightIcon size={22} aria-hidden="true" />
          </Button>
        )}
      </div>
      <h3 aria-live="polite" title={pet.name}>{pet.name}</h3>
      <Button
        className="pet-state-action"
        variant={pet.selected ? 'secondary' : 'default'}
        disabled={pet.selected || !!pendingKey}
        onClick={() => void activate(pet)}
      >
        {pet.selected && <CheckCircleIcon size={16} weight="fill" aria-hidden="true" />}
        {pet.selected ? '使用中' : '启用'}
      </Button>
    </section>
  );
}

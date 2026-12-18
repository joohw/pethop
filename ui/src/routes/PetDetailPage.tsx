import { Button } from '../components/ui/button';
import { useState, useEffect } from 'react';
import { ArrowLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowLeft';
import { CheckCircleIcon } from '@phosphor-icons/react/dist/csr/CheckCircle';
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash';

import PetPreview from '../components/PetPreview';
import { panelClient } from '../lib/panel-client';
import { showToast } from '../lib/toast';
import type { PetEntry } from '../types';

export default function PetDetailPage({
  petKey,
  onBack = () => {},
  onRemoved = () => {}
}: {
  petKey: string;
  onBack?: () => void;
  onRemoved?: () => void;
}) {
  const animationTitles: Record<string, string> = {
    idle: '休息',
    jump: '跳跃',
    hit: '受到碰撞',
    dizzy: '晕乎乎',
    sleep: '睡觉',
    interact: '开心'
  };
  const developmentMode = import.meta.env.DEV;

  function animationTitle(name: string) {
    const locomotion = /^(?:move|walk|run)-(.+)$/.exec(name);
    if (locomotion) {
      const directionLabels: Record<string, string> = {
        right: '右',
        left: '左',
        up: '上',
        down: '下',
        'up-right': '右上',
        'up-left': '左上',
        'down-right': '右下',
        'down-left': '左下'
      };
      const speed = name.startsWith('run-') ? '奔跑' : '行走';
      const direction = directionLabels[locomotion[1]] || locomotion[1];
      return `${direction}向${speed}`;
    }
    return animationTitles[name] || name.replaceAll('-', ' ');
  }

  const [pet, setPet] = useState<PetEntry | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [showColliders, setShowColliders] = useState(false);

  async function loadPet() {
    setLoading(true);
    const pets = await panelClient.listPets();
    setPet(pets.find((entry) => entry.key === petKey) || null);
    setLoading(false);
  }

  useEffect(() => {
    const removeChanged = panelClient.onPetsChanged((pets) => {
      setPet(pets.find((entry) => entry.key === petKey) || null);
    });
    void loadPet();
    return removeChanged;
  }, [petKey]);

  async function activate() {
    if (!pet) return;
    setPending(true);
    const result = await panelClient.activatePet(pet.kind, pet.id);
    setPending(false);
    if (!result.ok) {
      showToast(result.error || '无法启用宠物', 'error');
      return;
    }
    setPet(result.pets?.find((entry) => entry.key === petKey) || pet);
  }

  async function removePet() {
    if (!pet || !pet.removable) return;
    if (!confirm(`确定删除“${pet.name}”吗？`)) return;
    setPending(true);
    const result = await panelClient.removePet(pet.id);
    setPending(false);
    if (!result.ok) {
      showToast(result.error || '无法删除宠物', 'error');
      return;
    }
    onRemoved();
  }

  return (
    <>
      <Button variant="ghost" size="sm" className="back-link" type="button" onClick={onBack}>
        <ArrowLeftIcon size={15} weight="bold" aria-hidden="true" />
        返回宠物
      </Button>

      {loading ? (
        <div className="loading-state">正在加载宠物详情…</div>
      ) : pet ? (
        <>
          <section className="detail-hero">
            <div className="detail-preview">
              <PetPreview pet={pet} size={184} showCollider={developmentMode && showColliders} />
            </div>
            <div className="detail-copy">
              <h2>{pet.name}</h2>
              <div className="detail-actions">
                {developmentMode ? (
                  <Button
                    variant="secondary"
                    aria-pressed={showColliders}
                    onClick={() => setShowColliders(!showColliders)}
                  >
                    {showColliders ? '隐藏碰撞体' : '显示碰撞体'}
                  </Button>
                ) : null}
                <Button
                  className="pet-state-action"
                  variant={pet.selected ? 'secondary' : 'default'}
                  disabled={pet.selected || pending}
                  onClick={() => void activate()}
                >
                  <CheckCircleIcon
                    size={17}
                    weight={pet.selected ? 'fill' : 'bold'}
                    aria-hidden="true"
                  />
                  {pet.selected ? '使用中' : pending ? '处理中…' : '启用'}
                </Button>
                {pet.removable ? (
                  <Button variant="destructive" disabled={pending} onClick={() => void removePet()}>
                    <TrashIcon size={16} weight="bold" aria-hidden="true" />
                    删除
                  </Button>
                ) : null}
              </div>
            </div>
          </section>

          <section className="panel animation-showcase">
            <div className="section-heading">
              <h2>动作一览</h2>
              <span>{pet.animationPreviews.length} 种动作</span>
            </div>
            <div className="animation-gallery" data-animation-count={pet.animationPreviews.length}>
              {pet.animationPreviews.map((animation) => (
                <article key={animation.name} className="animation-card">
                  <div className="animation-stage">
                    <PetPreview
                      pet={pet}
                      animation={animation}
                      size={132}
                      playing={true}
                      showCollider={developmentMode && showColliders}
                      label={`${pet.name}的${animationTitle(animation.name)}动画`}
                    />
                  </div>
                  <div className="animation-copy">
                    <h3>{animationTitle(animation.name)}</h3>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </>
      ) : (
        <div className="empty-state large">找不到这个宠物，它可能已被删除。</div>
      )}
    </>
  );
}

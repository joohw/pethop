<script lang="ts">
  import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
  import CheckCircleIcon from 'phosphor-svelte/lib/CheckCircleIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
  import { onMount } from 'svelte';
  import PetPreview from '../components/PetPreview.svelte';
  import { panelClient } from '../lib/panel-client';
  import { showToast } from '../lib/toast';
  import type { PetEntry } from '../types';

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
        right: '右', left: '左', up: '上', down: '下',
        'up-right': '右上', 'up-left': '左上',
        'down-right': '右下', 'down-left': '左下'
      };
      const speed = name.startsWith('run-') ? '奔跑' : '行走';
      const direction = directionLabels[locomotion[1]] || locomotion[1];
      return `${direction}向${speed}`;
    }
    return animationTitles[name] || name.replaceAll('-', ' ');
  }

  let {
    petKey,
    onBack = () => {},
    onRemoved = () => {}
  }: {
    petKey: string;
    onBack?: () => void;
    onRemoved?: () => void;
  } = $props();
  let pet = $state<PetEntry | null>(null);
  let loading = $state(true);
  let pending = $state(false);
  let showColliders = $state(false);

  async function loadPet() {
    loading = true;
    const pets = await panelClient.listPets();
    pet = pets.find((entry) => entry.key === petKey) || null;
    loading = false;
  }

  onMount(() => {
    const removeChanged = panelClient.onPetsChanged((pets) => {
      pet = pets.find((entry) => entry.key === petKey) || null;
    });
    void loadPet();
    return removeChanged;
  });

  async function activate() {
    if (!pet) return;
    pending = true;
    const result = await panelClient.activatePet(pet.kind, pet.id);
    pending = false;
    if (!result.ok) {
      showToast(result.error || '无法启用宠物', 'error');
      return;
    }
    pet = result.pets?.find((entry) => entry.key === petKey) || pet;
  }

  async function removePet() {
    if (!pet || !pet.removable) return;
    if (!confirm(`确定删除“${pet.name}”吗？`)) return;
    pending = true;
    const result = await panelClient.removePet(pet.id);
    pending = false;
    if (!result.ok) {
      showToast(result.error || '无法删除宠物', 'error');
      return;
    }
    onRemoved();
  }
</script>

<button class="back-link" type="button" onclick={onBack}>
  <ArrowLeftIcon size={15} weight="bold" aria-hidden="true" />
  返回宠物
</button>

{#if loading}
  <div class="loading-state">正在加载宠物详情…</div>
{:else if pet}
  <section class="detail-hero">
    <div class="detail-preview">
      <PetPreview {pet} size={184} showCollider={developmentMode && showColliders} />
    </div>
    <div class="detail-copy">
      <div class="detail-title">
        <div>
          <p class="eyebrow">{pet.kind === 'built-in' ? '内置伙伴' : '我的伙伴'}</p>
          <h2>{pet.name}</h2>
          <p class="muted">看看它在桌面上的各种可爱动作</p>
        </div>
        {#if pet.selected}<span class="tag success">使用中</span>{/if}
      </div>
      <div class="detail-actions">
        {#if developmentMode}
          <button
            class:active={showColliders}
            class="button"
            aria-pressed={showColliders}
            onclick={() => showColliders = !showColliders}
          >
            {showColliders ? '隐藏碰撞体' : '显示碰撞体'}
          </button>
        {/if}
        <button class="button primary" disabled={pet.selected || pending} onclick={() => void activate()}>
          <CheckCircleIcon
            size={17}
            weight={pet.selected ? 'fill' : 'bold'}
            aria-hidden="true"
          />
          {pet.selected ? '正在陪伴你' : pending ? '处理中…' : '设为我的桌宠'}
        </button>
        {#if pet.removable}
          <button class="button danger" disabled={pending} onclick={() => void removePet()}>
            <TrashIcon size={16} weight="bold" aria-hidden="true" />
            删除这个宠物
          </button>
        {/if}
      </div>
    </div>
  </section>

  <section class="panel animation-showcase">
    <div class="section-heading">
      <div>
        <h2>动作一览</h2>
        <p>每个伙伴都有自己的表达方式</p>
      </div>
      <span>{pet.animationPreviews.length} 种动作</span>
    </div>
    <div class="animation-gallery" data-animation-count={pet.animationPreviews.length}>
      {#each pet.animationPreviews as animation (animation.name)}
        {@const title = animationTitle(animation.name)}
        <article class="animation-card">
          <div class="animation-stage">
            <PetPreview
              {pet}
              {animation}
              size={132}
              playing={true}
              showCollider={developmentMode && showColliders}
              label={`${pet.name}的${title}动画`}
            />
          </div>
          <div class="animation-copy">
            <h3>{title}</h3>
          </div>
        </article>
      {/each}
    </div>
  </section>
{:else}
  <div class="empty-state large">找不到这个宠物，它可能已被删除。</div>
{/if}

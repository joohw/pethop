<script lang="ts">
  import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
  import CheckCircleIcon from 'phosphor-svelte/lib/CheckCircleIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
  import { onMount } from 'svelte';
  import PetPreview from '../components/PetPreview.svelte';
  import { showToast } from '../lib/toast';
  import type { PetEntry } from '../types';

  const animationCopy: Record<string, { title: string; description: string }> = {
    idle: { title: '休息', description: '安静待在桌面上' },
    'move-right': { title: '向右走', description: '去桌面的另一边看看' },
    'move-left': { title: '向左走', description: '换个方向继续散步' },
    'move-up': { title: '向上移动', description: '轻快地向上跃动' },
    'move-down': { title: '向下移动', description: '稳稳地回到落脚点' },
    hit: { title: '受到碰撞', description: '被碰到时的小反应' },
    dizzy: { title: '晕乎乎', description: '需要缓一缓的样子' },
    sleep: { title: '睡觉', description: '困了就原地打个盹' },
    interact: { title: '和你互动', description: '回应你的点击和陪伴' }
  };
  const developmentMode = import.meta.env.DEV;

  function animationText(name: string) {
    return animationCopy[name] || { title: '特别动作', description: '这个伙伴的专属动作' };
  }

  let { petKey }: { petKey: string } = $props();
  let pet = $state<PetEntry | null>(null);
  let loading = $state(true);
  let pending = $state(false);
  let showColliders = $state(false);

  async function loadPet() {
    loading = true;
    const pets = await window.pethopAdmin.listPets();
    pet = pets.find((entry) => entry.key === petKey) || null;
    loading = false;
  }

  onMount(() => {
    const removeChanged = window.pethopAdmin.onPetsChanged((pets) => {
      pet = pets.find((entry) => entry.key === petKey) || null;
    });
    void loadPet();
    return removeChanged;
  });

  async function activate() {
    if (!pet) return;
    pending = true;
    const result = await window.pethopAdmin.activatePet(pet.kind, pet.id);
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
    const result = await window.pethopAdmin.removePet(pet.id);
    pending = false;
    if (!result.ok) {
      showToast(result.error || '无法删除宠物', 'error');
      return;
    }
    window.location.hash = '/pets';
  }
</script>

<a class="back-link" href="#/pets">
  <ArrowLeftIcon size={15} weight="bold" aria-hidden="true" />
  返回宠物
</a>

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
    <div class="animation-gallery">
      {#each pet.animationPreviews as animation (animation.name)}
        {@const copy = animationText(animation.name)}
        <article class="animation-card">
          <div class="animation-stage">
            <PetPreview
              {pet}
              {animation}
              size={132}
              playing={true}
              showCollider={developmentMode && showColliders}
              label={`${pet.name}的${copy.title}动画`}
            />
          </div>
          <div class="animation-copy">
            <h3>{copy.title}</h3>
            <p>{copy.description}</p>
          </div>
        </article>
      {/each}
    </div>
  </section>
{:else}
  <div class="empty-state large">找不到这个宠物，它可能已被删除。</div>
{/if}

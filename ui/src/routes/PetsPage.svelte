<script lang="ts">
  import CheckCircleIcon from 'phosphor-svelte/lib/CheckCircleIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
  import { onMount } from 'svelte';
  import PetPreview from '../components/PetPreview.svelte';
  import { headerAction, type HeaderAction } from '../lib/header-action';
  import { petDetailPath } from '../lib/router';
  import type { PetEntry } from '../types';

  let pets = $state<PetEntry[]>([]);
  let loading = $state(true);
  let importing = $state(false);
  let pendingKey = $state('');
  let hoveredKey = $state('');
  let message = $state('');
  let error = $state('');

  const builtInPets = $derived(pets.filter((pet) => pet.kind === 'built-in'));
  const installedPets = $derived(pets.filter((pet) => pet.kind !== 'built-in'));

  $effect(() => {
    const action: HeaderAction = {
      kind: 'button',
      label: importing ? '导入中…' : '导入宠物包',
      icon: 'import',
      disabled: importing,
      onClick: () => void importPet()
    };
    headerAction.set(action);
    return () => {
      headerAction.update((current) => current === action ? null : current);
    };
  });

  async function loadPets() {
    loading = true;
    pets = await window.pethopAdmin.listPets();
    loading = false;
  }

  onMount(() => {
    const removeChanged = window.pethopAdmin.onPetsChanged((value) => {
      pets = value;
      loading = false;
    });
    void loadPets();
    return removeChanged;
  });

  async function importPet() {
    importing = true;
    message = '';
    error = '';
    const result = await window.pethopAdmin.importPet();
    importing = false;
    if (result.canceled) return;
    if (!result.ok) {
      error = result.error || '宠物包导入失败';
      return;
    }
    if (result.pets) pets = result.pets;
    message = result.pet ? `已导入“${result.pet.name}”` : '宠物包已导入';
  }

  async function activate(pet: PetEntry) {
    pendingKey = pet.key;
    message = '';
    error = '';
    const result = await window.pethopAdmin.activatePet(pet.kind, pet.id);
    pendingKey = '';
    if (!result.ok) {
      error = result.error || '无法启用宠物';
      return;
    }
    if (result.pets) pets = result.pets;
    message = `已启用“${pet.name}”`;
  }

  async function removePet(pet: PetEntry) {
    if (!confirm(`确定删除已安装宠物“${pet.name}”吗？此操作会删除本地宠物包文件。`)) return;
    pendingKey = pet.key;
    message = '';
    error = '';
    const result = await window.pethopAdmin.removePet(pet.id);
    pendingKey = '';
    if (!result.ok) {
      error = result.error || '无法删除宠物';
      return;
    }
    if (result.pets) pets = result.pets;
    message = `已删除“${pet.name}”`;
  }
</script>

{#if loading}
  <div class="loading-state">正在读取宠物库…</div>
{:else}
  <section class="pet-section">
    <div class="section-heading">
      <h2>内置宠物</h2>
      <span>{builtInPets.length}</span>
    </div>
    <div class="pet-grid">
      {#each builtInPets as pet (pet.key)}
        <article
          class:selected={pet.selected}
          class="pet-card"
          onmouseenter={() => hoveredKey = pet.key}
          onmouseleave={() => hoveredKey = ''}
        >
          <a class="pet-card-preview" href={`#${petDetailPath(pet.key)}`}>
            <PetPreview {pet} playing={hoveredKey === pet.key} />
          </a>
          <div class="pet-card-copy">
            <div>
              <h3>{pet.name}</h3>
              <p>{pet.animations.length} 个动画 · v{pet.formatVersion}</p>
            </div>
            {#if pet.selected}
              <span class="button compact pet-state-action active">
                <CheckCircleIcon size={14} weight="fill" aria-hidden="true" />
                使用中
              </span>
            {:else}
              <button
                class="button compact pet-state-action"
                disabled={pendingKey === pet.key}
                onclick={() => void activate(pet)}
              >
                <CheckCircleIcon size={14} weight="bold" aria-hidden="true" />
                启用
              </button>
            {/if}
          </div>
        </article>
      {/each}
    </div>
  </section>

  <section class="pet-section">
    <div class="section-heading">
      <h2>已安装宠物</h2>
      <span>{installedPets.length}</span>
    </div>
    {#if installedPets.length === 0}
      <div class="empty-state large">
        尚未导入宠物包。支持 `.zip`、`.pet.json` 和普通 JSON manifest。
      </div>
    {:else}
      <div class="pet-grid">
        {#each installedPets as pet (pet.key)}
          <article
            class:selected={pet.selected}
            class:removable={pet.removable}
            class="pet-card"
            onmouseenter={() => hoveredKey = pet.key}
            onmouseleave={() => hoveredKey = ''}
          >
            {#if pet.removable}
              <button
                class="icon-button danger-text pet-card-delete"
                title="删除宠物包"
                aria-label={`删除${pet.name}`}
                disabled={pendingKey === pet.key}
                onclick={() => void removePet(pet)}
              >
                <TrashIcon size={16} weight="bold" aria-hidden="true" />
              </button>
            {/if}
            <a class="pet-card-preview" href={`#${petDetailPath(pet.key)}`}>
              <PetPreview {pet} playing={hoveredKey === pet.key} />
            </a>
            <div class="pet-card-copy">
              <div>
                <h3>{pet.name}</h3>
                <p>{pet.animations.length} 个动画 · {pet.kind === 'external' ? '外部' : '已安装'}</p>
              </div>
              <div class="card-actions">
                {#if pet.selected}
                  <span class="button compact pet-state-action active">
                    <CheckCircleIcon size={14} weight="fill" aria-hidden="true" />
                    使用中
                  </span>
                {:else}
                  <button
                    class="button compact pet-state-action"
                    disabled={pendingKey === pet.key}
                    onclick={() => void activate(pet)}
                  >
                    <CheckCircleIcon size={14} weight="bold" aria-hidden="true" />
                    启用
                  </button>
                {/if}
              </div>
            </div>
          </article>
        {/each}
      </div>
    {/if}
  </section>
{/if}

{#if message}<p class="toast success">{message}</p>{/if}
{#if error}<p class="toast error">{error}</p>{/if}

<script lang="ts">
  import CheckCircleIcon from 'phosphor-svelte/lib/CheckCircleIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
  import { onMount } from 'svelte';
  import PetPreview from '../components/PetPreview.svelte';
  import { headerAction, type HeaderAction } from '../lib/header-action';
  import { panelClient } from '../lib/panel-client';
  import { showToast } from '../lib/toast';
  import type { PetEntry } from '../types';

  let { onOpenPet = (_key: string) => {} }: { onOpenPet?: (key: string) => void } = $props();
  let pets = $state<PetEntry[]>([]);
  let loading = $state(true);
  let importing = $state(false);
  let dragActive = $state(false);
  let pendingKey = $state('');
  let hoveredKey = $state('');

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
    pets = await panelClient.listPets();
    loading = false;
  }

  onMount(() => {
    const removeChanged = panelClient.onPetsChanged((value) => {
      pets = value;
      loading = false;
    });
    void loadPets();
    return removeChanged;
  });

  async function importPet() {
    importing = true;
    const result = await panelClient.importPet();
    finishImport(result);
  }

  function finishImport(result: Awaited<ReturnType<typeof panelClient.importPet>>) {
    importing = false;
    if (result.canceled) return;
    if (!result.ok) {
      showToast(result.error || '宠物包导入失败', 'error');
      return;
    }
    if (result.pets) pets = result.pets;
    showToast('导入成功');
  }

  function supportedPetFile(file: File) {
    return file.name.toLowerCase().endsWith('.pethop');
  }

  function handleDragOver(event: DragEvent) {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    dragActive = true;
  }

  async function handleDrop(event: DragEvent) {
    event.preventDefault();
    dragActive = false;
    if (importing) return;
    const files = Array.from(event.dataTransfer?.files || []);
    if (files.length !== 1) {
      showToast('请一次拖入一个宠物包', 'error');
      return;
    }
    if (!supportedPetFile(files[0])) {
      showToast('仅支持 .pethop 宠物包', 'error');
      return;
    }
    importing = true;
    finishImport(await panelClient.importPetFile(files[0]));
  }

  async function activate(pet: PetEntry) {
    pendingKey = pet.key;
    const result = await panelClient.activatePet(pet.kind, pet.id);
    pendingKey = '';
    if (!result.ok) {
      showToast(result.error || '无法启用宠物', 'error');
      return;
    }
    if (result.pets) pets = result.pets;
    showToast(`已启用“${pet.name}”`);
  }

  async function removePet(pet: PetEntry) {
    if (!confirm(`确定删除已安装宠物“${pet.name}”吗？此操作会删除本地宠物包文件。`)) return;
    pendingKey = pet.key;
    const result = await panelClient.removePet(pet.id);
    pendingKey = '';
    if (!result.ok) {
      showToast(result.error || '无法删除宠物', 'error');
      return;
    }
    if (result.pets) pets = result.pets;
    showToast(`已删除“${pet.name}”`);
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
          <button
            class="pet-card-preview"
            type="button"
            onclick={() => onOpenPet(pet.key)}
            aria-label={`查看 ${pet.name} 的动作`}
          >
            <PetPreview {pet} playing={hoveredKey === pet.key} />
          </button>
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
    <button
      class="pet-package-dropzone"
      class:drag-active={dragActive}
      disabled={importing}
      onclick={() => void importPet()}
      ondragover={handleDragOver}
      ondragleave={() => dragActive = false}
      ondrop={(event) => void handleDrop(event)}
    >
      <strong>{dragActive ? '松开即可安装' : '拖入宠物包安装'}</strong>
      <span>仅支持 `.pethop` 宠物包</span>
    </button>
    {#if installedPets.length === 0}
      <div class="empty-state large">
        尚未安装宠物包。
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
            <button
              class="pet-card-preview"
              type="button"
              onclick={() => onOpenPet(pet.key)}
              aria-label={`查看 ${pet.name} 的动作`}
            >
              <PetPreview {pet} playing={hoveredKey === pet.key} />
            </button>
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

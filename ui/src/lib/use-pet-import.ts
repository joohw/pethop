import { useEffect, useRef, useState, type DragEvent } from 'react';
import { panelClient } from './panel-client';
import { showToast } from './toast';

export function usePetImport(enabled: boolean) {
  const [importing, setImporting] = useState(false);
  const [fileOver, setFileOver] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    if (!enabled) setFileOver(false);
  }, [enabled]);

  async function importPet(file?: File) {
    if (!enabled || busy.current) return;
    busy.current = true;
    setImporting(true);
    try {
      const result = file ? await panelClient.importPetFile(file) : await panelClient.importPet();
      if (!result.ok) {
        showToast(result.error || '宠物包导入失败', 'error');
      } else if (!('canceled' in result && result.canceled)) {
        showToast(result.duplicate ? '宠物已在列表中，无需重复导入' : '导入成功');
      }
    } catch {
      showToast('宠物包导入失败', 'error');
    } finally {
      busy.current = false;
      setImporting(false);
    }
  }

  const dropHandlers = enabled
    ? {
        onDragOver(event: DragEvent<HTMLElement>) {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = busy.current ? 'none' : 'copy';
          setFileOver(!busy.current);
        },
        onDragLeave(event: DragEvent<HTMLElement>) {
          const next = event.relatedTarget;
          if (!(next instanceof Node && event.currentTarget.contains(next))) setFileOver(false);
        },
        onDrop(event: DragEvent<HTMLElement>) {
          event.preventDefault();
          event.stopPropagation();
          setFileOver(false);
          const files = event.dataTransfer.files;
          if (files.length !== 1) return showToast('请一次拖入一个宠物包', 'error');
          if (!files[0].name.toLowerCase().endsWith('.pethop')) {
            return showToast('仅支持 .pethop 宠物包', 'error');
          }
          void importPet(files[0]);
        }
      }
    : {};

  return { importing, importPet, fileOver: enabled && fileOver, dropHandlers };
}

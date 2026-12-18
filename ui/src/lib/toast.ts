import { createStore } from './store';

type ToastKind = 'success' | 'error';

interface ToastMessage {
  id: number;
  kind: ToastKind;
  message: string;
}

const toastState = createStore<ToastMessage | null>(null);
let nextToastId = 0;
let dismissTimer: ReturnType<typeof setTimeout> | null = null;
let activeToast: ToastMessage | null = null;

export const toast = {
  getSnapshot: toastState.getSnapshot,
  subscribe: toastState.subscribe
};

export function showToast(message: string, kind: ToastKind = 'success') {
  const normalizedMessage = message.trim();
  if (!normalizedMessage) return;
  if (activeToast?.message === normalizedMessage && activeToast.kind === kind) return;

  if (dismissTimer) clearTimeout(dismissTimer);
  const nextToast = {
    id: ++nextToastId,
    kind,
    message: normalizedMessage
  };
  activeToast = nextToast;
  toastState.set(nextToast);
  dismissTimer = setTimeout(() => {
    if (activeToast?.id !== nextToast.id) return;
    activeToast = null;
    toastState.set(null);
    dismissTimer = null;
  }, 3200);
}

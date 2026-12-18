import { writable } from 'svelte/store';

export type HeaderAction =
  | {
      kind: 'button';
      label: string;
      icon?: 'import';
      disabled: boolean;
      onClick: () => void;
    }
  | {
      kind: 'switch';
      checked: boolean;
      disabled: boolean;
      title: string;
      onChange: (checked: boolean) => void;
    };

export const headerAction = writable<HeaderAction | null>(null);

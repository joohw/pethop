import type { NetworkStatus, PetEntry } from '../../src/client-contract';
export * from '../../src/client-contract';

export interface Result<T = undefined> {
  ok: boolean;
  error?: string;
  status?: NetworkStatus;
  pets?: PetEntry[];
  pet?: PetEntry;
  url?: string;
  displayName?: string;
  value?: T;
  canceled?: boolean;
}

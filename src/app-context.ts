import { createContext, useContext } from 'react';
import type { Bootstrap, GameProfile, Mod, Page } from './types';

export type ToastTone = 'neutral' | 'error' | 'success';

export interface ToastItem {
  id: number;
  title: string;
  detail?: string;
  tone: ToastTone;
}

export type ModalState =
  | { type: 'game'; profileId?: string }
  | { type: 'addMods' }
  | { type: 'modDetail'; modId: string }
  | {
      type: 'confirm';
      title: string;
      body: string;
      confirmLabel: string;
      tone?: 'danger' | 'default';
      onConfirm: () => Promise<void>;
    }
  | null;

export interface RunOptions<T> {
  successTitle?: string;
  successDetail?: string | ((result: T) => string);
  errorTitle?: string;
  onError?: (message: string) => void;
}

export interface AppModel {
  data: Bootstrap;
  language: import('../shared/i18n.js').LanguageCode;
  locale: string;
  t: (key: string, params?: Record<string, string | number>) => string;
  page: Page;
  setPage: (page: Page) => void;
  activeProfile: GameProfile | null;
  activeMods: Mod[];
  isRunning: (profileId: string) => boolean;
  modal: ModalState;
  setModal: (modal: ModalState) => void;
  toast: (title: string, detail?: string, tone?: ToastTone) => void;
  run: <T>(task: () => Promise<T>, options?: RunOptions<T>) => Promise<T | undefined>;
  refresh: () => Promise<void>;
  setActiveProfile: (profileId: string) => Promise<void>;
  toggleMod: (mod: Mod, enabled: boolean) => Promise<void>;
  cleanError: (error: unknown) => string;
}

export const AppContext = createContext<AppModel | null>(null);

export function useApp(): AppModel {
  const model = useContext(AppContext);
  if (!model) throw new Error('useApp must be called inside the Sytronic Runner app.');
  return model;
}

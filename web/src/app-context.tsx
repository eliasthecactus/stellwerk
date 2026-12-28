import { createContext, useContext } from 'react';
import type { Directory, Me, Meta, ModuleDef } from './api';
import type { Branding } from './branding';

export type AppState = { me: Me; meta: Meta; directory: Directory; orgName: string; branding: Branding };
export const AppCtx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(AppCtx);
  if (!v) throw new Error('App context missing');
  return v;
}

export function can(me: Me, perm: string): boolean {
  return (
    me.permissions.includes('*') || me.permissions.includes(perm) || me.permissions.includes(perm.split('.')[0] + '.*')
  );
}

// Kept per person in this browser, so the next one who signs in here does not get them: the conversation with the assistant, and record forms that were not saved.
export const askKey = (userId: string) => `stellwerk.ask:${userId}`;
export const draftKey = (userId: string, module: string, id: string) => `stellwerk:draft:${userId}:${module}:${id}`;
/** Signing out removes both, and what earlier versions kept without the name of a person. */
export function forgetKept(userId: string): void {
  try {
    sessionStorage.removeItem(askKey(userId));
    sessionStorage.removeItem('stellwerk.ask');
    for (const k of Object.keys(localStorage))
      if (k.startsWith(`stellwerk:draft:${userId}:`) || (k.startsWith('stellwerk:draft:') && k.split(':').length === 4))
        localStorage.removeItem(k);
  } catch {
    /* storage is off */
  }
}

export function useModule(key: string | undefined): ModuleDef | undefined {
  return useApp().meta.modules.find((m) => m.key === key);
}

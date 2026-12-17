import { createContext, useContext } from 'react';
import type { Directory, Me, Meta, ModuleDef } from './api';

export type AppState = { me: Me; meta: Meta; directory: Directory; orgName: string };
export const AppCtx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const v = useContext(AppCtx);
  if (!v) throw new Error('App context missing');
  return v;
}

export function can(me: Me, perm: string): boolean {
  return me.permissions.includes('*') || me.permissions.includes(perm) || me.permissions.includes(perm.split('.')[0] + '.*');
}

export function useModule(key: string | undefined): ModuleDef | undefined {
  return useApp().meta.modules.find((m) => m.key === key);
}

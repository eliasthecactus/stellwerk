import { ShieldCheck } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export type Branding = { accent: string; logo: string };
export const DEFAULT_ACCENT = '#4f46e5';

/**
 * Derives the whole brand scale from one colour and puts it on the page. Tailwind's brand utilities read these
 * variables, so every button, link and highlight follows without a rebuild.
 */
export function applyBranding(b: Branding | undefined): void {
  const root = document.documentElement.style;
  const steps = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900];
  if (!b?.accent || b.accent.toLowerCase() === DEFAULT_ACCENT) { steps.forEach((s) => root.removeProperty(`--color-brand-${s}`)); return; }
  const light: Record<number, number> = { 50: 7, 100: 14, 200: 28, 300: 48, 400: 70, 500: 88 };
  const dark: Record<number, number> = { 700: 86, 800: 70, 900: 56 };
  for (const s of steps) {
    root.setProperty(`--color-brand-${s}`, s === 600 ? b.accent : s < 600 ? `color-mix(in oklab, ${b.accent} ${light[s]}%, white)` : `color-mix(in oklab, ${b.accent} ${dark[s]}%, black)`);
  }
}

/** Branding for pages outside the signed-in app, read from the public sign-in configuration. */
export function usePublicBranding(): Branding | undefined {
  return useQuery({ queryKey: ['auth-config'], queryFn: () => api<{ branding: Branding }>('/api/auth/config'), staleTime: 60_000 }).data?.branding;
}

/** The organisation's logo, or the product mark when none was uploaded. */
export function Logo({ branding, size = 32 }: { branding?: Branding; size?: number }) {
  if (branding?.logo) return <img src={branding.logo} alt="" style={{ height: size, maxWidth: size * 4.5 }} className="object-contain" />;
  return <span style={{ width: size, height: size, borderRadius: size * 0.28 }} className="flex shrink-0 items-center justify-center bg-brand-600 text-white"><ShieldCheck style={{ width: size * 0.62, height: size * 0.62 }} /></span>;
}

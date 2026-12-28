import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

/** `logoDark` is optional: without it the light logo is used on dark backgrounds too. */
export type Branding = { name: string; accent: string; logo: string; logoDark: string };
export const DEFAULT_ACCENT = '#4f46e5';
export const DEFAULT_NAME = 'Stellwerk';

/** The product name shown in the interface: the one set under Branding, or Stellwerk. */
export const productName = (b?: Partial<Branding>) => b?.name?.trim() || DEFAULT_NAME;

/**
 * Derives the whole brand scale from one colour and puts it on the page. Tailwind's brand utilities read these
 * variables, so every button, link and highlight follows without a rebuild.
 */
export function applyBranding(b: Partial<Branding> | undefined): void {
  if (b && 'name' in b) document.title = productName(b);
  const root = document.documentElement.style;
  const steps = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900];
  if (!b?.accent || b.accent.toLowerCase() === DEFAULT_ACCENT) {
    steps.forEach((s) => root.removeProperty(`--color-brand-${s}`));
    return;
  }
  const light: Record<number, number> = { 50: 7, 100: 14, 200: 28, 300: 48, 400: 70, 500: 88 };
  const dark: Record<number, number> = { 700: 86, 800: 70, 900: 56 };
  for (const s of steps) {
    root.setProperty(
      `--color-brand-${s}`,
      s === 600
        ? b.accent
        : s < 600
          ? `color-mix(in oklab, ${b.accent} ${light[s]}%, white)`
          : `color-mix(in oklab, ${b.accent} ${dark[s]}%, black)`,
    );
  }
}

/** Branding for pages outside the signed-in app, read from the public sign-in configuration. */
export function usePublicBranding(): Branding | undefined {
  return useQuery({
    queryKey: ['auth-config'],
    queryFn: () => api<{ branding: Branding }>('/api/auth/config'),
    staleTime: 60_000,
  }).data?.branding;
}

/** Follows the theme switch, which toggles the `dark` class on the root element. */
export function useDarkMode(): boolean {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const obs = new MutationObserver(() => setDark(document.documentElement.classList.contains('dark')));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

/** The logo for the current theme. `light` forces the light one, for surfaces that are always white. */
export function logoFor(b: Partial<Branding> | undefined, dark: boolean): string {
  return (dark && b?.logoDark) || b?.logo || '';
}

/** The organisation's logo, or the product mark when none was uploaded. */
export function Logo({
  branding,
  size = 32,
  theme = 'auto',
}: {
  branding?: Partial<Branding>;
  size?: number;
  theme?: 'auto' | 'light';
}) {
  const dark = useDarkMode();
  const src = logoFor(branding, theme === 'auto' && dark);
  if (src) return <img src={src} alt="" style={{ height: size, maxWidth: size * 4.5 }} className="object-contain" />;
  return (
    <span
      style={{ width: size, height: size, borderRadius: size * 0.28 }}
      className="flex shrink-0 items-center justify-center bg-brand-600 text-white"
    >
      <ShieldCheck style={{ width: size * 0.62, height: size * 0.62 }} />
    </span>
  );
}

/**
 * Draws an image as PNG, at most `maxSide` pixels on its longest side. Mail clients and PowerPoint do not show
 * SVG or WebP, so logos are converted in the browser before they go there.
 */
export async function toPngDataUrl(
  src: string,
  opts: { maxSide?: number; height?: number; maxWidth?: number } = {},
): Promise<{ url: string; w: number; h: number } | null> {
  try {
    const img = new Image();
    await new Promise<void>((ok, fail) => {
      img.onload = () => ok();
      img.onerror = () => fail(new Error('image'));
      img.src = src;
    });
    const w = img.naturalWidth || 600,
      h = img.naturalHeight || 200;
    const k =
      (opts.height
        ? Math.min(opts.height / h, (opts.maxWidth ?? Infinity) / w)
        : Math.min(2, (opts.maxSide ?? 1600) / Math.max(w, h))) || 1;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return { url: c.toDataURL('image/png'), w, h };
  } catch {
    return null;
  }
}

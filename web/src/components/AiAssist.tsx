import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Check, Sparkles, X } from 'lucide-react';
import { api, errorText, type Label } from '../api';
import { t } from '../i18n';
import { Button, cx } from './ui';

export type Integrations = {
  /** `context`: records may be sent to the provider. `chat`: the chat is set up and switched on for this person. */
  ai: { enabled: boolean; actions: string[]; context: boolean; chat: boolean };
  d3: IntegrationInfo;
  topdesk: IntegrationInfo;
  tenable?: IntegrationInfo;
};
export type IntegrationInfo = { enabled: boolean; label: string; kinds: { key: string; label: Label }[] };

export function useIntegrations(): Integrations | undefined {
  return useQuery({
    queryKey: ['integrations'],
    queryFn: () => api<Integrations>('/api/integrations'),
    staleTime: 60_000,
  }).data;
}

/** What the server needs to gather context: the record the text belongs to and the unsaved values of the form. */
export type AiContext = {
  module?: string;
  recordId?: string;
  field?: string;
  fieldLabel?: string;
  draft?: { title?: string; status?: string; data?: Record<string, unknown> };
};

const ACTIONS: [string, string][] = [
  ['rewrite', 'Improve wording'],
  ['expand', 'Expand'],
  ['shorten', 'Shorten'],
  ['proofread', 'Fix spelling and grammar'],
  ['formal', 'More formal'],
  ['simplify', 'Plain language'],
  ['translate_de', 'Translate to German'],
  ['translate_en', 'Translate to English'],
];

/**
 * Wraps a text area with an assistant menu. The answer is shown as a suggestion below the field,
 * and nothing changes until the person accepts it.
 */
export function AiAssist({
  value,
  onChange,
  context,
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  context: AiContext;
  children: ReactNode;
}) {
  const integrations = useIntegrations();
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState('');
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const run = useMutation({
    mutationFn: (v: { action: string; instruction?: string }) =>
      api<{ text: string }>('/api/ai/assist', { body: { ...v, text: value ?? '', ...context } }),
    onSuccess: (r) => setSuggestion(r.text),
  });
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  if (!integrations?.ai.enabled) return <>{children}</>;
  const start = (action: string, instruction?: string) => {
    setOpen(false);
    setSuggestion(null);
    run.mutate({ action, instruction });
  };
  const empty = !(value ?? '').trim();
  const item =
    'block w-full px-3 py-1.5 text-left text-sm hover:bg-zinc-100 disabled:opacity-40 disabled:hover:bg-transparent dark:hover:bg-zinc-800';
  return (
    <div>
      <div className="relative">
        {children}
        <div ref={box} className="absolute top-1.5 right-1.5">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            disabled={run.isPending}
            onClick={() => setOpen(!open)}
            title={t('AI assistant')}
            className={cx(
              'flex items-center gap-1 rounded-md border bg-white/90 px-1.5 py-1 text-xs text-zinc-600 shadow-xs backdrop-blur hover:text-brand-700 dark:bg-zinc-900/90 dark:text-zinc-300',
              run.isPending && 'animate-pulse',
            )}
          >
            <Sparkles className="size-3.5" />
            {run.isPending ? t('Working…') : 'AI'}
          </button>
          {open && (
            <div
              role="menu"
              className="absolute right-0 z-20 mt-1 w-64 rounded-lg border bg-white py-1 shadow-lg dark:bg-zinc-900"
            >
              <button type="button" role="menuitem" className={item} onClick={() => start('draft')}>
                {t(empty ? 'Write a draft from the record' : 'Draft from these notes')}
              </button>
              <div className="my-1 border-t" />
              {ACTIONS.map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="menuitem"
                  className={item}
                  disabled={empty}
                  onClick={() => start(k)}
                >
                  {t(label)}
                </button>
              ))}
              <div className="my-1 border-t" />
              <div className="flex gap-1.5 px-2 py-1.5">
                <input
                  className="input h-8 text-xs"
                  placeholder={t('Tell the assistant what to do…')}
                  value={custom}
                  onChange={(e) => setCustom(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (custom.trim()) start('custom', custom.trim());
                    }
                  }}
                />
                <Button size="sm" disabled={!custom.trim()} onClick={() => start('custom', custom.trim())}>
                  {t('Go')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
      {run.isError && <p className="mt-1.5 text-xs text-red-600">{errorText(run.error)}</p>}
      {suggestion !== null && (
        <div className="mt-2 rounded-lg border border-brand-200 bg-brand-50/60 p-3 dark:border-brand-500/30 dark:bg-brand-500/10">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-brand-700 dark:text-brand-300">
            <Sparkles className="size-3.5" />
            {t('Suggestion')}
          </div>
          <p className="max-h-72 overflow-y-auto text-sm whitespace-pre-wrap">{suggestion}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary"
              icon={<Check className="size-3.5" />}
              onClick={() => {
                onChange(suggestion);
                setSuggestion(null);
              }}
            >
              {t('Replace text')}
            </Button>
            {!empty && (
              <Button
                size="sm"
                onClick={() => {
                  onChange(`${value.trimEnd()}\n\n${suggestion}`);
                  setSuggestion(null);
                }}
              >
                {t('Insert below')}
              </Button>
            )}
            <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => setSuggestion(null)}>
              {t('Discard')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

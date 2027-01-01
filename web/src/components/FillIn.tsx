import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ModuleDef, type Rec } from '../api';
import type { PeopleFound } from '../../../server/src/shared';
import { L, t } from '../i18n';
import {
  answerWith,
  asksForPerson,
  choicesFor,
  fillGaps,
  gapLines,
  type Gap,
  type PersonChoice,
} from '../placeholders';
import { Button, Modal, cx, useToast } from './ui';

/**
 * What a template leaves open, line by line as in the document, with something to type into in the place of each gap.
 * Where a person is asked for, the people of Stellwerk and of Microsoft 365 are searched, with their numbers.
 */
export function FillInModal({
  rec,
  mod,
  onClose,
}: {
  rec: Rec & { version: number };
  mod: ModuleDef;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  // The document as it was when the dialog opened: the gaps are counted in it.
  const [base] = useState(rec);
  const [answers, setAnswers] = useState<Record<string, Record<number, string>>>({});
  const lines = gapLines([
    ['title', base.title],
    ...mod.fields.map((f) => [f.key, base.data[f.key]] as [string, unknown]),
  ]);
  const given = Object.entries(answers).filter(([, a]) => Object.values(a).some((v) => v.trim()));
  const save = useMutation({
    mutationFn: () => {
      const filled = Object.fromEntries(
        given.map(([key, a]) => [key, fillGaps(String(key === 'title' ? base.title : base.data[key]), a)]),
      );
      const { title, ...data } = filled;
      return api<Rec>(`/api/records/${base.module}/${base.id}`, {
        method: 'PATCH',
        body: { ...(title !== undefined && { title }), data, base_version: base.version },
      });
    },
    onSuccess: () => {
      onClose();
      void qc.invalidateQueries();
      toast.ok(t('Saved'));
    },
    onError: toast.error,
  });
  return (
    <Modal
      wide
      title={`${t('Fill in')}: ${base.title}`}
      onClose={onClose}
      confirmClose={given.length > 0 && t('Discard your changes?')}
      footer={
        <>
          <Button onClick={onClose}>{t('Later')}</Button>
          <Button variant="primary" disabled={!given.length} loading={save.isPending} onClick={() => save.mutate()}>
            {t('Save')}
          </Button>
        </>
      }
    >
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        {t(
          'Type into the gaps. Where a person is asked for, type part of a name and choose somebody: name and number are filled in. What you leave empty stays open for later.',
        )}
      </p>
      {lines.map((line, i) => {
        const field = mod.fields.find((f) => f.key === line.field);
        return (
          <div key={i}>
            {line.field !== lines[i - 1]?.field && (
              <h3 className="mt-6 mb-1 text-sm font-semibold">
                {line.field === 'title' ? t('Title') : L(field?.label)}
              </h3>
            )}
            <div className="border-b border-zinc-100 py-1.5 text-sm leading-6 last:border-0 dark:border-zinc-800">
              {line.parts.map((part, n) => {
                if (typeof part === 'string') return <span key={n}>{part}</span>;
                const before = line.parts[n - 1];
                return (
                  <GapInput
                    key={n}
                    gap={part}
                    before={typeof before === 'string' ? before.replace(/^[\s,.;:]+|[\s,.;:]+$/g, '') : ''}
                    value={answers[part.field]?.[part.at] ?? ''}
                    onChange={(v) => setAnswers((a) => ({ ...a, [part.field]: { ...a[part.field], [part.at]: v } }))}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </Modal>
  );
}

const keyOf = (c: PersonChoice) => `${c.person.email} ${c.phone?.number ?? ''}`;

/** One gap in a line. What is typed counts as it is; the list under it only offers people. */
function GapInput({
  gap,
  before,
  value,
  onChange,
}: {
  gap: Gap;
  before: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const person = asksForPerson(gap.asks);
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState(false);
  // By who it is and not by the place in the list: a later answer may put somebody else there.
  const [marked, setMarked] = useState<string | null>(null);
  useEffect(() => {
    const id = setTimeout(() => setTerm(open ? value.trim() : ''), 300);
    return () => clearTimeout(id);
  }, [value, open]);
  const found = useQuery({
    queryKey: ['people', 'phones', term],
    enabled: person && term.length >= 2,
    staleTime: 60_000,
    retry: false,
    queryFn: () => api<PeopleFound>(`/api/people/search?phones=true&q=${encodeURIComponent(term)}`),
  });
  const shown = person && open && term.length >= 2;
  const choices = shown ? choicesFor(gap.asks, found.data?.items ?? []) : [];
  const active = choices.findIndex((c) => keyOf(c) === marked);
  // The list may open below the part of the dialog that is in view.
  useEffect(() => {
    if (shown) list.current?.scrollIntoView({ block: 'nearest' });
  }, [shown, found.data]);
  const choose = (c: PersonChoice) => {
    onChange(answerWith(gap.asks, c));
    setOpen(false);
    setTerm('');
    setMarked(null);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!shown) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const last = choices.length - 1;
      const next = e.key === 'ArrowDown' ? (active < last ? active + 1 : 0) : active > 0 ? active - 1 : last;
      if (choices[next]) setMarked(keyOf(choices[next]));
    } else if (e.key === 'Enter' && choices[active]) {
      e.preventDefault();
      choose(choices[active]);
    } else if (e.key === 'Escape') {
      // Closes the list and not the dialog around it.
      e.stopPropagation();
      setOpen(false);
    }
  };
  return (
    <span className={cx('relative my-1 inline-block w-full align-middle sm:mx-1', person ? 'sm:w-80' : 'sm:w-64')}>
      <input
        className="input"
        placeholder={gap.asks}
        aria-label={before ? `${before} (${gap.asks})` : gap.asks}
        value={value}
        autoComplete="off"
        maxLength={500}
        {...(person && {
          role: 'combobox',
          'aria-expanded': shown,
          'aria-controls': shown ? listId : undefined,
          'aria-autocomplete': 'list' as const,
          'aria-activedescendant': choices[active] ? `${listId}-${active}` : undefined,
        })}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setMarked(null);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      />
      {shown && (
        <div
          ref={list}
          className="absolute top-full left-0 z-10 mt-1 w-full rounded-lg border border-zinc-200 bg-white text-sm leading-normal shadow-lg sm:w-[28rem] dark:border-zinc-700 dark:bg-zinc-900"
          // A click must not take the focus from the field before it arrives.
          onMouseDown={(e) => e.preventDefault()}
        >
          <div role="listbox" id={listId} aria-label={t('People')} className="max-h-64 overflow-y-auto">
            {choices.map((c, i) => (
              <div
                key={keyOf(c)}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onClick={() => choose(c)}
                className={cx(
                  'flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-zinc-50 dark:hover:bg-zinc-800',
                  i === active && 'bg-zinc-100 dark:bg-zinc-800',
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{c.person.name || c.person.email}</span>
                  <span className="block truncate text-xs text-zinc-600 dark:text-zinc-400">{c.person.email}</span>
                </span>
                <span className="shrink-0 text-right">
                  {c.phone ? (
                    <>
                      <span className="block">{c.phone.number}</span>
                      <span className="block text-xs text-zinc-600 dark:text-zinc-400">
                        {t(c.phone.kind === 'mobile' ? 'Mobile' : 'Office')}
                      </span>
                    </>
                  ) : (
                    answerWith(gap.asks, c).includes('[[') && (
                      <span className="text-xs text-zinc-600 dark:text-zinc-400">{t('no number')}</span>
                    )
                  )}
                </span>
              </div>
            ))}
          </div>
          {!choices.length && (
            <p role="status" className="px-3 py-2 text-zinc-500 dark:text-zinc-400">
              {found.isLoading
                ? t('Searching…')
                : found.isError
                  ? found.error.message
                  : t('Nobody found. What you typed stays as it is.')}
            </p>
          )}
          {found.data?.note && (
            <p className="border-t border-zinc-200 px-3 py-2 text-xs text-amber-700 dark:border-zinc-700 dark:text-amber-400">
              Microsoft 365: {found.data.note}
            </p>
          )}
        </div>
      )}
    </span>
  );
}

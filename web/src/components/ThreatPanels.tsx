import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ShieldCheck } from 'lucide-react';
import { api, type Rec, type RecOf } from '../api';
import { t } from '../i18n';
import { Badge, Button, Card, Modal, cx, useToast } from './ui';

type Linked = {
  id: string;
  ref: string;
  title: string;
  kind: 'threat' | 'weakness';
  code: string | null;
  relation: string;
};
type Suggestion = { id: string; ref: string; title: string; controlId: string; from: string[]; linked: boolean };
type Suggestions = { threats: Linked[]; suggestions: Suggestion[] };

/**
 * The threats and weaknesses a risk is built from, picked from the catalogue, and the controls they usually call for.
 * A threat is linked with "threatens", a weakness with "related"; chosen controls are linked with "mitigates".
 */
export function ThreatsCard({ rec, editable }: { rec: Rec; editable: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({
    queryKey: ['control-suggestions', rec.id, rec.updated_at],
    queryFn: () => api<Suggestions>(`/api/risks/${rec.id}/control-suggestions`),
  });
  const [picking, setPicking] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['record'] });
    void qc.invalidateQueries({ queryKey: ['control-suggestions'] });
    void qc.invalidateQueries({ queryKey: ['checks'] });
  };
  const apply = useMutation({
    mutationFn: () =>
      api<Suggestions & { added: number }>(`/api/risks/${rec.id}/control-suggestions`, { body: { controls: chosen } }),
    onSuccess: (r) => {
      setChosen([]);
      refresh();
      toast.ok(`${r.added} ${t('controls linked')}`);
    },
    onError: toast.error,
  });
  if (!data) return null;
  const open = data.suggestions.filter((s) => !s.linked);
  return (
    <Card
      title={t('Threats and weaknesses')}
      pad={false}
      actions={
        editable && (
          <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setPicking(true)}>
            {t('From the catalogue')}
          </Button>
        )
      }
    >
      {data.threats.length === 0 ? (
        <p className="p-5 text-sm text-zinc-500 dark:text-zinc-400">
          {t(
            'No threat or weakness from the catalogue is linked. Pick the ones this risk is built from: they suggest the controls that usually counter them.',
          )}
        </p>
      ) : (
        <ul className="divide-y">
          {data.threats.map((x) => (
            <li key={x.id} className="flex items-center gap-2 px-5 py-2.5 text-sm">
              <Badge color={x.kind === 'threat' ? 'red' : 'amber'}>
                {t(x.kind === 'threat' ? 'Threat' : 'Weakness')}
              </Badge>
              {x.code && <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">{x.code}</span>}
              <Link
                to={`/m/threats/${x.id}`}
                className="min-w-0 flex-1 truncate hover:text-brand-600 dark:hover:text-brand-400"
              >
                {x.title}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data.suggestions.length > 0 && (
        <div className="border-t px-5 py-4">
          <div className="label mb-2 flex items-center gap-1.5">
            <ShieldCheck className="size-3.5" />
            {t('Suggested controls')}
          </div>
          <ul className="space-y-1.5">
            {data.suggestions.map((s) => (
              <li key={s.id} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  aria-label={s.title}
                  disabled={s.linked || !editable}
                  checked={s.linked || chosen.includes(s.id)}
                  onChange={(e) => setChosen(e.target.checked ? [...chosen, s.id] : chosen.filter((c) => c !== s.id))}
                />
                <span className="min-w-0 flex-1">
                  <Link
                    to={`/m/controls/${s.id}`}
                    className={cx(
                      'hover:text-brand-600 dark:hover:text-brand-400',
                      s.linked && 'text-zinc-500 dark:text-zinc-400',
                    )}
                  >
                    {s.title}
                  </Link>
                  <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                    {s.linked ? t('Linked') : `${t('From')} ${s.from.join(', ')}`}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {editable && open.length > 0 && (
            <div className="mt-3 flex gap-2">
              <Button
                size="sm"
                variant="primary"
                disabled={!chosen.length}
                loading={apply.isPending}
                onClick={() => apply.mutate()}
              >
                {t('Link chosen controls')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setChosen(open.map((s) => s.id))}>
                {t('Choose all')}
              </Button>
            </div>
          )}
        </div>
      )}
      {picking && (
        <CatalogueModal
          rec={rec}
          linked={new Set(data.threats.map((x) => x.id))}
          onClose={() => setPicking(false)}
          onLinked={refresh}
        />
      )}
    </Card>
  );
}

function CatalogueModal({
  rec,
  linked,
  onClose,
  onLinked,
}: {
  rec: Rec;
  linked: Set<string>;
  onClose: () => void;
  onLinked: () => void;
}) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<'threat' | 'weakness'>('threat');
  const { data } = useQuery({
    queryKey: ['threat-catalogue'],
    queryFn: () =>
      api<{ items: RecOf<{ code: string; description: string }>[] }>('/api/records/threats?limit=500&open=1'),
  });
  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.items ?? []).filter(
      (x) =>
        x.data.kind === kind &&
        (!s || `${x.data.code ?? ''} ${x.title} ${x.data.description ?? ''}`.toLowerCase().includes(s)),
    );
  }, [data, q, kind]);
  const link = useMutation({
    // A threat threatens the risk; a weakness is related to it.
    mutationFn: (x: Rec) =>
      api('/api/links', {
        body:
          x.data.kind === 'threat'
            ? { a: x.id, b: rec.id, relation: 'threatens' }
            : { a: rec.id, b: x.id, relation: 'related' },
      }),
    onSuccess: () => {
      onLinked();
      toast.ok(t('Linked'));
    },
    onError: toast.error,
  });
  return (
    <Modal wide title={`${t('Threats and weaknesses')}: ${rec.ref}`} onClose={onClose}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(['threat', 'weakness'] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setKind(k)}
            className={cx(
              'rounded-lg px-3 py-1.5 text-sm',
              kind === k ? 'bg-zinc-200 font-medium dark:bg-zinc-700' : 'text-zinc-500 dark:text-zinc-400',
            )}
          >
            {t(k === 'threat' ? 'Threats' : 'Weaknesses')}
          </button>
        ))}
        <input
          className="input ml-auto w-64"
          autoFocus
          placeholder={t('Search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      {data?.items.length === 0 && (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {t('The catalogue is empty. Take the threats and weaknesses you need from the templates.')}{' '}
          <Link className="text-brand-600 underline dark:text-brand-400" to="/templates?register=threats">
            {t('Templates')}
          </Link>
        </p>
      )}
      <ul className={cx('max-h-[55vh] divide-y overflow-y-auto rounded-lg border', !items.length && 'hidden')}>
        {items.map((x) => (
          <li key={x.id} className="flex items-start gap-3 px-3 py-2 text-sm">
            <span className="w-14 shrink-0 font-mono text-xs text-zinc-500 dark:text-zinc-400">{x.data.code}</span>
            <span className="min-w-0 flex-1">
              <span className="font-medium">{x.title}</span>
              {x.data.description && (
                <span className="block text-xs text-zinc-500 dark:text-zinc-400">{x.data.description}</span>
              )}
            </span>
            {linked.has(x.id) ? (
              <span className="text-xs text-zinc-500 dark:text-zinc-400">{t('Linked')}</span>
            ) : (
              <Button size="sm" loading={link.isPending && link.variables?.id === x.id} onClick={() => link.mutate(x)}>
                {t('Link')}
              </Button>
            )}
          </li>
        ))}
        {data && items.length === 0 && (
          <li className="px-3 py-4 text-sm text-zinc-500 dark:text-zinc-400">{t('Nothing found.')}</li>
        )}
      </ul>
    </Modal>
  );
}

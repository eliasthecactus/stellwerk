import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus } from 'lucide-react';
import { api, recOf, type Rec } from '../api';
import type { RecoveryVerdict } from '../../../server/src/shared';
import { L, t, fmtDate } from '../i18n';
import { can, useApp } from '../app-context';
import { Badge, Button, Card, FormRow, Modal, useToast } from './ui';

type Verdict = RecoveryVerdict;
type Readiness = {
  verdict: Verdict;
  target: { rto: number | null; rpo: number | null };
  short: string[];
  plans: {
    id: string;
    ref: string;
    title: string;
    status: string;
    inForce: boolean;
    designedRto: number | null;
    designedRpo: number | null;
    lastExercised: string | null;
  }[];
  last: {
    id: string;
    ref: string;
    title: string;
    plan: string;
    heldOn: string;
    kind: string | null;
    result: string | null;
    rto: number | null;
    rpo: number | null;
  } | null;
};
type Exercise = {
  id: string;
  ref: string;
  title: string;
  status: string;
  kind: string | null;
  planned_for: string | null;
  held_on: string | null;
  result: string | null;
  achieved_rto_hours: number | null;
  achieved_rpo_hours: number | null;
};

export const VERDICT: Record<Verdict, [string, string, string]> = {
  proven: [
    'green',
    'Proven',
    "The last exercise of an approved plan met the RTO and RPO, and it is within the plan's exercise cycle.",
  ],
  not_met: [
    'red',
    'Not met',
    'The last exercise that measured the recovery took longer than the RTO, lost more data than the RPO allows, or failed.',
  ],
  outdated: ['amber', 'Outdated', "The recovery was proven, but the exercise is older than the plan's exercise cycle."],
  untested: ['gray', 'Untested', 'An approved plan covers the process, but no exercise has measured the recovery yet.'],
  no_plan: ['slate', 'No plan', 'No approved continuity plan covers the process. Link one with the relation "covers".'],
};
const RESULT: Record<string, string> = { passed: 'green', partly: 'amber', failed: 'red' };
const hours = (n: number | null) => (n === null ? '—' : `${n} h`);

const refresh = (qc: ReturnType<typeof useQueryClient>) => {
  void qc.invalidateQueries({ queryKey: ['record'] });
  void qc.invalidateQueries({ queryKey: ['records'] });
  void qc.invalidateQueries({ queryKey: ['checks'] });
};

/** The label of an option of a field, for values the server sends as keys. */
function useOption(module: string, field: string) {
  const { meta } = useApp();
  const f = meta.modules.find((m) => m.key === module)?.fields.find((x) => x.key === field);
  return {
    options: f?.options ?? [],
    label: (v: string | null) => (v ? L(f?.options?.find((o) => o.value === v)?.label) || v : '—'),
  };
}

/** On a BIA: whether the recovery objectives are proven, by which plans and which exercise. */
export function RecoveryReadinessCard({ rec }: { rec: Rec }) {
  const kind = useOption('bc_exercises', 'kind');
  const { data } = useQuery({
    queryKey: ['record', 'readiness', rec.id, rec.updated_at],
    queryFn: () => api<Readiness>(`/api/bia/${rec.id}/readiness`),
  });
  if (!data) return null;
  const [color, text, help] = VERDICT[data.verdict];
  return (
    <Card title={t('Recovery readiness')}>
      <div className="space-y-3 text-sm">
        <div className="flex items-center gap-2">
          <Badge color={color}>{t(text)}</Badge>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            {t('Target')}: RTO {hours(data.target.rto)}, RPO {hours(data.target.rpo)}
          </span>
        </div>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">{t(help)}</p>
        {data.last && (
          <div className="rounded-lg border px-3 py-2">
            <div className="text-xs text-zinc-500 dark:text-zinc-400">
              {t('Last measured')}: {fmtDate(data.last.heldOn)} · {kind.label(data.last.kind)} · {data.last.plan}
            </div>
            <Link to={`/m/bc_exercises/${data.last.id}`} className="block truncate hover:text-brand-600">
              {data.last.title}
            </Link>
            <div className="mt-1 text-xs tabular-nums">
              {t('Achieved')}: RTO {hours(data.last.rto)}, RPO {hours(data.last.rpo)}
            </div>
          </div>
        )}
        {data.plans.length > 0 && (
          <ul className="divide-y border-t">
            {data.plans.map((p) => (
              <li key={p.id} className="py-2">
                <Link to={`/m/bc_plans/${p.id}`} className="block hover:text-brand-600">
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="font-mono">{p.ref}</span> · {t('designed for')} RTO {hours(p.designedRto)}
                    {p.lastExercised ? ` · ${t('exercised')} ${fmtDate(p.lastExercised)}` : ''}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate">{p.title}</span>
                    {!p.inForce ? (
                      <Badge color="gray">{t('not approved')}</Badge>
                    ) : (
                      data.short.includes(p.ref) && <Badge color="red">{t('too slow')}</Badge>
                    )}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

/** On a continuity plan: its exercises, newest first, and recording or planning the next one. */
export function PlanExercisesCard({ rec: given }: { rec: Rec }) {
  const rec = recOf<{ last_exercised: string; next_exercise: string }>(given);
  const { me } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const kind = useOption('bc_exercises', 'kind');
  const result = useOption('bc_exercises', 'result');
  const [open, setOpen] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const blank = {
    title: '',
    held: true,
    kind: 'tabletop',
    date: today,
    rto: '',
    rpo: '',
    result: 'passed',
    lessons: '',
  };
  const [f, setF] = useState(blank);
  const { data } = useQuery({
    queryKey: ['record', 'plan-exercises', rec.id, rec.updated_at],
    queryFn: () => api<Exercise[]>(`/api/bc_plans/${rec.id}/exercises`),
  });
  const save = useMutation({
    mutationFn: () => {
      const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
      const data: Record<string, unknown> = {
        kind: f.kind,
        ...(f.held
          ? {
              held_on: f.date,
              achieved_rto_hours: num(f.rto),
              achieved_rpo_hours: num(f.rpo),
              result: f.result,
              lessons: f.lessons || undefined,
            }
          : { planned_for: f.date }),
      };
      return api<Rec>(`/api/bc_plans/${rec.id}/exercises`, {
        body: {
          title: f.title.trim() || `${kind.label(f.kind)} ${rec.title}`,
          status: f.held ? 'held' : 'planned',
          data,
        },
      });
    },
    onSuccess: () => {
      refresh(qc);
      setOpen(false);
      setF(blank);
      toast.ok(t('Saved'));
    },
    onError: toast.error,
  });
  if (!data) return null;
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const badNumber = [f.rto, f.rpo].some((s) => s.trim() !== '' && !(Number(s) >= 0));
  return (
    <Card
      title={t('Exercises')}
      actions={
        can(me, 'bc_exercises.create') && (
          <Button size="sm" variant="ghost" icon={<CalendarPlus className="size-3.5" />} onClick={() => setOpen(true)}>
            {t('Record an exercise')}
          </Button>
        )
      }
    >
      <div className="space-y-3 text-sm">
        <div className="flex gap-4 text-xs text-zinc-500 dark:text-zinc-400">
          <span>
            {t('Last exercised')}: {fmtDate(rec.data.last_exercised) || '—'}
          </span>
          <span
            className={
              rec.data.next_exercise && rec.data.next_exercise < today
                ? 'font-medium text-red-600 dark:text-red-400'
                : ''
            }
          >
            {t('Next exercise')}: {fmtDate(rec.data.next_exercise) || '—'}
          </span>
        </div>
        {data.length === 0 ? (
          <p className="text-zinc-500 dark:text-zinc-400">
            {t('No exercise yet. An approved plan that was never exercised proves nothing.')}
          </p>
        ) : (
          <ul className="divide-y border-t">
            {data.map((x) => (
              <li key={x.id} className="py-2">
                <Link to={`/m/bc_exercises/${x.id}`} className="block hover:text-brand-600">
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">
                    <span className="font-mono">{x.ref}</span> · {kind.label(x.kind)} ·{' '}
                    {x.status === 'held'
                      ? fmtDate(x.held_on)
                      : x.status === 'planned'
                        ? `${t('planned for')} ${fmtDate(x.planned_for)}`
                        : t('cancelled')}
                    {x.achieved_rto_hours !== null && ` · RTO ${hours(x.achieved_rto_hours)}`}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate">{x.title}</span>
                    {x.result && <Badge color={RESULT[x.result]}>{result.label(x.result)}</Badge>}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      {open && (
        <Modal
          title={`${t('Record an exercise')}: ${rec.ref}`}
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button onClick={() => setOpen(false)}>{t('Cancel')}</Button>
              <Button
                variant="primary"
                disabled={badNumber || !f.date}
                loading={save.isPending}
                onClick={() => save.mutate()}
              >
                {t('Save')}
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-sm">
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={f.held ? 'primary' : 'secondary'}
                onClick={() => setF({ ...f, held: true, date: today })}
              >
                {t('Held')}
              </Button>
              <Button
                size="sm"
                variant={!f.held ? 'primary' : 'secondary'}
                onClick={() => setF({ ...f, held: false, date: '' })}
              >
                {t('Planned')}
              </Button>
            </div>
            <FormRow label={t('Title')}>
              <input
                className="input"
                value={f.title}
                placeholder={`${kind.label(f.kind)} ${rec.title}`}
                onChange={set('title')}
              />
            </FormRow>
            <div className="grid grid-cols-2 gap-3">
              <FormRow label={t('Kind')}>
                <select className="input" value={f.kind} onChange={set('kind')}>
                  {kind.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {L(o.label)}
                    </option>
                  ))}
                </select>
              </FormRow>
              <FormRow label={f.held ? t('Held on') : t('Planned for')} required>
                <input
                  type="date"
                  className="input"
                  value={f.date}
                  max={f.held ? today : undefined}
                  onChange={set('date')}
                />
              </FormRow>
            </div>
            {f.held && (
              <>
                <div className="grid grid-cols-3 gap-3">
                  <FormRow label={t('Achieved RTO (hours)')}>
                    <input className="input" inputMode="decimal" value={f.rto} onChange={set('rto')} />
                  </FormRow>
                  <FormRow label={t('Achieved RPO (hours)')}>
                    <input className="input" inputMode="decimal" value={f.rpo} onChange={set('rpo')} />
                  </FormRow>
                  <FormRow label={t('Result')}>
                    <select className="input" value={f.result} onChange={set('result')}>
                      {result.options.map((o) => (
                        <option key={o.value} value={o.value}>
                          {L(o.label)}
                        </option>
                      ))}
                    </select>
                  </FormRow>
                </div>
                <FormRow label={t('Lessons learned')}>
                  <textarea className="input" rows={3} value={f.lessons} onChange={set('lessons')} />
                </FormRow>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t(
                    'Only a measured recovery time proves the recovery objectives. The result becomes evidence for the controls linked to this plan.',
                  )}
                </p>
              </>
            )}
          </div>
        </Modal>
      )}
    </Card>
  );
}

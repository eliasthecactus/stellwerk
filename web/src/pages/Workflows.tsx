import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  CircleAlert,
  Clock,
  Play,
  Plus,
  Trash2,
  Zap,
  RotateCcw,
} from 'lucide-react';
import type {
  FormSummary,
  Workflow,
  WorkflowCondition,
  WorkflowDetail,
  WorkflowOutcome,
  WorkflowRun,
  WorkflowStep,
  WorkflowTrigger,
} from '../../../server/src/shared';
import { api, type ModuleDef } from '../api';
import { L, t, fmtDateTime } from '../i18n';
import { can, useApp } from '../app-context';
import { Badge, Button, Card, Empty, FormRow, PageHeader, Spinner, Toggle, ask, useToast } from '../components/ui';
import { WorkflowVersionsCard } from './WorkflowVersions';
import { HttpRequestEditor, blankRequest } from '../components/HttpRequestEditor';

const TRIGGER_LABELS: Record<WorkflowTrigger['type'], string> = {
  'record.created': 'A record is created',
  'record.updated': 'A record is changed',
  status_changed: 'The status changes',
  'form.submitted': 'A form is submitted',
  date_reached: 'A date is reached',
  manual: 'Started by hand',
};
const STEP_LABELS: Record<WorkflowStep['type'], string> = {
  create_task: 'Create a task',
  send_mail: 'Send a mail',
  set_field: 'Set a field',
  approval: 'Ask for approval',
  send_form: 'Send a form',
  add_comment: 'Add a comment',
  http_request: 'Call an API (HTTP request)',
  webhook: 'Call a webhook',
};
const OP_LABELS: Record<WorkflowCondition['op'], string> = {
  eq: '=',
  ne: '≠',
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
  contains: 'contains',
  empty: 'is empty',
  not_empty: 'is not empty',
};
const RUN_COLOR: Record<string, string> = {
  completed: 'green',
  waiting: 'amber',
  running: 'blue',
  failed: 'red',
  rejected: 'gray',
};

/**
 * A step while it is edited: its kind is set, the rest may still be missing. A new step starts with a few values, and
 * the server fills in the others when the workflow is saved.
 */
type Draft<S> = S extends { type: infer K } ? { type: K } & Partial<Omit<S, 'type'>> : never;
type StepDraft = Draft<WorkflowStep>;
type Def = { trigger: WorkflowTrigger; conditions: WorkflowCondition[]; steps: StepDraft[] };
/** What the editor holds: a new workflow, or the one the server answered with, which is sent back whole. */
type Edited = { name: string; description: string; enabled: boolean; definition: Def };
/**
 * A stored value as a field shows it. Text and numbers go in as they are, nothing shows as empty, and anything else is
 * written out, which is what React does with it as well.
 */
const shown = (v: unknown): string | number => (typeof v === 'string' || typeof v === 'number' ? v : String(v ?? ''));

function describe(def: Def, modules: ModuleDef[]): string {
  const m = modules.find((x) => x.key === def.trigger.module);
  return `${t(TRIGGER_LABELS[def.trigger.type] || def.trigger.type)}${m ? ` · ${L(m.labelPlural)}` : ''}`;
}

export function Workflows() {
  const { me, meta } = useApp();
  const { data } = useQuery({ queryKey: ['workflows'], queryFn: () => api<Workflow[]>('/api/workflows') });
  if (!data) return <Spinner />;
  return (
    <>
      <PageHeader
        title={t('Workflows')}
        subtitle={t('Automations that react to events: create tasks, ask for approvals, send mails and forms.')}
        actions={
          can(me, 'workflows.manage') && (
            <Link to="/workflows/new">
              <Button variant="primary" icon={<Plus className="size-4" />}>
                {t('New workflow')}
              </Button>
            </Link>
          )
        }
      />
      {data.length === 0 ? (
        <Card>
          <Empty title={t('No entries yet')} />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {data.map((w) => (
            <Link
              key={w.id}
              to={`/workflows/${w.id}`}
              className="card p-5 transition hover:border-brand-300 dark:hover:border-brand-700"
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="font-semibold">{w.name}</h3>
                <Badge color={w.enabled ? 'green' : 'gray'}>{t(w.enabled ? 'Enabled' : 'Disabled')}</Badge>
              </div>
              <p className="mt-1 line-clamp-2 text-sm text-zinc-500 dark:text-zinc-400">{w.description}</p>
              <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                <span className="inline-flex items-center gap-1">
                  <Zap className="size-3.5" />
                  {describe(w.definition, meta.modules)}
                </span>
                <span>→ {w.definition.steps.map((s) => t(STEP_LABELS[s.type])).join(' → ')}</span>
              </div>
              <div className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
                {w.runs} {t('Runs').toLowerCase()}
                {w.last_run ? ` · ${fmtDateTime(w.last_run)}` : ''}
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

function PersonSelect({
  value,
  onChange,
  groups,
  withSupplier,
  mail,
}: {
  value: string;
  onChange: (v: string) => void;
  groups?: boolean;
  withSupplier?: boolean;
  mail?: boolean;
}) {
  const { directory } = useApp();
  const known =
    ['owner', 'creator', 'supplier'].includes(value) || value.startsWith('user:') || value.startsWith('group:');
  return (
    <div className="flex gap-2">
      <select
        className="input"
        value={known ? value : mail ? '__mail' : 'owner'}
        onChange={(e) => onChange(e.target.value === '__mail' ? '' : e.target.value)}
      >
        <option value="owner">{t('Record owner')}</option>
        <option value="creator">{t('Record creator')}</option>
        {withSupplier && <option value="supplier">{t('Supplier contact')}</option>}
        <optgroup label={t('Users')}>
          {directory.users.map((u) => (
            <option key={u.id} value={`user:${u.id}`}>
              {u.name}
            </option>
          ))}
        </optgroup>
        {groups && (
          <optgroup label={t('Groups')}>
            {directory.groups.map((g) => (
              <option key={g.id} value={`group:${g.id}`}>
                {g.name}
              </option>
            ))}
          </optgroup>
        )}
        {mail && <option value="__mail">{t('Email')}…</option>}
      </select>
      {mail && !known && (
        <input
          className="input"
          type="text"
          placeholder="name@example.com"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}

function StepEditor({
  step,
  onChange,
  mod,
  forms,
}: {
  step: StepDraft;
  onChange: (s: StepDraft) => void;
  mod?: ModuleDef;
  forms: FormSummary[];
}) {
  // Each form below changes its own kind of step: the kind says which values there are and what they hold.
  const put = <S extends StepDraft>(s: S, patch: Partial<NoInfer<S>>) => onChange({ ...s, ...patch });
  const hint = (
    <span>
      Placeholders: <code>{'{{record.ref}}'}</code> <code>{'{{record.title}}'}</code>{' '}
      <code>{'{{record.data.<field>}}'}</code> <code>{'{{today}}'}</code> <code>{'{{url}}'}</code>
    </span>
  );
  const fieldOptions = [
    { key: 'status', label: t('Status') },
    { key: 'owner_id', label: t('Owner') },
    ...(mod?.fields.filter((f) => !f.computed).map((f) => ({ key: f.key, label: L(f.label) })) || []),
  ];
  switch (step.type) {
    case 'create_task':
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FormRow label={t('Title')} hint={hint}>
              <input
                className="input"
                value={step.title || ''}
                onChange={(e) => put(step, { title: e.target.value })}
              />
            </FormRow>
          </div>
          <div className="sm:col-span-2">
            <FormRow label={t('Description')}>
              <textarea
                className="input"
                rows={2}
                value={step.description || ''}
                onChange={(e) => put(step, { description: e.target.value })}
              />
            </FormRow>
          </div>
          <FormRow label={t('Assignee')}>
            <PersonSelect value={step.assignee || 'owner'} onChange={(v) => put(step, { assignee: v })} />
          </FormRow>
          <div className="grid grid-cols-2 gap-3">
            <FormRow label={t('Due in days')}>
              <input
                className="input"
                type="number"
                min={0}
                value={step.dueInDays ?? 0}
                onChange={(e) => put(step, { dueInDays: Number(e.target.value) })}
              />
            </FormRow>
            <FormRow label={t('Priority')}>
              <select
                className="input"
                value={step.priority || 'medium'}
                onChange={(e) => put(step, { priority: e.target.value })}
              >
                {['low', 'medium', 'high', 'critical'].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </FormRow>
          </div>
        </div>
      );
    case 'send_mail':
      return (
        <div className="space-y-3">
          <FormRow label={t('To')}>
            <PersonSelect value={step.to ?? 'owner'} onChange={(v) => put(step, { to: v })} groups withSupplier mail />
          </FormRow>
          <FormRow label={t('Subject')}>
            <input
              className="input"
              value={step.subject || ''}
              onChange={(e) => put(step, { subject: e.target.value })}
            />
          </FormRow>
          <FormRow label={t('Body')} hint={hint}>
            <textarea
              className="input"
              rows={4}
              value={step.body || ''}
              onChange={(e) => put(step, { body: e.target.value })}
            />
          </FormRow>
        </div>
      );
    case 'set_field': {
      const f = mod?.fields.find((x) => x.key === step.field);
      const options = step.field === 'status' ? mod?.statuses : f?.options;
      // A yes/no field shows what is stored. The line stands for an empty value, which clears the field when the workflow runs.
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <FormRow label={t('Field')}>
            <select
              className="input"
              value={step.field || ''}
              onChange={(e) => onChange({ ...step, field: e.target.value, value: '' })}
            >
              <option value="">—</option>
              {fieldOptions.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </FormRow>
          <FormRow label={t('Value')}>
            {options ? (
              <select
                className="input"
                value={shown(step.value)}
                onChange={(e) => put(step, { value: e.target.value })}
              >
                <option value="">—</option>
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {L(o.label)}
                  </option>
                ))}
              </select>
            ) : f?.type === 'boolean' ? (
              <select
                className="input"
                value={typeof step.value === 'boolean' ? String(step.value) : ''}
                onChange={(e) => put(step, { value: e.target.value === '' ? '' : e.target.value === 'true' })}
              >
                <option value="">—</option>
                <option value="true">{t('Yes')}</option>
                <option value="false">{t('No')}</option>
              </select>
            ) : f?.type === 'rating' || f?.type === 'number' ? (
              <input
                className="input"
                type="number"
                value={shown(step.value)}
                onChange={(e) => put(step, { value: e.target.value === '' ? null : Number(e.target.value) })}
              />
            ) : (
              <input
                className="input"
                value={shown(step.value)}
                onChange={(e) => put(step, { value: e.target.value })}
                placeholder={f?.type === 'date' ? '{{today}}' : ''}
              />
            )}
          </FormRow>
        </div>
      );
    }
    case 'approval':
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FormRow label={t('Title')} hint={hint}>
              <input
                className="input"
                value={step.title || ''}
                onChange={(e) => put(step, { title: e.target.value })}
              />
            </FormRow>
          </div>
          <div className="sm:col-span-2">
            <FormRow label={t('Description')}>
              <input
                className="input"
                value={step.description || ''}
                onChange={(e) => put(step, { description: e.target.value })}
              />
            </FormRow>
          </div>
          <FormRow label={t('Approver')}>
            <PersonSelect value={step.approver || 'owner'} onChange={(v) => put(step, { approver: v })} groups />
          </FormRow>
          <FormRow label={t('On rejection set status')}>
            <select
              className="input"
              value={step.onRejectStatus || ''}
              onChange={(e) => put(step, { onRejectStatus: e.target.value })}
            >
              <option value="">—</option>
              {mod?.statuses.map((s) => (
                <option key={s.value} value={s.value}>
                  {L(s.label)}
                </option>
              ))}
            </select>
          </FormRow>
        </div>
      );
    case 'send_form':
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <FormRow label={t('Form')} hint={t('Goes to the contact of the supplier record.')}>
            <select className="input" value={step.formId || ''} onChange={(e) => put(step, { formId: e.target.value })}>
              <option value="">—</option>
              {forms
                .filter((f) => f.active)
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
            </select>
          </FormRow>
          <FormRow label={t('Due in days')}>
            <input
              className="input"
              type="number"
              min={0}
              value={step.dueInDays ?? 0}
              onChange={(e) => put(step, { dueInDays: Number(e.target.value) })}
            />
          </FormRow>
          <div className="sm:col-span-2">
            <FormRow label={t('Message')}>
              <textarea
                className="input"
                rows={2}
                value={step.message || ''}
                onChange={(e) => put(step, { message: e.target.value })}
              />
            </FormRow>
          </div>
        </div>
      );
    case 'add_comment':
      return (
        <FormRow label={t('Body')} hint={hint}>
          <textarea
            className="input"
            rows={2}
            value={step.body || ''}
            onChange={(e) => put(step, { body: e.target.value })}
          />
        </FormRow>
      );
    case 'webhook':
      return (
        <FormRow label="URL" hint={t('Receives a POST with the event, the record and the form answers as JSON.')}>
          <input
            className="input"
            type="url"
            placeholder="https://"
            value={step.url || ''}
            onChange={(e) => put(step, { url: e.target.value })}
          />
        </FormRow>
      );
    case 'http_request':
      return <HttpStep step={step} onChange={onChange} fieldOptions={fieldOptions} />;
  }
  return null;
}

function HttpStep({
  step,
  onChange,
  fieldOptions,
}: {
  step: Extract<StepDraft, { type: 'http_request' }>;
  onChange: (s: StepDraft) => void;
  fieldOptions: { key: string; label: string }[];
}) {
  const save: { path: string; field: string }[] = step.save ?? [];
  const [recordId, setRecordId] = useState('');
  return (
    <div className="space-y-3">
      <HttpRequestEditor
        value={step.request ?? blankRequest('POST')}
        onChange={(r) => onChange({ ...step, request: r })}
        placeholders
        testRecordId={recordId}
      />
      <FormRow
        label={t('Test with the record')}
        hint={t('Reference or ID of a record, to fill the placeholders in the test.')}
      >
        <input
          className="input w-56 font-mono text-xs"
          placeholder="RSK-0001"
          value={recordId}
          onChange={(e) => setRecordId(e.target.value)}
        />
      </FormRow>
      <div>
        <div className="label">{t('Save from the answer into the record')}</div>
        <div className="space-y-2">
          {save.map((x, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <input
                className="input w-56 font-mono text-xs"
                placeholder="data.id"
                value={x.path}
                onChange={(e) =>
                  onChange({ ...step, save: save.map((y, j) => (j === i ? { ...y, path: e.target.value } : y)) })
                }
              />
              <span className="text-sm text-zinc-500 dark:text-zinc-400">→</span>
              <select
                className="input w-56"
                value={x.field}
                onChange={(e) =>
                  onChange({ ...step, save: save.map((y, j) => (j === i ? { ...y, field: e.target.value } : y)) })
                }
              >
                <option value="">—</option>
                {fieldOptions
                  .filter((o) => o.key !== 'owner_id')
                  .map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.label}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                aria-label={t('Remove')}
                className="rounded p-2 text-zinc-400 hover:text-red-600"
                onClick={() => onChange({ ...step, save: save.filter((_, j) => j !== i) })}
              >
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          <Button
            size="sm"
            variant="ghost"
            icon={<Plus className="size-3.5" />}
            onClick={() => onChange({ ...step, save: [...save, { path: '', field: '' }] })}
          >
            {t('Add a value')}
          </Button>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {t(
              'For example the number of a ticket the call created. The path points into the JSON answer; empty takes the whole answer.',
            )}
          </p>
        </div>
      </div>
      <Toggle
        checked={step.failOnError !== false}
        onChange={(v) => onChange({ ...step, failOnError: v })}
        label={t('Stop the workflow when the answer is an error (status 400 or higher)')}
      />
    </div>
  );
}

const blank = (type: WorkflowStep['type']): StepDraft =>
  (
    ({
      create_task: { type: 'create_task', title: '', assignee: 'owner', dueInDays: 7, priority: 'medium' },
      send_mail: { type: 'send_mail', to: 'owner', subject: '', body: '' },
      set_field: { type: 'set_field', field: '', value: '' },
      approval: { type: 'approval', title: '', approver: 'owner' },
      send_form: { type: 'send_form', formId: '', dueInDays: 14 },
      add_comment: { type: 'add_comment', body: '' },
      webhook: { type: 'webhook', url: '' },
      http_request: { type: 'http_request', request: blankRequest('POST'), save: [], failOnError: true },
    }) satisfies { [K in WorkflowStep['type']]: Extract<StepDraft, { type: K }> }
  )[type];

export function WorkflowEditor() {
  const { id } = useParams();
  const isNew = id === 'new';
  const { me, meta } = useApp();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const manage = can(me, 'workflows.manage');
  const existing = useQuery({
    queryKey: ['workflow', id],
    queryFn: () => api<WorkflowDetail>(`/api/workflows/${id}`),
    enabled: !isNew,
  });
  const [runLimit, setRunLimit] = useState(100);
  const runs = useQuery({
    queryKey: ['workflow-runs', id, runLimit],
    queryFn: () => api<WorkflowRun[]>(`/api/workflows/${id}/runs?limit=${runLimit}`),
    enabled: !isNew,
    placeholderData: keepPreviousData,
  });
  const forms = useQuery({
    queryKey: ['forms'],
    queryFn: () => api<FormSummary[]>('/api/forms'),
    enabled: can(me, 'forms.read') || can(me, 'forms.manage'),
  });
  const [w, setW] = useState<Edited | null>(
    isNew
      ? {
          name: '',
          description: '',
          enabled: true,
          definition: {
            trigger: { type: 'record.created', module: 'incidents' },
            conditions: [],
            steps: [blank('create_task')],
          },
        }
      : null,
  );
  const [runRef, setRunRef] = useState('');
  useEffect(() => {
    if (existing.data) setW(existing.data);
  }, [existing.data]);
  const save = useMutation({
    mutationFn: () =>
      api<Workflow>(isNew ? '/api/workflows' : `/api/workflows/${id}`, { method: isNew ? 'POST' : 'PUT', body: w }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['workflows'] });
      void qc.invalidateQueries({ queryKey: ['workflow'] });
      toast.ok(t('Saved'));
      if (isNew) void nav(`/workflows/${r.id}`, { replace: true });
    },
    onError: toast.error,
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/workflows/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['workflows'] });
      void nav('/workflows');
    },
    onError: toast.error,
  });
  const runNow = useMutation({
    mutationFn: () =>
      api<WorkflowOutcome>(`/api/workflows/${id}/run`, { body: { recordId: runRef.trim() || undefined } }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['workflow-runs'] });
      toast.ok(`${t('Runs')}: ${r.status}`);
    },
    onError: toast.error,
  });
  const retry = useMutation({
    mutationFn: (runId: string) => api<WorkflowOutcome>(`/api/workflow-runs/${runId}/retry`, { body: {} }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['workflow-runs'] });
      toast.ok(`${t('Runs')}: ${r.status}`);
    },
    onError: toast.error,
  });
  if (!w) return <Spinner />;
  const def: Def = w.definition;
  const setDef = (patch: Partial<Def>) => setW({ ...w, definition: { ...def, ...patch } });
  const trig = def.trigger;
  const setTrig = (patch: Partial<WorkflowTrigger>) => setDef({ trigger: { ...trig, ...patch } });
  const mod = meta.modules.find((m) => m.key === trig.module);
  const condFields =
    trig.type === 'form.submitted'
      ? []
      : [
          { key: 'status', label: t('Status') },
          { key: 'title', label: t('Title') },
          ...(mod?.fields.map((f) => ({ key: f.key, label: L(f.label) })) || []),
        ];
  const dateFields = mod?.fields.filter((f) => f.type === 'date' || f.type === 'datetime') || [];
  const moveStep = (i: number, d: number) => {
    const next = [...def.steps];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x);
    setDef({ steps: next });
  };

  return (
    <>
      <Link
        to="/workflows"
        className="mb-3 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 dark:text-zinc-400"
      >
        <ArrowLeft className="size-4" />
        {t('Workflows')}
      </Link>
      <PageHeader
        title={isNew ? t('New workflow') : w.name}
        actions={
          manage && (
            <>
              {!isNew && (
                <Button
                  variant="ghost"
                  icon={<Trash2 className="size-4" />}
                  onClick={async () => {
                    if (
                      await ask({
                        title: `${t('Delete')}: ${w.name}?`,
                        body: existing.data?.waiting
                          ? `${t('Runs waiting for an approval:')} ${existing.data.waiting}. ${t('They end and their open approvals are removed.')}`
                          : t('The workflow no longer runs. Its run history is removed with it.'),
                        action: t('Delete'),
                      })
                    )
                      remove.mutate();
                  }}
                >
                  {t('Delete')}
                </Button>
              )}
              <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
                {t('Save')}
              </Button>
            </>
          )
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card
            title={
              <span className="inline-flex items-center gap-2">
                <Zap className="size-4 text-brand-600" />
                {t('When')}
              </span>
            }
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <FormRow label={t('Trigger')}>
                <select
                  className="input"
                  value={trig.type}
                  onChange={(e) =>
                    setDef({
                      trigger: {
                        type: e.target.value as WorkflowTrigger['type'],
                        module: e.target.value === 'form.submitted' ? undefined : trig.module || 'incidents',
                      },
                      conditions: [],
                    })
                  }
                >
                  {Object.entries(TRIGGER_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {t(v)}
                    </option>
                  ))}
                </select>
              </FormRow>
              {trig.type !== 'form.submitted' && (
                <FormRow label={t('Module')}>
                  <select
                    className="input"
                    value={trig.module || ''}
                    onChange={(e) =>
                      setDef({ trigger: { type: trig.type, module: e.target.value || undefined }, conditions: [] })
                    }
                  >
                    {trig.type === 'manual' && <option value="">{t('Any')}</option>}
                    {meta.modules.map((m) => (
                      <option key={m.key} value={m.key}>
                        {L(m.labelPlural)}
                      </option>
                    ))}
                  </select>
                </FormRow>
              )}
              {trig.type === 'status_changed' && (
                <FormRow label={t('To status')}>
                  <select
                    className="input"
                    value={trig.toStatus || ''}
                    onChange={(e) => setTrig({ toStatus: e.target.value || undefined })}
                  >
                    <option value="">{t('Any')}</option>
                    {mod?.statuses.map((s) => (
                      <option key={s.value} value={s.value}>
                        {L(s.label)}
                      </option>
                    ))}
                  </select>
                </FormRow>
              )}
              {trig.type === 'form.submitted' && (
                <FormRow label={t('Form')}>
                  <select
                    className="input"
                    value={trig.formId || ''}
                    onChange={(e) => setTrig({ formId: e.target.value || undefined })}
                  >
                    <option value="">{t('Any form')}</option>
                    {(forms.data || []).map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </FormRow>
              )}
              {trig.type === 'date_reached' && (
                <>
                  <FormRow label={t('Date field')}>
                    <select
                      className="input"
                      value={trig.field || ''}
                      onChange={(e) => setTrig({ field: e.target.value })}
                    >
                      <option value="">—</option>
                      {dateFields.map((f) => (
                        <option key={f.key} value={f.key}>
                          {L(f.label)}
                        </option>
                      ))}
                    </select>
                  </FormRow>
                  <FormRow label={t('Days before')}>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      max={365}
                      value={trig.daysBefore ?? 0}
                      onChange={(e) => setTrig({ daysBefore: Number(e.target.value) })}
                    />
                  </FormRow>
                </>
              )}
            </div>
          </Card>

          <Card title={t('Only if')}>
            <div className="space-y-2">
              {def.conditions.map((c, i) => {
                const f = mod?.fields.find((x) => x.key === c.field);
                const options = c.field === 'status' ? mod?.statuses : f?.options;
                const set = (patch: Partial<WorkflowCondition>) =>
                  setDef({ conditions: def.conditions.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
                return (
                  <div key={i} className="flex flex-wrap gap-2">
                    {trig.type === 'form.submitted' ? (
                      <input
                        className="input min-w-40 flex-1"
                        placeholder="answers.<key>"
                        aria-label={t('Field')}
                        value={c.field}
                        onChange={(e) => set({ field: e.target.value })}
                      />
                    ) : (
                      <select
                        className="input min-w-40 flex-1"
                        aria-label={t('Field')}
                        value={c.field}
                        onChange={(e) => set({ field: e.target.value, value: '' })}
                      >
                        <option value="">—</option>
                        {condFields.map((o) => (
                          <option key={o.key} value={o.key}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    )}
                    <select
                      className="input w-36"
                      aria-label={t('Comparison')}
                      value={c.op}
                      onChange={(e) => set({ op: e.target.value as WorkflowCondition['op'] })}
                    >
                      {Object.entries(OP_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {t(v)}
                        </option>
                      ))}
                    </select>
                    {!['empty', 'not_empty'].includes(c.op) &&
                      (options ? (
                        <select
                          className="input min-w-36 flex-1"
                          aria-label={t('Value')}
                          value={shown(c.value)}
                          onChange={(e) => set({ value: e.target.value })}
                        >
                          <option value="">—</option>
                          {options.map((o) => (
                            <option key={o.value} value={o.value}>
                              {L(o.label)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          className="input min-w-36 flex-1"
                          aria-label={t('Value')}
                          value={shown(c.value)}
                          onChange={(e) => set({ value: e.target.value })}
                        />
                      ))}
                    <button
                      aria-label={t('Delete')}
                      className="rounded p-2 text-zinc-400 hover:text-red-600"
                      onClick={() => setDef({ conditions: def.conditions.filter((_, j) => j !== i) })}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                );
              })}
              <Button
                size="sm"
                icon={<Plus className="size-3.5" />}
                onClick={() => setDef({ conditions: [...def.conditions, { field: '', op: 'eq', value: '' }] })}
              >
                {t('Add condition')}
              </Button>
            </div>
          </Card>

          {def.steps.map((s, i) => (
            <div key={i}>
              <div className="mx-auto mb-4 h-4 w-px bg-zinc-300 dark:bg-zinc-700" />
              <Card
                title={
                  <span className="inline-flex items-center gap-2">
                    <span className="flex size-5 items-center justify-center rounded-full bg-brand-600 text-[11px] font-semibold text-white">
                      {i + 1}
                    </span>
                    <select
                      className="rounded border-none bg-transparent py-0 pr-6 pl-0 text-sm font-semibold focus:ring-0"
                      aria-label={t('Type')}
                      value={s.type}
                      onChange={(e) =>
                        setDef({
                          steps: def.steps.map((x, j) => (j === i ? blank(e.target.value as WorkflowStep['type']) : x)),
                        })
                      }
                    >
                      {Object.entries(STEP_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {t(v)}
                        </option>
                      ))}
                    </select>
                  </span>
                }
                actions={
                  <>
                    <button
                      aria-label={t('Move up')}
                      disabled={i === 0}
                      onClick={() => moveStep(i, -1)}
                      className="rounded p-1 text-zinc-400 hover:text-zinc-700 disabled:opacity-30"
                    >
                      <ArrowUp className="size-4" />
                    </button>
                    <button
                      aria-label={t('Move down')}
                      disabled={i === def.steps.length - 1}
                      onClick={() => moveStep(i, 1)}
                      className="rounded p-1 text-zinc-400 hover:text-zinc-700 disabled:opacity-30"
                    >
                      <ArrowDown className="size-4" />
                    </button>
                    <button
                      aria-label={t('Delete')}
                      onClick={() => setDef({ steps: def.steps.filter((_, j) => j !== i) })}
                      className="rounded p-1 text-zinc-400 hover:text-red-600"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </>
                }
              >
                <StepEditor
                  step={s}
                  mod={mod}
                  forms={forms.data || []}
                  onChange={(next) => setDef({ steps: def.steps.map((x, j) => (j === i ? next : x)) })}
                />
              </Card>
            </div>
          ))}
          <div className="flex justify-center pt-1">
            <Button
              icon={<Plus className="size-4" />}
              onClick={() => setDef({ steps: [...def.steps, blank('create_task')] })}
            >
              {t('Add step')}
            </Button>
          </div>
        </div>

        <div className="space-y-6">
          <Card title={t('Settings')}>
            <div className="space-y-4">
              <FormRow label={t('Name')} required>
                <input className="input" value={w.name} onChange={(e) => setW({ ...w, name: e.target.value })} />
              </FormRow>
              <FormRow label={t('Description')}>
                <textarea
                  className="input"
                  rows={3}
                  value={w.description}
                  onChange={(e) => setW({ ...w, description: e.target.value })}
                />
              </FormRow>
              <Toggle checked={w.enabled} onChange={(v) => setW({ ...w, enabled: v })} label={t('Enabled')} />
            </div>
          </Card>
          {!isNew && manage && (
            <Card title={t('Run now')}>
              <div className="flex gap-2">
                <input
                  className="input"
                  placeholder={`${t('Reference')} (RSK-0001)`}
                  value={runRef}
                  onChange={(e) => setRunRef(e.target.value)}
                />
                <Button icon={<Play className="size-4" />} loading={runNow.isPending} onClick={() => runNow.mutate()}>
                  {t('Run now')}
                </Button>
              </div>
            </Card>
          )}
          {!isNew && <WorkflowVersionsCard workflowId={id!} manage={manage} />}
          {!isNew && (
            <Card title={t('Runs')} pad={false}>
              {!runs.data ? (
                <Spinner />
              ) : runs.data.length === 0 ? (
                <p className="p-5 text-sm text-zinc-500 dark:text-zinc-400">{t('No runs yet.')}</p>
              ) : (
                <ul className="max-h-[32rem] divide-y overflow-y-auto">
                  {runs.data.map((r) => (
                    <li key={r.id} className="px-5 py-3 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                          {fmtDateTime(r.started_at)}
                        </span>
                        <span className="flex items-center gap-2">
                          {r.version !== null && (
                            <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">v{r.version}</span>
                          )}
                          <Badge color={RUN_COLOR[r.status]}>{r.status}</Badge>
                        </span>
                      </div>
                      {r.record && (
                        <Link
                          className="mt-0.5 block truncate text-brand-600 hover:underline dark:text-brand-400"
                          to={`/m/${r.record.module}/${r.record.id}`}
                        >
                          {r.record.ref} {r.record.title}
                        </Link>
                      )}
                      <ul className="mt-1.5 space-y-1">
                        {r.log.map((l, i) => (
                          <li key={i} className="flex items-start gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
                            {l.ok ? (
                              String(l.note).startsWith('Waiting') ? (
                                <Clock className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                              ) : (
                                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
                              )
                            ) : (
                              <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-red-500" />
                            )}
                            <span className="break-words">{l.note}</span>
                          </li>
                        ))}
                      </ul>
                      {manage && r.status === 'failed' && (
                        <Button
                          size="sm"
                          className="mt-2"
                          icon={<RotateCcw className="size-3.5" />}
                          loading={retry.isPending && retry.variables === r.id}
                          onClick={() => retry.mutate(r.id)}
                        >
                          {t('Try again from the failed step')}
                        </Button>
                      )}
                    </li>
                  ))}
                  {runs.data.length >= runLimit && runLimit < 500 && (
                    <li className="px-5 py-3 text-center">
                      <Button size="sm" loading={runs.isFetching} onClick={() => setRunLimit(500)}>
                        {t('Show older runs')}
                      </Button>
                    </li>
                  )}
                  {runs.data.length >= 500 && (
                    <li className="px-5 py-3 text-xs text-zinc-500 dark:text-zinc-400">
                      {t('The 500 latest runs are shown.')}
                    </li>
                  )}
                </ul>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Play, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { HttpHeader, RequestSpec } from '../../../server/src/shared';
import { t } from '../i18n';
import { Badge, Button, FormRow, cx } from './ui';

export type Header = HttpHeader;
/** The request as the server checks and stores it. */
export type HttpRequest = RequestSpec;
type TestAnswer = {
  status: number;
  ok: boolean;
  ms: number;
  url: string;
  contentType: string;
  body: string;
  json?: unknown;
};

export const blankRequest = (method: HttpRequest['method'] = 'GET'): HttpRequest => ({
  method,
  url: '',
  headers: [],
  bodyType: method === 'GET' ? 'none' : 'json',
  body: '',
});

/**
 * Method, address, headers and body of one outgoing request, with a test button that shows the answer.
 * `placeholders` explains what can be filled in (workflows); `recordPicker` lets the test fill them from a record.
 */
export function HttpRequestEditor({
  value,
  onChange,
  placeholders,
  testRecordId,
  onAnswer,
}: {
  value: HttpRequest;
  onChange: (r: HttpRequest) => void;
  placeholders?: boolean;
  testRecordId?: string;
  onAnswer?: (a: TestAnswer) => void;
}) {
  const connections = useQuery({
    queryKey: ['http-connections'],
    queryFn: () => api<{ id: string; name: string; baseUrl: string }[]>('/api/http-connections'),
  });
  const conn = connections.data?.find((c) => c.id === value.connection);
  const [answer, setAnswer] = useState<TestAnswer | null>(null);
  const test = useMutation({
    mutationFn: () =>
      api<TestAnswer>('/api/http/test', { body: { request: value, recordId: testRecordId || undefined } }),
    onSuccess: (a) => {
      setAnswer(a);
      onAnswer?.(a);
    },
    onError: (e) => setAnswer({ status: 0, ok: false, ms: 0, url: '', contentType: '', body: e?.message ?? String(e) }),
  });
  const set = (patch: Partial<HttpRequest>) => onChange({ ...value, ...patch });
  const hasBody = value.method !== 'GET' && value.method !== 'DELETE';
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,14rem)_7rem_1fr]">
        <FormRow
          label={t('Connection')}
          hint={t('Holds the address and the credentials. Administrators set them up under Settings, Integrations.')}
        >
          <select
            className="input"
            value={value.connection ?? ''}
            onChange={(e) => set({ connection: e.target.value || undefined })}
          >
            <option value="">{t('None (public address)')}</option>
            {connections.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </FormRow>
        <FormRow label={t('Method')}>
          <select
            className="input font-mono"
            value={value.method}
            onChange={(e) =>
              set({
                method: e.target.value as HttpRequest['method'],
                bodyType:
                  e.target.value === 'GET' || e.target.value === 'DELETE'
                    ? 'none'
                    : value.bodyType === 'none'
                      ? 'json'
                      : value.bodyType,
              })
            }
          >
            {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </FormRow>
        <FormRow label={conn ? t('Path') : 'URL'}>
          <div className="flex items-center">
            {conn && (
              <span
                className="max-w-[45%] truncate rounded-l-lg border border-r-0 bg-zinc-50 px-2 py-2 font-mono text-xs text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                title={conn.baseUrl}
              >
                {conn.baseUrl}
              </span>
            )}
            <input
              className={cx('input font-mono text-xs', conn && 'rounded-l-none')}
              placeholder={conn ? '/api/v1/items?status=open' : 'https://api.example.com/v1/items'}
              value={value.url}
              onChange={(e) => set({ url: e.target.value })}
            />
          </div>
        </FormRow>
      </div>

      <div>
        <div className="label">{t('Headers')}</div>
        <div className="space-y-2">
          {value.headers.map((h, i) => (
            <div key={i} className="flex gap-2">
              <input
                className="input w-56 font-mono text-xs"
                placeholder="Accept"
                value={h.name}
                onChange={(e) =>
                  set({ headers: value.headers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })
                }
              />
              <input
                className="input font-mono text-xs"
                placeholder="application/json"
                value={h.value}
                onChange={(e) =>
                  set({ headers: value.headers.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })
                }
              />
              <button
                type="button"
                aria-label={t('Remove')}
                className="rounded p-2 text-zinc-400 hover:text-red-600"
                onClick={() => set({ headers: value.headers.filter((_, j) => j !== i) })}
              >
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          <Button
            size="sm"
            variant="ghost"
            icon={<Plus className="size-3.5" />}
            onClick={() => set({ headers: [...value.headers, { name: '', value: '' }] })}
          >
            {t('Add header')}
          </Button>
          {!conn && (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {t(
                'Keys and passwords do not belong here: everybody who can edit this sees them. Use a connection instead.',
              )}
            </p>
          )}
        </div>
      </div>

      {hasBody && (
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
          <FormRow label={t('Request body')}>
            <select
              className="input"
              value={value.bodyType}
              onChange={(e) => set({ bodyType: e.target.value as HttpRequest['bodyType'] })}
            >
              <option value="json">JSON</option>
              <option value="form">{t('Form fields')}</option>
              <option value="text">{t('Text')}</option>
              <option value="none">{t('No body')}</option>
            </select>
          </FormRow>
          {value.bodyType !== 'none' && (
            <FormRow label="&nbsp;">
              <textarea
                className="input font-mono text-xs"
                rows={6}
                placeholder={
                  value.bodyType === 'json'
                    ? '{\n  "title": "{{record.title}}",\n  "priority": {{json record.data.priority}}\n}'
                    : value.bodyType === 'form'
                      ? 'name={{record.title}}&ref={{record.ref}}'
                      : ''
                }
                value={value.body ?? ''}
                onChange={(e) => set({ body: e.target.value })}
              />
            </FormRow>
          )}
        </div>
      )}

      {placeholders && (
        <details className="text-xs text-zinc-500 dark:text-zinc-400">
          <summary className="cursor-pointer select-none">{t('Placeholders')}</summary>
          <div className="mt-2 space-y-1">
            <p>
              {t('Usable in the address, the headers and the body:')} <code>{'{{record.ref}}'}</code>,{' '}
              <code>{'{{record.title}}'}</code>, <code>{'{{record.status}}'}</code>,{' '}
              <code>{'{{record.data.<field>}}'}</code>, <code>{'{{answers.<question>}}'}</code>,{' '}
              <code>{'{{form.recipient}}'}</code>, <code>{'{{url}}'}</code>, <code>{'{{today}}'}</code>.
            </p>
            <p>
              {t(
                'A value is escaped for where it stands: encoded in the address, as text inside quotes in JSON. {{json …}} inserts a value as JSON with quotes, for numbers, lists and true/false. {{raw …}} inserts it unchanged.',
              )}
            </p>
          </div>
        </details>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          icon={<Play className="size-3.5" />}
          loading={test.isPending}
          disabled={!value.url && !value.connection}
          onClick={() => test.mutate()}
        >
          {t('Send test request')}
        </Button>
        {value.method !== 'GET' && (
          <span className="text-xs text-amber-700 dark:text-amber-400">
            {t('A test really sends the request, including changes on the other side.')}
          </span>
        )}
      </div>
      {answer && (
        <div className="rounded-lg border">
          <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs">
            {answer.status ? (
              <Badge color={answer.ok ? 'green' : 'red'}>{answer.status}</Badge>
            ) : (
              <Badge color="red">{t('Failed')}</Badge>
            )}
            {answer.url && <span className="truncate font-mono text-zinc-500 dark:text-zinc-400">{answer.url}</span>}
            {answer.ms > 0 && <span className="ml-auto text-zinc-500 dark:text-zinc-400">{answer.ms} ms</span>}
          </div>
          <pre className="max-h-72 overflow-auto px-3 py-2 font-mono text-xs whitespace-pre-wrap">
            {answer.json !== undefined
              ? JSON.stringify(answer.json, null, 2).slice(0, 20_000)
              : answer.body || t('(empty)')}
          </pre>
        </div>
      )}
    </div>
  );
}

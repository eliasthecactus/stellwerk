import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowDown, ArrowUp, Check, Plus, Trash2, X } from 'lucide-react';
import { api } from '../api';
import { fmtDateTime, t } from '../i18n';
import { Badge, Button, Card, FormRow, Spinner, Toggle, cx, useToast } from '../components/ui';

type Proxy = { id: string; name: string; addresses: string[] };
type Network = { id: string; name: string; ranges: string[] };
type Rule = {
  id: string;
  name: string;
  enabled: boolean;
  action: 'allow' | 'deny';
  via: string[];
  from: string[];
  areas: string[];
};
export type Access = {
  enabled: boolean;
  defaultAction: 'allow' | 'deny';
  proxies: Proxy[];
  networks: Network[];
  rules: Rule[];
};
type Info = {
  connection: { ip: string; peer: string; via: string | null; forwardedFor: string };
  enforced: boolean;
  trustProxy: boolean;
  areas: string[];
  blocked: {
    at: string;
    ip: string;
    via: string | null;
    area: string;
    method: string;
    path: string;
    rule: string | null;
  }[];
};
type TestResult = {
  ip: string;
  via: string | null;
  results: { area: string; action: 'allow' | 'deny'; rule: { id: string; name: string } | null }[];
};

/** What each area is, in the words of the interface. The keys come from the server. */
const AREA: Record<string, [string, string]> = {
  portal: ['Web app', 'The site people sign in to, with everything they do there.'],
  api: ['REST API', 'Calls with an API token.'],
  mcp: ['MCP', 'AI assistants that connect through the Model Context Protocol.'],
  scim: ['SCIM', 'Provisioning of users and groups by the identity provider.'],
  docs: ['API reference', 'The Swagger page and the OpenAPI document.'],
  public: [
    'Personal links',
    'Forms to fill in and sign, and policies to confirm, opened from a mail without an account.',
  ],
  health: ['Health checks', '/healthz and /readyz. The check of the container itself always works.'],
  shared: ['Files of the web app', ''],
};
const areaName = (key: string) => t(AREA[key]?.[0] ?? key);
const newId = () => crypto.randomUUID();

/** A list of addresses, typed as text. The list is passed on as it is typed; the server checks it when saving. */
function Ranges({
  value,
  onChange,
  placeholder,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
}) {
  const split = (s: string) => s.split(/[\s,;]+/).filter(Boolean);
  const [text, setText] = useState(value.join(', '));
  // Follows the value when it changes from outside, not while somebody types.
  const joined = value.join(',');
  useEffect(() => {
    if (split(text).join(',') !== joined) setText(value.join(', '));
  }, [joined]); // oxlint-disable-line react/exhaustive-deps
  return (
    <input
      className="input font-mono text-xs"
      placeholder={placeholder}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(split(e.target.value));
      }}
    />
  );
}

/** Picks any number of options. Nothing picked stands for all of them. */
function Pick({
  options,
  value,
  onChange,
  any,
}: {
  options: { id: string; name: string }[];
  value: string[];
  onChange: (v: string[]) => void;
  any: string;
}) {
  const chip = (on: boolean) =>
    cx(
      'rounded-md border px-2 py-0.5 text-xs transition',
      on
        ? 'border-brand-600 bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300'
        : 'border-zinc-300 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800',
    );
  return (
    <div className="flex flex-wrap gap-1.5">
      <button type="button" aria-pressed={!value.length} className={chip(!value.length)} onClick={() => onChange([])}>
        {any}
      </button>
      {options.map((o) => {
        const on = value.includes(o.id);
        return (
          <button
            type="button"
            key={o.id}
            aria-pressed={on}
            className={chip(on)}
            onClick={() => onChange(on ? value.filter((x) => x !== o.id) : [...value, o.id])}
          >
            {o.name}
          </button>
        );
      })}
    </div>
  );
}

const Verdict = ({ action }: { action: 'allow' | 'deny' }) => (
  <Badge color={action === 'allow' ? 'green' : 'red'}>
    {action === 'allow' ? <Check className="mr-1 size-3" /> : <X className="mr-1 size-3" />}
    {t(action === 'allow' ? 'Allowed' : 'Refused')}
  </Badge>
);

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid gap-1.5 sm:grid-cols-[7rem_1fr] sm:items-start">
    <span className="pt-0.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">{label}</span>
    {children}
  </div>
);

export function AccessSettings({ access, onChange }: { access: Access; onChange: (a: Access) => void }) {
  const toast = useToast();
  const info = useQuery({ queryKey: ['access-info'], queryFn: () => api<Info>('/api/admin/access') });
  const [testIp, setTestIp] = useState('');
  const [testVia, setTestVia] = useState('direct');
  const test = useMutation({
    mutationFn: () => api<TestResult>('/api/admin/access/test', { body: { access, ip: testIp.trim(), via: testVia } }),
    onError: toast.error,
  });
  // Fills the address in once, when it is known. Emptying the field afterwards leaves it empty.
  useEffect(() => {
    if (info.data && !testIp) setTestIp(info.data.connection.ip);
  }, [info.data]); // oxlint-disable-line react/exhaustive-deps
  if (!info.data) return <Spinner />;
  const { connection, enforced, trustProxy, blocked } = info.data;
  const areas = info.data.areas.map((a) => ({ id: a, name: areaName(a) }));
  const set = (patch: Partial<Access>) => onChange({ ...access, ...patch });
  const edit = <K extends 'proxies' | 'networks' | 'rules'>(key: K, i: number, patch: Partial<Access[K][number]>) =>
    set({ [key]: access[key].map((x, j) => (j === i ? { ...x, ...patch } : x)) } as Partial<Access>);
  const move = (i: number, by: number) => {
    const rules = [...access.rules];
    const [r] = rules.splice(i, 1);
    rules.splice(i + by, 0, r);
    set({ rules });
  };
  // Taking a proxy or a network away also takes it out of the rules that named it.
  const dropProxy = (id: string) =>
    set({
      proxies: access.proxies.filter((p) => p.id !== id),
      rules: access.rules.map((r) => ({ ...r, via: r.via.filter((v) => v !== id) })),
    });
  const dropNetwork = (id: string) =>
    set({
      networks: access.networks.filter((n) => n.id !== id),
      rules: access.rules.map((r) => ({ ...r, from: r.from.filter((v) => v !== id) })),
    });
  const ways = [
    { id: 'direct', name: t('Directly') },
    ...access.proxies.map((p) => ({ id: p.id, name: p.name || '…' })),
  ];
  const remove = (onClick: () => void) => (
    <button
      type="button"
      aria-label={t('Remove')}
      title={t('Remove')}
      className="rounded p-1.5 text-zinc-400 hover:text-red-600"
      onClick={onClick}
    >
      <Trash2 className="size-4" />
    </button>
  );

  return (
    <>
      <Card
        title={t('Access rules')}
        actions={<Toggle name={t('Access rules')} checked={access.enabled} onChange={(v) => set({ enabled: v })} />}
      >
        <div className="space-y-3 text-sm">
          <p className="text-zinc-500 dark:text-zinc-400">
            {t(
              'Decide which networks may reach which part of the server, and through which reverse proxy. A request that is refused gets no further: not to the sign-in page, not to the API.',
            )}{' '}
            <Link className="text-brand-600 underline dark:text-brand-400" to="/docs/admin/access-control">
              {t('How the rules work')}
            </Link>
          </p>
          <p className="rounded-lg border px-3 py-2">
            {t('You are connected from')} <span className="font-mono text-xs font-semibold">{connection.ip}</span>,{' '}
            {connection.via ? (
              <>
                {t('through the proxy')} <b>{connection.via}</b>
              </>
            ) : (
              <>
                {t('directly')}
                {connection.peer !== connection.ip && (
                  <>
                    {' '}
                    ({t('connection from')} <span className="font-mono text-xs">{connection.peer}</span>)
                  </>
                )}
              </>
            )}
            .
            {!connection.via && connection.forwardedFor && !trustProxy && (
              <span className="mt-1 block text-xs text-zinc-500 dark:text-zinc-400">
                {t(
                  'The request carries a forwarding header ({header}) that is not believed, because it does not come from a proxy listed below.',
                ).replace('{header}', `X-Forwarded-For: ${connection.forwardedFor}`)}
              </span>
            )}
          </p>
          {!enforced && (
            <p className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-900 dark:bg-amber-500/10 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              {t(
                'The server was started with ACCESS_CONTROL=off: the rules are not enforced until that variable is removed.',
              )}
            </p>
          )}
          {trustProxy && !access.proxies.length && (
            <p className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-900 dark:bg-amber-500/10 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              {t(
                'TRUST_PROXY is on and no proxy is listed: forwarding headers are believed from anyone, so whoever reaches the server directly can pretend to have any address. List your proxies below to close this.',
              )}
            </p>
          )}
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {t(
              'Rules that would shut out your own connection are not saved. If you lock yourself out anyway, for example by moving to another network: run the command access-off in the container, or start it with ACCESS_CONTROL=off.',
            )}
          </p>
        </div>
      </Card>

      <Card
        title={t('Reverse proxies')}
        actions={
          <Button
            size="sm"
            icon={<Plus className="size-3.5" />}
            onClick={() => set({ proxies: [...access.proxies, { id: newId(), name: '', addresses: [] }] })}
          >
            {t('Add proxy')}
          </Button>
        }
      >
        <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400">
          {t(
            'The addresses your reverse proxies connect from. Only they are believed when they say who the client is (X-Forwarded-For), and rules can tell them apart: an internal proxy may open everything, one in the DMZ only the personal links.',
          )}
        </p>
        <div className="space-y-2">
          {access.proxies.map((p, i) => (
            <div key={p.id} className="flex items-start gap-2">
              <input
                className="input w-1/3"
                placeholder={t('Name')}
                aria-label={t('Name')}
                value={p.name}
                onChange={(e) => edit('proxies', i, { name: e.target.value })}
              />
              <Ranges
                value={p.addresses}
                onChange={(v) => edit('proxies', i, { addresses: v })}
                placeholder="10.0.0.5, 172.16.0.0/24"
              />
              {remove(() => dropProxy(p.id))}
            </div>
          ))}
          {!access.proxies.length && (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              {t('No proxy listed: every request counts as a direct connection.')}
            </p>
          )}
        </div>
      </Card>

      <Card
        title={t('Networks')}
        actions={
          <Button
            size="sm"
            icon={<Plus className="size-3.5" />}
            onClick={() => set({ networks: [...access.networks, { id: newId(), name: '', ranges: [] }] })}
          >
            {t('Add network')}
          </Button>
        }
      >
        <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400">
          {t(
            'Named sets of client addresses for the rules: single addresses or ranges, IPv4 or IPv6, separated by commas.',
          )}
        </p>
        <div className="space-y-2">
          {access.networks.map((n, i) => (
            <div key={n.id} className="flex items-start gap-2">
              <input
                className="input w-1/3"
                placeholder={t('Name')}
                aria-label={t('Name')}
                value={n.name}
                onChange={(e) => edit('networks', i, { name: e.target.value })}
              />
              <Ranges
                value={n.ranges}
                onChange={(v) => edit('networks', i, { ranges: v })}
                placeholder="10.0.0.0/8, 192.168.10.0/24, 2001:db8::/32"
              />
              {remove(() => dropNetwork(n.id))}
            </div>
          ))}
          {!access.networks.length && (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              {t('No network yet. Without one, a rule applies to every address.')}
            </p>
          )}
        </div>
      </Card>

      <Card
        title={t('Rules')}
        actions={
          <Button
            size="sm"
            icon={<Plus className="size-3.5" />}
            onClick={() =>
              set({
                rules: [
                  ...access.rules,
                  { id: newId(), name: '', enabled: true, action: 'allow', via: [], from: [], areas: [] },
                ],
              })
            }
          >
            {t('Add rule')}
          </Button>
        }
      >
        <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400">
          {t(
            'Rules are read from top to bottom. The first one that matches a request decides, the rest is not looked at.',
          )}
        </p>
        <ol className="space-y-3">
          {access.rules.map((r, i) => (
            <li key={r.id} className={cx('rounded-lg border p-3', !r.enabled && 'opacity-60')}>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="w-5 text-center text-xs font-semibold text-zinc-500 dark:text-zinc-400">{i + 1}</span>
                <Toggle
                  name={`${t('Enabled')}: ${r.name || i + 1}`}
                  checked={r.enabled}
                  onChange={(v) => edit('rules', i, { enabled: v })}
                />
                <input
                  className="input min-w-40 flex-1"
                  placeholder={t('Name of the rule')}
                  aria-label={t('Name of the rule')}
                  value={r.name}
                  onChange={(e) => edit('rules', i, { name: e.target.value })}
                />
                <select
                  className="input w-auto"
                  aria-label={t('Action')}
                  value={r.action}
                  onChange={(e) => edit('rules', i, { action: e.target.value as Rule['action'] })}
                >
                  <option value="allow">{t('Allow')}</option>
                  <option value="deny">{t('Refuse')}</option>
                </select>
                <span className="flex">
                  <button
                    type="button"
                    aria-label={t('Up')}
                    title={t('Up')}
                    disabled={i === 0}
                    className="rounded p-1.5 text-zinc-400 hover:text-zinc-700 disabled:opacity-30 dark:hover:text-zinc-200"
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp className="size-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={t('Down')}
                    title={t('Down')}
                    disabled={i === access.rules.length - 1}
                    className="rounded p-1.5 text-zinc-400 hover:text-zinc-700 disabled:opacity-30 dark:hover:text-zinc-200"
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown className="size-4" />
                  </button>
                  {remove(() => set({ rules: access.rules.filter((x) => x.id !== r.id) }))}
                </span>
              </div>
              <div className="space-y-2.5 sm:pl-7">
                <Row label={t('Arrives')}>
                  <Pick
                    any={t('Any way')}
                    options={ways}
                    value={r.via}
                    onChange={(v) => edit('rules', i, { via: v })}
                  />
                </Row>
                <Row label={t('From')}>
                  <Pick
                    any={t('Any address')}
                    options={access.networks.map((n) => ({ id: n.id, name: n.name || '…' }))}
                    value={r.from}
                    onChange={(v) => edit('rules', i, { from: v })}
                  />
                </Row>
                <Row label={t('Reaches')}>
                  <Pick
                    any={t('Everything')}
                    options={areas}
                    value={r.areas}
                    onChange={(v) => edit('rules', i, { areas: v })}
                  />
                </Row>
              </div>
            </li>
          ))}
        </ol>
        <div
          className={cx('flex flex-wrap items-center gap-3 text-sm', access.rules.length > 0 && 'mt-3 border-t pt-3')}
        >
          <span>{t('A request that no rule matches is')}</span>
          <select
            className="input w-auto"
            aria-label={t('A request that no rule matches is')}
            value={access.defaultAction}
            onChange={(e) => set({ defaultAction: e.target.value as Access['defaultAction'] })}
          >
            <option value="allow">{t('allowed')}</option>
            <option value="deny">{t('refused')}</option>
          </select>
        </div>
        <dl className="mt-4 grid gap-x-6 gap-y-1.5 border-t pt-3 text-xs text-zinc-500 sm:grid-cols-2 dark:text-zinc-400">
          {areas.map((a) => (
            <div key={a.id}>
              <dt className="inline font-medium text-zinc-700 dark:text-zinc-300">{a.name}: </dt>
              <dd className="inline">{t(AREA[a.id]?.[1] ?? '')}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card title={t('Try an address')}>
        <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400">
          {t('Shows what the rules above would do, saved or not, for a client address and the way it arrives.')}
        </p>
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <FormRow label={t('Client address')}>
            <input
              className="input font-mono text-xs"
              placeholder="203.0.113.7"
              value={testIp}
              onChange={(e) => setTestIp(e.target.value)}
            />
          </FormRow>
          <FormRow label={t('Arrives')}>
            <select className="input" value={testVia} onChange={(e) => setTestVia(e.target.value)}>
              {ways.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </FormRow>
          <Button loading={test.isPending} onClick={() => test.mutate()}>
            {t('Try')}
          </Button>
        </div>
        {test.data && (
          <table className="mt-4 w-full text-sm">
            <tbody className="divide-y">
              {test.data.results.map((r) => (
                <tr key={r.area}>
                  <td className="py-1.5 pr-3">{areaName(r.area)}</td>
                  <td className="py-1.5 pr-3">
                    <Verdict action={r.action} />
                  </td>
                  <td className="py-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                    {r.rule ? r.rule.name : t('No rule matches')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card
        title={t('Refused lately')}
        actions={
          <Button size="sm" onClick={() => info.refetch()}>
            {t('Refresh')}
          </Button>
        }
        pad={false}
      >
        {blocked.length === 0 ? (
          <p className="p-5 text-sm text-zinc-500 dark:text-zinc-400">
            {t('Nothing was refused since the server started.')}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-zinc-500 dark:text-zinc-400">
                <tr>
                  <th className="px-5 py-2 font-medium">{t('Time')}</th>
                  <th className="px-3 py-2 font-medium">{t('Client address')}</th>
                  <th className="px-3 py-2 font-medium">{t('Arrives')}</th>
                  <th className="px-3 py-2 font-medium">{t('Area')}</th>
                  <th className="px-3 py-2 font-medium">{t('Request')}</th>
                  <th className="px-3 py-2 font-medium">{t('Rule')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {blocked.map((b, i) => (
                  <tr key={i}>
                    <td className="px-5 py-1.5 whitespace-nowrap">{fmtDateTime(b.at)}</td>
                    <td className="px-3 py-1.5 font-mono text-xs">{b.ip}</td>
                    <td className="px-3 py-1.5">{b.via ?? t('Directly')}</td>
                    <td className="px-3 py-1.5">{areaName(b.area)}</td>
                    <td className="px-3 py-1.5 font-mono text-xs">
                      {b.method} {b.path}
                    </td>
                    <td className="px-3 py-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                      {b.rule ?? t('No rule matches')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { api, errorText } from '../api';
import { L, t, fmtDateTime } from '../i18n';
import { useApp } from '../app-context';
import {
  Badge,
  Button,
  Card,
  FormRow,
  Modal,
  MultiSelect,
  PageHeader,
  Spinner,
  Toggle,
  ask,
  useToast,
} from '../components/ui';
import type { AdminGroup, AdminRole, AdminUser } from '../../../server/src/shared';

function useCrud(base: string, keys: string[]) {
  const qc = useQueryClient();
  const toast = useToast();
  const done = () => {
    for (const k of ['admin-users', 'admin-groups', 'admin-roles', 'directory', 'me', ...keys])
      void qc.invalidateQueries({ queryKey: [k] });
  };
  const save = useMutation({
    mutationFn: (d: { id?: string }) =>
      api(d.id ? `${base}/${d.id}` : base, { method: d.id ? 'PATCH' : 'POST', body: d }),
    onSuccess: () => {
      done();
      toast.ok(t('Saved'));
    },
    onError: toast.error,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`${base}/${id}`, { method: 'DELETE' }),
    onSuccess: done,
    onError: toast.error,
  });
  return { save, remove };
}

/** Memberships that single sign-on or SCIM set: ticked and locked in the editor, with the badge of where they come from. */
const lockedBy = (synced: { id: string; source: string }[]) =>
  Object.fromEntries(synced.map((x) => [x.id, <SourceBadge key={x.id} source={x.source} />]));
const SYNCED_TITLE = 'Comes from the identity provider and is changed there';
const SYNCED_HINT = 'Memberships marked SSO or SCIM come from the identity provider and are changed there.';

const SourceBadge = ({ source }: { source: string }) => (
  <Badge color={source === 'scim' ? 'purple' : source === 'oidc' ? 'blue' : 'gray'}>
    {source === 'scim' ? 'SCIM' : source === 'oidc' ? 'SSO' : 'local'}
  </Badge>
);

/**
 * A user as the dialog edits them. `synced` and `secondFactor` are shown and not sent. A new user has no id, and
 * none of what only an existing one can have: a deputy, an absence, a manager.
 */
type UserDraft = {
  id?: string;
  secondFactor?: boolean;
  name: string;
  email: string;
  active: boolean;
  deputyId?: string;
  managerId?: string;
  absentFrom?: string;
  absentUntil?: string;
  password?: string;
  roleIds: string[];
  groupIds: string[];
  synced: AdminUser['groups'];
};

export function AdminUsers() {
  const { me } = useApp();
  const users = useQuery({ queryKey: ['admin-users'], queryFn: () => api<AdminUser[]>('/api/admin/users') });
  const roles = useQuery({ queryKey: ['admin-roles'], queryFn: () => api<AdminRole[]>('/api/admin/roles') });
  const groups = useQuery({ queryKey: ['admin-groups'], queryFn: () => api<AdminGroup[]>('/api/admin/groups') });
  const { save, remove } = useCrud('/api/admin/users', []);
  const [edit, setEdit] = useState<UserDraft | null>(null);
  if (!users.data || !roles.data || !groups.data) return <Spinner />;
  const open = (u?: AdminUser) =>
    setEdit(
      u
        ? {
            id: u.id,
            secondFactor: u.secondFactor,
            name: u.name,
            email: u.email,
            active: u.active,
            deputyId: u.deputyId ?? '',
            managerId: u.managerId ?? '',
            absentFrom: u.absentFrom ?? '',
            absentUntil: u.absentUntil ?? '',
            password: '',
            roleIds: u.roles.map((r) => r.id),
            groupIds: u.groups.filter((g) => g.source === 'local').map((g) => g.id),
            synced: u.groups.filter((g) => g.source !== 'local'),
          }
        : { name: '', email: '', password: '', active: true, roleIds: [], groupIds: [], synced: [] },
    );
  const submit = () => {
    if (!edit) return;
    const { synced: _s, secondFactor: _f, ...d } = edit;
    if (!d.password) delete d.password;
    save.mutate(d, { onSuccess: () => setEdit(null) });
  };
  return (
    <>
      <PageHeader
        title={t('Users')}
        subtitle={t(
          'People who can sign in. Users from the identity provider are created by SCIM or at their first single sign-on.',
        )}
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => open()}>
            {t('New user')}
          </Button>
        }
      />
      <Card pad={false}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="border-b bg-zinc-50/60 dark:bg-zinc-800/30">
              <tr>
                <th className="th">{t('Name')}</th>
                <th className="th">{t('Roles')}</th>
                <th className="th">{t('Groups')}</th>
                <th className="th">{t('Source')}</th>
                <th className="th">{t('Last sign-in')}</th>
                <th className="th">{t('Status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {users.data.map((u) => (
                <tr
                  key={u.id}
                  className="cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/40"
                  onClick={() => open(u)}
                >
                  <td className="td">
                    <div className="font-medium">{u.name}</div>
                    <div className="text-xs text-zinc-500 dark:text-zinc-400">{u.email}</div>
                  </td>
                  <td className="td">
                    <div className="flex flex-wrap gap-1">
                      {u.roles.map((r) => (
                        <Badge key={r.id} color="blue">
                          {r.name}
                        </Badge>
                      ))}
                    </div>
                  </td>
                  <td className="td">
                    <div className="flex flex-wrap gap-1">
                      {u.groups.map((g) => (
                        <Badge key={g.id}>{g.name}</Badge>
                      ))}
                    </div>
                  </td>
                  <td className="td">
                    <div className="flex flex-wrap gap-1">
                      <SourceBadge source={u.source} />
                      {u.emergency && (
                        <Badge
                          color="amber"
                          title={t('Signs in with its password only. Single sign-on and SCIM never change it.')}
                        >
                          {t('Emergency administrator')}
                        </Badge>
                      )}
                    </div>
                  </td>
                  <td className="td text-zinc-500 tabular-nums dark:text-zinc-400">
                    {u.last_login_at ? fmtDateTime(u.last_login_at) : t('Never')}
                  </td>
                  <td className="td">
                    <Badge color={u.active ? 'green' : 'gray'}>{t(u.active ? 'Active' : 'Inactive')}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {edit && (
        <Modal
          title={edit.id ? edit.name.trim() || t('User') : t('New user')}
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.id && edit.id !== me.id && (
                <Button
                  variant="ghost"
                  className="mr-auto"
                  icon={<Trash2 className="size-4" />}
                  onClick={async () => {
                    if (
                      edit.id &&
                      (await ask({
                        title: `${t('Delete')}: ${edit.name}?`,
                        body: t(
                          'This person can no longer sign in. Records they own stay and lose their owner, open approvals assigned to them reach nobody.',
                        ),
                        action: t('Delete'),
                      }))
                    )
                      remove.mutate(edit.id, { onSuccess: () => setEdit(null) });
                  }}
                >
                  {t('Delete')}
                </Button>
              )}
              <Button onClick={() => setEdit(null)}>{t('Cancel')}</Button>
              <Button variant="primary" loading={save.isPending} onClick={submit}>
                {t('Save')}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormRow label={t('Name')} required>
                <input
                  className="input"
                  value={edit.name}
                  onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                />
              </FormRow>
              <FormRow label={t('Email')} required>
                <input
                  className="input"
                  type="email"
                  value={edit.email}
                  onChange={(e) => setEdit({ ...edit, email: e.target.value })}
                />
              </FormRow>
            </div>
            <FormRow
              label={edit.id ? t('Password (leave empty to keep)') : t('Password')}
              hint={t('At least 10 characters. Leave empty for accounts that only use single sign-on.')}
            >
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                value={edit.password}
                onChange={(e) => setEdit({ ...edit, password: e.target.value })}
              />
            </FormRow>
            <FormRow label={t('Roles')}>
              <MultiSelect
                options={roles.data}
                value={edit.roleIds}
                onChange={(v) => setEdit({ ...edit, roleIds: v })}
              />
            </FormRow>
            <FormRow label={t('Groups')} hint={edit.synced.length ? t(SYNCED_HINT) : undefined}>
              <MultiSelect
                options={groups.data}
                value={edit.groupIds}
                onChange={(v) => setEdit({ ...edit, groupIds: v })}
                locked={lockedBy(edit.synced)}
                lockedTitle={t(SYNCED_TITLE)}
              />
            </FormRow>
            {edit.id && (
              <div className="grid gap-3 sm:grid-cols-3">
                <FormRow label={t('Deputy')}>
                  <select
                    className="input"
                    value={edit.deputyId}
                    onChange={(e) => setEdit({ ...edit, deputyId: e.target.value })}
                  >
                    <option value="">—</option>
                    {(users.data ?? [])
                      .filter((u) => u.id !== edit.id && u.active)
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                  </select>
                </FormRow>
                <FormRow label={t('Away from')}>
                  <input
                    className="input"
                    type="date"
                    value={edit.absentFrom}
                    onChange={(e) => setEdit({ ...edit, absentFrom: e.target.value })}
                  />
                </FormRow>
                <FormRow label={t('Away until')}>
                  <input
                    className="input"
                    type="date"
                    value={edit.absentUntil}
                    min={edit.absentFrom || undefined}
                    onChange={(e) => setEdit({ ...edit, absentUntil: e.target.value })}
                  />
                </FormRow>
                <FormRow
                  label={t('Manager')}
                  hint={t("Reviews this person's access in a review by manager. Set by SCIM when Entra ID sends it.")}
                >
                  <select
                    className="input"
                    value={edit.managerId}
                    onChange={(e) => setEdit({ ...edit, managerId: e.target.value })}
                  >
                    <option value="">—</option>
                    {(users.data ?? [])
                      .filter((u) => u.id !== edit.id && u.active)
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                  </select>
                </FormRow>
              </div>
            )}
            {edit.id && (
              <Toggle checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} label={t('Active')} />
            )}
            {edit.id && edit.secondFactor && (
              <div className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                <span>
                  {t(
                    'This account has a second factor. Remove it if the person lost the phone and the recovery codes. They are signed out and sign in with the password alone.',
                  )}
                </span>
                <Button
                  size="sm"
                  onClick={async () => {
                    if (!(await ask(t('Remove second factor') + '?'))) return;
                    try {
                      await api(`/api/admin/users/${edit.id}/totp`, { method: 'DELETE' });
                      setEdit({ ...edit, secondFactor: false });
                      void users.refetch();
                    } catch (e) {
                      alert(errorText(e));
                    }
                  }}
                >
                  {t('Remove second factor')}
                </Button>
              </div>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

/** A group as the dialog edits it. `synced` is shown and not sent. */
type GroupDraft = {
  id?: string;
  name: string;
  description: string;
  external_id: string;
  roleIds: string[];
  memberIds: string[];
  synced: AdminGroup['members'];
};

export function AdminGroups() {
  const { directory } = useApp();
  const groups = useQuery({ queryKey: ['admin-groups'], queryFn: () => api<AdminGroup[]>('/api/admin/groups') });
  const roles = useQuery({ queryKey: ['admin-roles'], queryFn: () => api<AdminRole[]>('/api/admin/roles') });
  const { save, remove } = useCrud('/api/admin/groups', []);
  const [edit, setEdit] = useState<GroupDraft | null>(null);
  if (!groups.data || !roles.data) return <Spinner />;
  const open = (g?: AdminGroup) =>
    setEdit(
      g
        ? {
            id: g.id,
            name: g.name,
            description: g.description,
            external_id: g.external_id || '',
            roleIds: g.roles.map((r) => r.id),
            memberIds: g.members.filter((m) => m.source === 'local').map((m) => m.id),
            synced: g.members.filter((m) => m.source !== 'local'),
          }
        : { name: '', description: '', external_id: '', roleIds: [], memberIds: [], synced: [] },
    );
  const submit = () => {
    if (!edit) return;
    const { synced: _s, ...d } = edit;
    save.mutate(d, { onSuccess: () => setEdit(null) });
  };
  // The directory holds active users only. A member from the identity provider who is disabled is still a member.
  const members = edit
    ? [...directory.users, ...edit.synced.filter((m) => !directory.users.some((u) => u.id === m.id))].sort((a, b) =>
        a.name.localeCompare(b.name),
      )
    : [];
  return (
    <>
      <PageHeader
        title={t('Groups')}
        subtitle={t(
          'Groups carry roles. Groups from Entra ID arrive through SCIM, or are matched by their object ID at single sign-on.',
        )}
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => open()}>
            {t('New group')}
          </Button>
        }
      />
      <Card pad={false}>
        <table className="w-full">
          <thead className="border-b bg-zinc-50/60 dark:bg-zinc-800/30">
            <tr>
              <th className="th">{t('Name')}</th>
              <th className="th">{t('Roles')}</th>
              <th className="th">{t('Members')}</th>
              <th className="th">{t('Source')}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {groups.data.map((g) => (
              <tr
                key={g.id}
                className="cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/40"
                onClick={() => open(g)}
              >
                <td className="td">
                  <div className="font-medium">{g.name}</div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">{g.description || g.external_id}</div>
                </td>
                <td className="td">
                  <div className="flex flex-wrap gap-1">
                    {g.roles.length ? (
                      g.roles.map((r) => (
                        <Badge key={r.id} color="blue">
                          {r.name}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-xs text-amber-600">—</span>
                    )}
                  </div>
                </td>
                <td className="td tabular-nums">{g.members.length}</td>
                <td className="td">
                  <SourceBadge source={g.source} />
                </td>
              </tr>
            ))}
            {groups.data.length === 0 && (
              <tr>
                <td colSpan={4} className="td py-10 text-center text-zinc-500 dark:text-zinc-400">
                  {t('No entries yet')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
      {edit && (
        <Modal
          title={edit.id ? edit.name.trim() || t('Group') : t('New group')}
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.id && (
                <Button
                  variant="ghost"
                  className="mr-auto"
                  icon={<Trash2 className="size-4" />}
                  onClick={async () => {
                    if (
                      edit.id &&
                      (await ask({
                        title: `${t('Delete')}: ${edit.name}?`,
                        body: t(
                          'Its members lose the roles they have through this group. Approvals and restricted records that name it reach nobody.',
                        ),
                        action: t('Delete'),
                      }))
                    )
                      remove.mutate(edit.id, { onSuccess: () => setEdit(null) });
                  }}
                >
                  {t('Delete')}
                </Button>
              )}
              <Button onClick={() => setEdit(null)}>{t('Cancel')}</Button>
              <Button variant="primary" loading={save.isPending} onClick={submit}>
                {t('Save')}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <FormRow label={t('Name')} required>
              <input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </FormRow>
            <FormRow label={t('Description')}>
              <input
                className="input"
                value={edit.description}
                onChange={(e) => setEdit({ ...edit, description: e.target.value })}
              />
            </FormRow>
            <FormRow
              label={t('External ID')}
              hint={t('Object ID of the Entra group. Used to match the groups claim at single sign-on.')}
            >
              <input
                className="input font-mono text-xs"
                value={edit.external_id}
                onChange={(e) => setEdit({ ...edit, external_id: e.target.value })}
              />
            </FormRow>
            <FormRow label={t('Roles')}>
              <MultiSelect
                options={roles.data}
                value={edit.roleIds}
                onChange={(v) => setEdit({ ...edit, roleIds: v })}
              />
            </FormRow>
            <FormRow label={t('Members')} hint={edit.synced.length ? t(SYNCED_HINT) : undefined}>
              <MultiSelect
                options={members}
                value={edit.memberIds}
                onChange={(v) => setEdit({ ...edit, memberIds: v })}
                locked={lockedBy(edit.synced)}
                lockedTitle={t(SYNCED_TITLE)}
              />
            </FormRow>
          </div>
        </Modal>
      )}
    </>
  );
}

const ACTIONS = ['read', 'create', 'update', 'delete'];

export function AdminRoles() {
  const { meta } = useApp();
  const roles = useQuery({ queryKey: ['admin-roles'], queryFn: () => api<AdminRole[]>('/api/admin/roles') });
  const { save, remove } = useCrud('/api/admin/roles', []);
  // A new role has no id yet and is not built in.
  const [edit, setEdit] = useState<(Omit<AdminRole, 'id' | 'builtin'> & Partial<AdminRole>) | null>(null);
  if (!roles.data) return <Spinner />;
  const granted = edit?.permissions ?? [];
  const has = (p: string) => granted.includes(p) || granted.includes(p.split('.')[0] + '.*');
  const toggle = (p: string) => {
    if (!edit) return;
    // A wildcard is expanded first into every right it stands for, so single rights can be taken away again.
    const [m] = p.split('.');
    let list = granted.flatMap((x) =>
      x === `${m}.*` ? meta.permissions.filter((c) => c.key.startsWith(`${m}.`)).map((c) => c.key) : [x],
    );
    list = list.includes(p) ? list.filter((x) => x !== p) : [...list, p];
    setEdit({ ...edit, permissions: list });
  };
  const all = granted.includes('*');
  // Everything the table above has no box for. That includes rights of a register beyond the four actions, such as accepting a risk.
  const other = meta.permissions.filter(
    (p) => !meta.modules.some((m) => ACTIONS.some((a) => p.key === `${m.key}.${a}`)),
  );
  return (
    <>
      <PageHeader
        title={t('Roles')}
        subtitle={t('A role is a set of permissions. Assign roles to groups, or directly to users.')}
        actions={
          <Button
            variant="primary"
            icon={<Plus className="size-4" />}
            onClick={() => setEdit({ name: '', description: '', permissions: [] })}
          >
            {t('New role')}
          </Button>
        }
      />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {roles.data.map((r) => (
          <button
            key={r.id}
            onClick={() => setEdit({ ...r })}
            className="card p-5 text-left transition hover:border-brand-300 dark:hover:border-brand-700"
          >
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-semibold">{r.name}</h3>
              {r.builtin && <Badge>{t('Built-in')}</Badge>}
            </div>
            <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{r.description}</p>
            <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
              {r.permissions.includes('*')
                ? t('Everything (administrator)')
                : `${r.permissions.length} ${t('Permissions').toLowerCase()}`}
            </p>
          </button>
        ))}
      </div>
      {edit && (
        <Modal
          wide
          title={edit.id ? edit.name.trim() || t('Role') : t('New role')}
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.id && !edit.builtin && (
                <Button
                  variant="ghost"
                  className="mr-auto"
                  icon={<Trash2 className="size-4" />}
                  onClick={async () => {
                    if (
                      edit.id &&
                      (await ask({
                        title: `${t('Delete')}: ${edit.name}?`,
                        body: t('Everyone who has this role loses its permissions.'),
                        action: t('Delete'),
                      }))
                    )
                      remove.mutate(edit.id, { onSuccess: () => setEdit(null) });
                  }}
                >
                  {t('Delete')}
                </Button>
              )}
              <Button onClick={() => setEdit(null)}>{t('Cancel')}</Button>
              <Button
                variant="primary"
                loading={save.isPending}
                onClick={() => save.mutate(edit, { onSuccess: () => setEdit(null) })}
              >
                {t('Save')}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormRow label={t('Name')} required>
                <input
                  className="input"
                  disabled={edit.builtin}
                  value={edit.name}
                  onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                />
              </FormRow>
              <FormRow label={t('Description')}>
                <input
                  className="input"
                  value={edit.description}
                  onChange={(e) => setEdit({ ...edit, description: e.target.value })}
                />
              </FormRow>
            </div>
            <Toggle
              checked={all}
              onChange={(v) => setEdit({ ...edit, permissions: v ? ['*'] : [] })}
              label={t('Everything (administrator)')}
            />
            {!all && (
              <>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b">
                      <th className="py-2 text-left text-xs font-medium text-zinc-500 dark:text-zinc-400">
                        {t('Module')}
                      </th>
                      {[t('Read'), t('Create'), t('Update'), t('Delete')].map((a) => (
                        <th
                          key={a}
                          className="w-20 py-2 text-center text-xs font-medium text-zinc-500 dark:text-zinc-400"
                        >
                          {a}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {meta.modules.map((m) => (
                      <tr key={m.key}>
                        <td className="py-2">{L(m.labelPlural)}</td>
                        {ACTIONS.map((a) => (
                          <td key={a} className="text-center">
                            <input
                              type="checkbox"
                              className="size-4 accent-brand-600"
                              aria-label={`${L(m.labelPlural)} ${a}`}
                              checked={has(`${m.key}.${a}`)}
                              onChange={() => toggle(`${m.key}.${a}`)}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div>
                  <div className="label">{t('Other')}</div>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {other.map((p) => (
                      <label key={p.key} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="size-4 accent-brand-600"
                          checked={has(p.key)}
                          onChange={() => toggle(p.key)}
                        />
                        {L(p.label)}
                      </label>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

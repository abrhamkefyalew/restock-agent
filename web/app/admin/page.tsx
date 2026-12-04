'use client';

import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/Icon';
import { Card, ErrorState, PageHeader, SectionHeader, Spinner } from '@/components/ui';
import {
  AdminError,
  AdminUser,
  AuditRow,
  ROLES,
  Role,
  adminApi,
} from '@/lib/admin';

type Phase = 'loading' | 'setup' | 'login' | 'signed-in';

const roleHint: Record<Role, string> = {
  admin: 'Accounts, roles and the audit trail',
  manager: 'Approve, reject and confirm orders',
  viewer: 'Read-only access',
};

function when(value: string | null): string {
  if (!value) return 'never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

export default function AdminPage() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [me, setMe] = useState<AdminUser | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('manager');

  const loadAdminData = useCallback(async () => {
    const [userList, auditList] = await Promise.all([
      adminApi.get<{ users: AdminUser[] }>('/admin/users'),
      adminApi.get<{ rows: AuditRow[] }>('/admin/audit?limit=60'),
    ]);
    setUsers(userList.users);
    setAudit(auditList.rows);
  }, []);

  const boot = useCallback(async () => {
    setError(null);
    try {
      const status = await adminApi.get<{ needsSetup: boolean }>(
        '/admin/auth/setup',
      );
      if (status.needsSetup) {
        setPhase('setup');
        return;
      }
      const session = await adminApi.get<{ user: AdminUser }>('/admin/auth/me');
      setMe(session.user);
      setPhase('signed-in');
      if (session.user.role === 'admin') await loadAdminData();
    } catch (cause) {
      if (cause instanceof AdminError && cause.status === 401) {
        setPhase('login');
        return;
      }
      setError(cause instanceof Error ? cause.message : 'could not reach the API');
      setPhase('login');
    }
  }, [loadAdminData]);

  useEffect(() => {
    void boot();
  }, [boot]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const path =
        phase === 'setup' ? '/admin/auth/setup' : '/admin/auth/login';
      const body =
        phase === 'setup'
          ? { name: name.trim(), email: email.trim(), password }
          : { email: email.trim(), password };
      const result = await adminApi.post<{ user: AdminUser }>(path, body);
      setMe(result.user);
      setName('');
      setEmail('');
      setPassword('');
      setPhase('signed-in');
      if (result.user.role === 'admin') await loadAdminData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'sign in failed');
    } finally {
      setBusy(false);
    }
  };

  const createUser = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await adminApi.post('/admin/users', {
        name: name.trim(),
        email: email.trim(),
        password,
        role,
      });
      setName('');
      setEmail('');
      setPassword('');
      await loadAdminData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'could not create the account');
    } finally {
      setBusy(false);
    }
  };

  const patchUser = async (user: AdminUser, body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await adminApi.patch(`/admin/users/${user.id}`, body);
      await loadAdminData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'could not update the account');
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async (user: AdminUser) => {
    const next = window.prompt(`New password for ${user.email} (10+ characters)`);
    if (!next) return;
    await patchUser(user, { password: next });
  };

  const signOut = async () => {
    setBusy(true);
    try {
      await adminApi.post('/admin/auth/logout');
    } catch {
      /* the cookie is cleared locally anyway */
    } finally {
      setMe(null);
      setUsers([]);
      setAudit([]);
      setPassword('');
      setPhase('login');
      setBusy(false);
    }
  };

  if (phase === 'loading') {
    return (
      <div className="flex items-center gap-2 text-[12px] text-slate-500">
        <Spinner /> Checking the admin session...
      </div>
    );
  }

  if (phase === 'setup' || phase === 'login') {
    const settingUp = phase === 'setup';
    return (
      <>
        <PageHeader
          eyebrow="Admin"
          title={settingUp ? 'Create the first admin' : 'Sign in'}
          description={
            settingUp
              ? 'This is the only account that can be created without a session. It becomes the admin, and every later account is created from this screen.'
              : 'Accounts, roles and the audit trail are stored in a local SQLite database, not in the Google Sheet.'
          }
        />
        <Card className="max-w-md p-5">
          <form onSubmit={submit} className="space-y-3">
            {settingUp && (
              <label className="block">
                <span className="text-[11px] font-semibold text-slate-600">
                  Full name
                </span>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                  maxLength={80}
                  className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-[12px] outline-none focus:border-emerald-400"
                />
              </label>
            )}
            <label className="block">
              <span className="text-[11px] font-semibold text-slate-600">Email</span>
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                autoComplete="username"
                className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-[12px] outline-none focus:border-emerald-400"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-semibold text-slate-600">
                Password
              </span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={settingUp ? 10 : 8}
                autoComplete={settingUp ? 'new-password' : 'current-password'}
                className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-[12px] outline-none focus:border-emerald-400"
              />
              <span className="mt-1 block text-[11px] text-slate-400">
                {settingUp
                  ? 'At least 10 characters. Stored as a scrypt hash, never as text.'
                  : 'Eight or more characters.'}
              </span>
            </label>

            {error && (
              <p className="rounded-lg bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-[12px] font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
            >
              {busy ? <Spinner /> : <Icon name="shield" className="h-3.5 w-3.5" />}
              {settingUp ? 'Create admin account' : 'Sign in'}
            </button>
          </form>
        </Card>
      </>
    );
  }

  const isAdmin = me?.role === 'admin';

  return (
    <>
      <PageHeader
        eyebrow="Admin"
        title="Access and audit"
        description="Who can use the control tower, and what they did. Every write in this area is recorded."
        actions={
          <div className="flex items-center gap-2">
            <a
              href="/admin/catalog"
              className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-3 py-2 text-[12px] font-semibold text-slate-600 transition hover:border-slate-300"
            >
              Master data
            </a>
            <button
              onClick={signOut}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-3 py-2 text-[12px] font-semibold text-slate-600 transition hover:border-slate-300 disabled:opacity-60"
            >
              Sign out
            </button>
          </div>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[13px] font-semibold text-ink">{me?.name}</p>
                <p className="text-[11px] text-slate-500">{me?.email}</p>
              </div>
              <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
                {me?.role}
              </span>
            </div>
            <p className="mt-2 text-[11px] text-slate-500">
              {me ? roleHint[me.role] : null}
            </p>
          </Card>

          {!isAdmin ? (
            <Card className="p-5">
              <p className="text-[12px] text-slate-600">
                Account management is limited to the admin role. You can still use
                the control tower with your current permissions.
              </p>
            </Card>
          ) : (
            <>
              <Card>
                <SectionHeader
                  title="Accounts"
                  subtitle="Disabling an account is a soft delete: the row stays for the audit trail and the sessions are revoked."
                />
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[12px]">
                    <thead className="bg-[#fafbf9] text-[10px] uppercase tracking-wide text-slate-400">
                      <tr>
                        <th className="px-4 py-2 font-semibold">Person</th>
                        <th className="px-4 py-2 font-semibold">Role</th>
                        <th className="px-4 py-2 font-semibold">Status</th>
                        <th className="px-4 py-2 font-semibold">Last sign-in</th>
                        <th className="px-4 py-2 text-right font-semibold">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {users.map((user) => (
                        <tr key={user.id} className="align-middle">
                          <td className="px-4 py-2.5">
                            <p className="font-semibold text-ink">{user.name}</p>
                            <p className="text-[11px] text-slate-500">{user.email}</p>
                          </td>
                          <td className="px-4 py-2.5">
                            <select
                              value={user.role}
                              disabled={busy}
                              onChange={(event) =>
                                patchUser(user, { role: event.target.value })
                              }
                              className="rounded-lg border border-line px-2 py-1 text-[11px] outline-none focus:border-emerald-400"
                            >
                              {ROLES.map((value) => (
                                <option key={value} value={value}>
                                  {value}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-4 py-2.5">
                            <span
                              className={
                                user.active
                                  ? 'rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700'
                                  : 'rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500'
                              }
                            >
                              {user.active ? 'active' : 'disabled'}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-[11px] text-slate-500">
                            {when(user.lastLoginAt)}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <div className="flex justify-end gap-1.5">
                              <button
                                onClick={() => resetPassword(user)}
                                disabled={busy}
                                className="rounded-md border border-line px-2 py-1 text-[10px] font-semibold text-slate-600 transition hover:border-slate-300 disabled:opacity-60"
                              >
                                Password
                              </button>
                              <button
                                onClick={() =>
                                  patchUser(user, { active: !user.active })
                                }
                                disabled={busy}
                                className={
                                  user.active
                                    ? 'rounded-md border border-line px-2 py-1 text-[10px] font-semibold text-rose-600 transition hover:border-rose-200 disabled:opacity-60'
                                    : 'rounded-md border border-line px-2 py-1 text-[10px] font-semibold text-emerald-700 transition hover:border-emerald-200 disabled:opacity-60'
                                }
                              >
                                {user.active ? 'Disable' : 'Enable'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>

              <Card>
                <SectionHeader
                  title="Create an account"
                  subtitle="There is no public sign-up. An admin creates every account."
                />
                <form onSubmit={createUser} className="grid gap-3 p-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="text-[11px] font-semibold text-slate-600">
                      Full name
                    </span>
                    <input
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      required
                      maxLength={80}
                      className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-[12px] outline-none focus:border-emerald-400"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-semibold text-slate-600">
                      Email
                    </span>
                    <input
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      required
                      className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-[12px] outline-none focus:border-emerald-400"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-semibold text-slate-600">
                      Temporary password
                    </span>
                    <input
                      type="password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      required
                      minLength={10}
                      autoComplete="new-password"
                      className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-[12px] outline-none focus:border-emerald-400"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] font-semibold text-slate-600">
                      Role
                    </span>
                    <select
                      value={role}
                      onChange={(event) => setRole(event.target.value as Role)}
                      className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-[12px] outline-none focus:border-emerald-400"
                    >
                      {ROLES.map((value) => (
                        <option key={value} value={value}>
                          {value} - {roleHint[value]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-[12px] font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
                    >
                      {busy ? <Spinner /> : <Icon name="check" className="h-3.5 w-3.5" />}
                      Create account
                    </button>
                  </div>
                </form>
              </Card>
            </>
          )}
        </div>

        <div className="space-y-4">
          {error && <ErrorState message={error} onRetry={() => void boot()} />}
          {isAdmin && (
            <Card>
              <SectionHeader
                title="Audit trail"
                subtitle="Newest first. Sign-ins, account changes and failures."
              />
              <ul className="divide-y divide-line">
                {audit.length === 0 && (
                  <li className="px-4 py-3 text-[11px] text-slate-400">
                    No entries yet.
                  </li>
                )}
                {audit.map((row) => (
                  <li key={row.id} className="px-4 py-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-[11px] font-semibold text-ink">
                        {row.action}
                      </p>
                      <p className="shrink-0 text-[10px] text-slate-400">
                        {when(row.at)}
                      </p>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {row.actorEmail ?? 'anonymous'}
                      {row.detail ? ` - ${row.detail}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

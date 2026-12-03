'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/Icon';
import { Card, ErrorState, PageHeader, SectionHeader, Spinner } from '@/components/ui';
import { AdminError, adminApi } from '@/lib/admin';

type EntityKey = 'products' | 'suppliers' | 'quotes' | 'budgets';

interface FieldDef {
  name: string;
  type: 'text' | 'int' | 'money' | 'percent' | 'date' | 'email' | 'bool' | 'ref';
  label: string;
  required?: boolean;
  min?: number;
  max?: number;
  maxLength?: number;
  ref?: EntityKey;
  hint?: string;
  createOnly?: boolean;
}

interface CatalogRow {
  __id: string;
  __archived?: boolean;
  __status?: string;
  __margin?: string;
  __score?: string;
  __landed?: string;
  [key: string]: string | boolean | undefined;
}

interface CatalogList {
  entity: EntityKey;
  title: string;
  subtitle: string;
  idColumns: string[];
  fields: FieldDef[];
  canCreate: boolean;
  createBlockedReason?: string;
  canDelete: boolean;
  deleteBlockedReason?: string;
  softDeleteLabel?: string;
  rows: CatalogRow[];
}

const TABS: Array<{ key: EntityKey; label: string }> = [
  { key: 'products', label: 'Products' },
  { key: 'suppliers', label: 'Suppliers' },
  { key: 'quotes', label: 'Quotes' },
  { key: 'budgets', label: 'Budgets' },
];

const blankForm = (fields: FieldDef[]): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const field of fields) {
    out[field.name] = field.type === 'bool' ? 'true' : '';
  }
  return out;
};

export default function CatalogPage() {
  const [entity, setEntity] = useState<EntityKey>('products');
  const [list, setList] = useState<CatalogList | null>(null);
  const [refs, setRefs] = useState<Record<string, string[]>>({});
  const [form, setForm] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<CatalogRow | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (key: EntityKey) => {
    setError(null);
    try {
      const data = await adminApi.get<CatalogList>(`/admin/catalog/${key}`);
      setList(data);
      setForm(blankForm(data.fields));
      setEditing(null);

      const wanted = new Set(
        data.fields.filter((field) => field.ref).map((field) => field.ref as string),
      );
      const next: Record<string, string[]> = {};
      await Promise.all(
        [...wanted].map(async (ref) => {
          const target = await adminApi.get<CatalogList>(`/admin/catalog/${ref}`);
          next[ref] = target.rows.map((row) => String(row.__id));
        }),
      );
      setRefs(next);
    } catch (cause) {
      if (cause instanceof AdminError && cause.status === 401) {
        window.location.href = '/admin';
        return;
      }
      setError(cause instanceof Error ? cause.message : 'could not load master data');
    }
  }, []);

  useEffect(() => {
    void load(entity);
  }, [entity, load]);

  const columns = useMemo(() => {
    if (!list) return [];
    const identity = list.idColumns.filter(
      (column) => !list.fields.some((field) => field.name === column),
    );
    const editable = list.fields.slice(0, 5).map((field) => field.name);
    return [...identity, ...editable];
  }, [list]);

  const startCreate = () => {
    if (!list) return;
    setEditing(null);
    setForm(blankForm(list.fields));
    setOpen(true);
    setNotice(null);
    setError(null);
  };

  const startEdit = (row: CatalogRow) => {
    if (!list) return;
    setEditing(row);
    const next: Record<string, string> = {};
    for (const field of list.fields) {
      const value = row[field.name];
      next[field.name] =
        field.type === 'bool'
          ? value === 'true' || value === true
            ? 'true'
            : 'false'
          : String(value ?? '');
    }
    setForm(next);
    setOpen(true);
    setNotice(null);
    setError(null);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!list) return;
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, string> = {};
      for (const field of list.fields) {
        if (editing && field.createOnly) continue;
        const value = form[field.name] ?? '';
        if (value === '' && !field.required) continue;
        body[field.name] = value;
      }

      if (editing) {
        await adminApi.patch(
          `/admin/catalog/${entity}/${encodeURIComponent(editing.__id)}`,
          body,
        );
        setNotice('Saved. The change is in the Sheet and in the activity log.');
      } else {
        await adminApi.post(`/admin/catalog/${entity}`, body);
        setNotice('Created. The row is live for the next scan.');
      }
      setOpen(false);
      await load(entity);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'could not save');
    } finally {
      setBusy(false);
    }
  };

  const toggleArchive = async (row: CatalogRow) => {
    if (!list) return;
    const archiving = !row.__archived;
    if (
      archiving &&
      !window.confirm(
        `Archive ${row.__id}? The row stays for history and the audit trail, and the scan stops using it.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (archiving) {
        await adminApi.remove(
          `/admin/catalog/${entity}/${encodeURIComponent(row.__id)}`,
        );
        setNotice(`${row.__id} archived. Nothing was deleted.`);
      } else {
        await adminApi.post(
          `/admin/catalog/${entity}/${encodeURIComponent(row.__id)}/restore`,
        );
        setNotice(`${row.__id} restored.`);
      }
      await load(entity);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'could not change the row');
    } finally {
      setBusy(false);
    }
  };

  const renderInput = (field: FieldDef) => {
    const value = form[field.name] ?? '';
    const change = (next: string) =>
      setForm((current) => ({ ...current, [field.name]: next }));
    const className =
      'mt-1 w-full rounded-lg border border-line px-3 py-2 text-[12px] outline-none focus:border-emerald-400 disabled:bg-slate-50 disabled:text-slate-400';
    const locked = Boolean(editing && field.createOnly);

    if (field.type === 'bool') {
      return (
        <select
          value={value}
          onChange={(event) => change(event.target.value)}
          className={className}
        >
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
      );
    }
    if (field.type === 'ref') {
      const options = refs[field.ref ?? ''] ?? [];
      return (
        <select
          value={value}
          onChange={(event) => change(event.target.value)}
          className={className}
          required={field.required}
        >
          <option value="">Select...</option>
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      );
    }
    return (
      <input
        type={field.type === 'date' ? 'date' : field.type === 'text' || field.type === 'email' ? 'text' : 'number'}
        step={field.type === 'money' ? '0.01' : field.type === 'int' || field.type === 'percent' ? '1' : undefined}
        min={field.min}
        max={field.max}
        maxLength={field.maxLength}
        value={value}
        onChange={(event) => change(event.target.value)}
        required={field.required && !locked}
        disabled={locked}
        className={className}
      />
    );
  };

  return (
    <>
      <PageHeader
        eyebrow="Admin"
        title="Master data"
        description="Products, suppliers, quotes and budgets are written here, through the API, with validation. The Google Sheet stays the store, but it is no longer an editing surface."
        actions={
          list?.canCreate ? (
            <button
              onClick={startCreate}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-[12px] font-semibold text-white transition hover:bg-emerald-700"
            >
              <Icon name="check" className="h-3.5 w-3.5" />
              Add {list.title.replace(/s$/, '').toLowerCase()}
            </button>
          ) : null
        }
      />

      <div className="mb-4 flex flex-wrap gap-1.5">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setEntity(tab.key)}
            className={
              tab.key === entity
                ? 'rounded-lg bg-ink px-3 py-1.5 text-[12px] font-semibold text-white'
                : 'rounded-lg border border-line bg-white px-3 py-1.5 text-[12px] font-semibold text-slate-600 hover:border-slate-300'
            }
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="mb-3">
          <ErrorState message={error} onRetry={() => void load(entity)} />
        </div>
      )}
      {notice && (
        <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-[11px] text-emerald-800">
          {notice}
        </p>
      )}

      {open && list && (
        <Card className="mb-4">
          <SectionHeader
            title={editing ? `Edit ${editing.__id}` : `New ${list.title.toLowerCase().replace(/s$/, '')}`}
            subtitle={
              editing
                ? 'Only the fields you change are written. Identity columns and measured values are locked.'
                : 'Everything is checked before it reaches the Sheet: types, ranges, references and required fields.'
            }
          />
          <form onSubmit={submit} className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
            {list.fields.map((field) => (
              <label key={field.name} className="block">
                <span className="text-[11px] font-semibold text-slate-600">
                  {field.label}
                  {field.required ? ' *' : ''}
                </span>
                {renderInput(field)}
                {field.hint && (
                  <span className="mt-1 block text-[10px] leading-relaxed text-slate-400">
                    {field.hint}
                  </span>
                )}
              </label>
            ))}
            <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-[12px] font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
              >
                {busy ? <Spinner /> : <Icon name="check" className="h-3.5 w-3.5" />}
                {editing ? 'Save changes' : 'Create'}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg border border-line bg-white px-3 py-2 text-[12px] font-semibold text-slate-600 hover:border-slate-300"
              >
                Cancel
              </button>
            </div>
          </form>
        </Card>
      )}

      {!list && !error && (
        <div className="flex items-center gap-2 text-[12px] text-slate-500">
          <Spinner /> Loading master data...
        </div>
      )}

      {list && (
        <Card>
          <SectionHeader title={list.title} subtitle={list.subtitle} />
          {list.rows.length === 0 ? (
            <p className="px-4 py-4 text-[12px] text-slate-400">No rows yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12px]">
                <thead className="bg-[#fafbf9] text-[10px] uppercase tracking-wide text-slate-400">
                  <tr>
                    {columns.map((column) => (
                      <th key={column} className="px-3 py-2 font-semibold">
                        {column.replace(/_/g, ' ')}
                      </th>
                    ))}
                    <th className="px-3 py-2 font-semibold">State</th>
                    <th className="px-3 py-2 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {list.rows.map((row) => (
                    <tr key={row.__id} className={row.__archived ? 'bg-slate-50/70' : ''}>
                      {columns.map((column) => (
                        <td key={column} className="px-3 py-2 text-slate-600">
                          {String(row[column] ?? '') || '-'}
                        </td>
                      ))}
                      <td className="px-3 py-2">
                        <span
                          className={
                            row.__archived
                              ? 'rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600'
                              : 'rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700'
                          }
                        >
                          {row.__archived ? list.softDeleteLabel ?? 'archived' : 'active'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="flex justify-end gap-1.5">
                          <button
                            onClick={() => startEdit(row)}
                            className="rounded-md border border-line px-2 py-1 text-[10px] font-semibold text-slate-600 hover:border-slate-300"
                          >
                            Edit
                          </button>
                          {list.canDelete && (
                            <button
                              onClick={() => toggleArchive(row)}
                              disabled={busy}
                              className={
                                row.__archived
                                  ? 'rounded-md border border-line px-2 py-1 text-[10px] font-semibold text-emerald-700 hover:border-emerald-200 disabled:opacity-60'
                                  : 'rounded-md border border-line px-2 py-1 text-[10px] font-semibold text-rose-600 hover:border-rose-200 disabled:opacity-60'
                              }
                            >
                              {row.__archived ? 'Restore' : 'Archive'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!list.canDelete && list.deleteBlockedReason && (
            <p className="border-t border-line px-4 py-3 text-[11px] leading-relaxed text-slate-500">
              No delete: {list.deleteBlockedReason}
            </p>
          )}
        </Card>
      )}
    </>
  );
}

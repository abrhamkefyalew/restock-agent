import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ActivityService } from '../activity/activity.service';
import { SheetsService } from '../sheets/sheets.service';
import { SheetRow, Table, toValues } from '../sheets/table';
import {
  ENTITIES,
  EntityDef,
  EntityKey,
  FieldDef,
  entityDef,
} from './catalog.defs';

export type CatalogRow = Record<string, string | boolean>;

export interface CatalogList {
  entity: EntityKey;
  title: string;
  subtitle: string;
  idColumns: string[];
  fields: Array<{ name: string } & FieldDef>;
  canCreate: boolean;
  createBlockedReason?: string;
  canDelete: boolean;
  deleteBlockedReason?: string;
  softDeleteLabel?: string;
  rows: CatalogRow[];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

const isBlank = (value: string | undefined): boolean =>
  value === undefined || value.trim() === '';

const toObject = (table: Table, row: SheetRow): Record<string, string> => {
  const out: Record<string, string> = {};
  table.header.forEach((key, index) => {
    out[key] = row.values[index] ?? '';
  });
  return out;
};

@Injectable()
export class CatalogService {
  constructor(
    private readonly sheets: SheetsService,
    private readonly activity: ActivityService,
  ) {}

  async list(entity: string): Promise<CatalogList> {
    const def = this.require(entity);
    const { table, rows } = await this.read(def);

    return {
      entity: def.key,
      title: def.title,
      subtitle: def.subtitle,
      idColumns: def.idColumns,
      fields: Object.entries(def.fields).map(([name, field]) => ({
        name,
        ...field,
      })),
      canCreate: !def.createDisabled,
      createBlockedReason: def.createDisabled,
      canDelete: Boolean(def.softDelete),
      deleteBlockedReason: def.deleteDisabled,
      softDeleteLabel: def.softDelete?.label,
      rows: rows
        .map((row) => this.toRow(def, table, row))
        .filter((row): row is CatalogRow => row !== null),
    };
  }

  async create(
    entity: string,
    body: Record<string, unknown>,
    actor: string,
  ): Promise<CatalogRow> {
    const def = this.require(entity);
    if (def.createDisabled) throw new BadRequestException(def.createDisabled);

    const patch = this.accept(def, body, true);
    const { table, rows } = await this.read(def);

    if (def.idPrefix && def.idColumn) {
      patch[def.idColumn] = this.nextId(def, table, rows);
    }

    for (const column of def.idColumns) {
      if (isBlank(patch[column])) {
        throw new BadRequestException(`${column} is required`);
      }
    }

    const id = this.idOf(def, table, patch);
    if (rows.some((row) => this.idOf(def, table, toObject(table, row)) === id)) {
      throw new BadRequestException(`${id} already exists`);
    }

    await this.checkRefs(def, patch);

    const object: Record<string, string> = {
      ...(def.createDefaults ?? {}),
      ...patch,
    };
    if (def.derive) Object.assign(object, def.derive(object));

    await this.sheets.appendRow(def.tab, toValues(table.header, object));
    await this.audit('catalog.create', def, id, actor, `created ${def.key}`);

    return this.reload(def, id);
  }

  async update(
    entity: string,
    id: string,
    body: Record<string, unknown>,
    actor: string,
  ): Promise<CatalogRow> {
    const def = this.require(entity);
    const patch = this.accept(def, body, false);
    if (Object.keys(patch).length === 0) {
      throw new BadRequestException('nothing to update');
    }

    const { table, rows } = await this.read(def);
    const found = this.find(def, table, rows, id);
    const current = toObject(table, found);

    await this.checkRefs(def, patch);

    const merged: Record<string, string> = { ...current, ...patch };
    if (def.derive) Object.assign(merged, def.derive(merged));

    const changes = Object.keys(patch)
      .map((column) =>
        current[column] === merged[column]
          ? null
          : `${column}: ${current[column] || '(empty)'} -> ${merged[column] || '(empty)'}`,
      )
      .filter(Boolean)
      .join('; ');

    await this.sheets.updateRow(
      def.tab,
      found.rowNumber,
      toValues(table.header, merged),
    );
    await this.audit('catalog.update', def, id, actor, changes || 'no change');

    return this.reload(def, id);
  }

  async softDelete(
    entity: string,
    id: string,
    actor: string,
  ): Promise<CatalogRow> {
    const def = this.require(entity);
    const soft = def.softDelete;
    if (!soft) {
      throw new BadRequestException(
        def.deleteDisabled ?? 'this entity cannot be deleted',
      );
    }

    const { table, rows } = await this.read(def);
    const found = this.find(def, table, rows, id);
    const merged = {
      ...toObject(table, found),
      [soft.column]: soft.value,
    };

    await this.sheets.updateRow(
      def.tab,
      found.rowNumber,
      toValues(table.header, merged),
    );
    await this.audit(
      'catalog.delete',
      def,
      id,
      actor,
      `marked ${soft.label} (${soft.column}=${soft.value}); the row is kept`,
    );

    return this.reload(def, id);
  }

  async restore(entity: string, id: string, actor: string): Promise<CatalogRow> {
    const def = this.require(entity);
    const soft = def.softDelete;
    if (!soft) {
      throw new BadRequestException('this entity cannot be restored');
    }

    const { table, rows } = await this.read(def);
    const found = this.find(def, table, rows, id);
    const merged = {
      ...toObject(table, found),
      [soft.column]: soft.restore,
    };

    await this.sheets.updateRow(
      def.tab,
      found.rowNumber,
      toValues(table.header, merged),
    );
    await this.audit('catalog.restore', def, id, actor, 'restored');

    return this.reload(def, id);
  }

  /** Reject anything that is not a declared writable field, then validate it. */
  private accept(
    def: EntityDef,
    body: Record<string, unknown>,
    creating: boolean,
  ): Record<string, string> {
    const out: Record<string, string> = {};

    for (const [key, raw] of Object.entries(body ?? {})) {
      const field = def.fields[key];
      if (!field) {
        throw new BadRequestException(
          `"${key}" is not a writable field on ${def.key}`,
        );
      }
      if (field.createOnly && !creating) {
        throw new BadRequestException(
          `"${key}" is the identity of a ${def.key} row and cannot be changed`,
        );
      }
      const value = this.check(key, field, raw, creating);
      if (value !== null) out[key] = value;
    }

    if (creating) {
      for (const [key, field] of Object.entries(def.fields)) {
        if (field.required && isBlank(out[key])) {
          throw new BadRequestException(`${key} is required`);
        }
      }
    }

    return out;
  }

  private check(
    key: string,
    field: FieldDef,
    raw: unknown,
    creating: boolean,
  ): string | null {
    if (raw === undefined) return null;
    if (raw === null) {
      if (field.required) throw new BadRequestException(`${key} is required`);
      return '';
    }

    if (field.type === 'bool') {
      if (typeof raw === 'boolean') return raw ? 'true' : 'false';
      const text = String(raw).trim().toLowerCase();
      if (text === 'true' || text === 'false') return text;
      throw new BadRequestException(`${key} must be true or false`);
    }

    if (typeof raw === 'number' && !Number.isFinite(raw)) {
      throw new BadRequestException(`${key} must be a finite number`);
    }

    const text = String(raw).trim();
    if (text === '') {
      if (field.required) throw new BadRequestException(`${key} is required`);
      return '';
    }

    const limit = field.maxLength ?? 200;
    if (text.length > limit) {
      throw new BadRequestException(`${key} must be at most ${limit} characters`);
    }
    if (/[\u0000-\u001f\u007f]/.test(text)) {
      throw new BadRequestException(`${key} contains a control character`);
    }

    switch (field.type) {
      case 'int':
      case 'percent': {
        if (!/^\d+$/.test(text)) {
          throw new BadRequestException(`${key} must be a whole number`);
        }
        const value = Number(text);
        const min = field.min ?? 0;
        const max = field.type === 'percent' ? (field.max ?? 100) : field.max;
        if (value < min || (max !== undefined && value > max)) {
          throw new BadRequestException(
            `${key} must be between ${min} and ${max ?? 'no limit'}`,
          );
        }
        return String(value);
      }
      case 'money': {
        if (!/^\d+(\.\d{1,2})?$/.test(text)) {
          throw new BadRequestException(
            `${key} must be a positive amount with at most two decimals`,
          );
        }
        const value = Number(text);
        if (field.min !== undefined && value < field.min) {
          throw new BadRequestException(`${key} must be at least ${field.min}`);
        }
        if (field.max !== undefined && value > field.max) {
          throw new BadRequestException(`${key} must be at most ${field.max}`);
        }
        return String(value);
      }
      case 'date': {
        if (!DATE.test(text) || Number.isNaN(new Date(text).getTime())) {
          throw new BadRequestException(`${key} must be a date like 2026-12-31`);
        }
        return text;
      }
      case 'email': {
        if (!EMAIL.test(text)) {
          throw new BadRequestException(`${key} must be an email address`);
        }
        return text.toLowerCase();
      }
      default:
        if (key === 'period' && !PERIOD.test(text)) {
          throw new BadRequestException(`${key} must look like 2026-12`);
        }
        return text;
    }
  }

  /** A reference must point at a row that exists; a dangling id is a data bug. */
  private async checkRefs(
    def: EntityDef,
    patch: Record<string, string>,
  ): Promise<void> {
    for (const [key, field] of Object.entries(def.fields)) {
      if (field.type !== 'ref' || !field.ref) continue;
      const value = patch[key];
      if (isBlank(value)) continue;

      const target = ENTITIES[field.ref];
      const { table, rows } = await this.read(target);
      const exists = rows.some(
        (row) => this.idOf(target, table, toObject(table, row)) === value,
      );
      if (!exists) {
        throw new BadRequestException(
          `${key} "${value}" does not exist in ${field.ref}`,
        );
      }
    }
  }

  private async read(
    def: EntityDef,
  ): Promise<{ table: Table; rows: SheetRow[] }> {
    const table = await this.sheets.readTable(def.tab);
    return { table, rows: table.rows };
  }

  private idOf(
    def: EntityDef,
    table: Table,
    values: Record<string, string>,
  ): string {
    return def.idColumns.map((column) => values[column] ?? '').join('|');
  }

  private find(
    def: EntityDef,
    table: Table,
    rows: SheetRow[],
    id: string,
  ): SheetRow {
    const found = rows.find(
      (row) => this.idOf(def, table, toObject(table, row)) === id,
    );
    if (!found) throw new NotFoundException(`${id} not found`);
    return found;
  }

  private async reload(def: EntityDef, id: string): Promise<CatalogRow> {
    const { table, rows } = await this.read(def);
    return this.toRow(def, table, this.find(def, table, rows, id)) as CatalogRow;
  }

  private toRow(
    def: EntityDef,
    table: Table,
    row: SheetRow,
  ): CatalogRow | null {
    const object = toObject(table, row);
    const id = this.idOf(def, table, object);
    if (isBlank(id.replace(/\|/g, ''))) return null;

    const out: CatalogRow = { __id: id };
    for (const column of def.idColumns) out[column] = object[column] ?? '';
    for (const key of Object.keys(def.fields)) out[key] = object[key] ?? '';
    if (def.softDelete) {
      out.__archived = object[def.softDelete.column] === def.softDelete.value;
    }
    // Read-only context worth showing next to the editable fields.
    if (def.key === 'products') {
      out.__status = object.status ?? '';
      out.__margin = object.gross_margin_pct ?? '';
    }
    if (def.key === 'suppliers') out.__score = object.rating ?? '';
    if (def.key === 'quotes') out.__landed = object.landed_cost_etb ?? '';
    return out;
  }

  private nextId(def: EntityDef, table: Table, rows: SheetRow[]): string {
    let max = 0;
    for (const row of rows) {
      const raw = toObject(table, row)[def.idColumn ?? ''] ?? '';
      const value = Number(raw.replace(/\D/g, ''));
      if (Number.isFinite(value) && value > max) max = value;
    }
    const next = max + 1;
    return `${def.idPrefix}${String(next).padStart(def.idPadding ?? 2, '0')}`;
  }

  private async audit(
    action: string,
    def: EntityDef,
    id: string,
    actor: string,
    detail: string,
  ): Promise<void> {
    await this.activity.log('human', action, def.key, id, `by ${actor}: ${detail}`);
  }

  private require(entity: string): EntityDef {
    const def = entityDef(entity);
    if (!def) {
      throw new NotFoundException(
        `unknown entity "${entity}"; try products, suppliers, quotes or budgets`,
      );
    }
    return def;
  }
}

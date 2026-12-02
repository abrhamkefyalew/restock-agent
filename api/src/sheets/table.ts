export interface SheetRow {
  /** Sheet row number, 1 based. Row 1 is the header. */
  rowNumber: number;
  values: string[];
}

export interface Table {
  header: string[];
  rows: SheetRow[];
}

export function toObjects(table: Table): Array<Record<string, string>> {
  return table.rows.map((row) => {
    const obj: Record<string, string> = {};
    table.header.forEach((key, i) => {
      obj[key] = row.values[i] ?? '';
    });
    return obj;
  });
}

/** Aligns an object to the sheet's column order so a write can never shift columns. */
export function toValues(
  header: string[],
  obj: Record<string, string | number | boolean | null | undefined>,
): string[] {
  return header.map((key) => {
    const value = obj[key];
    if (value === undefined || value === null) return '';
    return String(value);
  });
}

export const padRow = (values: string[], width: number): string[] => {
  const out = values.slice(0, width);
  while (out.length < width) out.push('');
  return out;
};

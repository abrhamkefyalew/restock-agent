export const num = (value: string | number | undefined | null): number => {
  if (value === undefined || value === null || value === '') return 0;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : 0;
};

export const str = (value: string | number | undefined | null): string =>
  value === undefined || value === null ? '' : String(value).trim();

/** Like num, but keeps "missing" distinct from zero. */
export const optNum = (
  value: string | number | undefined | null,
): number | undefined => {
  if (value === undefined || value === null) return undefined;
  const raw = String(value).trim();
  if (raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
};

export const bool = (value: string | number | undefined | null): boolean => {
  const v = str(value).toLowerCase();
  return v === 'true' || v === 'yes' || v === '1';
};

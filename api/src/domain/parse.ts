export const num = (value: string | number | undefined | null): number => {
  if (value === undefined || value === null || value === '') return 0;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : 0;
};

export const str = (value: string | number | undefined | null): string =>
  value === undefined || value === null ? '' : String(value).trim();

export const bool = (value: string | number | undefined | null): boolean => {
  const v = str(value).toLowerCase();
  return v === 'true' || v === 'yes' || v === '1';
};

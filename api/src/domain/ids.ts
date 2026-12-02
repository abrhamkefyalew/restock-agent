const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

export function stamp(date = new Date()): string {
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`
  );
}

export function newRunId(date = new Date()): string {
  return `RUN-${stamp(date)}`;
}

export function newPoId(sequence: number, date = new Date()): string {
  const day = `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
  return `PO-${day}-${pad(sequence, 4)}`;
}

export function isoNow(date = new Date()): string {
  return date.toISOString();
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

export function dateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

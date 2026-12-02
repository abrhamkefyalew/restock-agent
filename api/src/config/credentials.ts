import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * The credential file is referenced from .env relative to the repo root, but the
 * process may be started from api/, from the repo root, or from /app in Docker.
 * Try the sensible locations rather than making the operator remember one.
 */
export function resolveCredentialFile(configured: string): string {
  const candidates = new Set<string>();

  const add = (p: string) => candidates.add(path.resolve(p));

  add(configured);
  for (const base of [process.cwd(), path.resolve(__dirname, '../../..'), '/app']) {
    add(path.join(base, configured));
    add(path.join(base, 'secrets', path.basename(configured)));
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  throw new Error(
    `Service account key not found. Looked in:\n${[...candidates].join('\n')}`,
  );
}

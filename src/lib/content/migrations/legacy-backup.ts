import { mkdir, open, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

/**
 * Backups of `skills:migrate --delete-legacy` (#93): one JSON file per run,
 * `legacy-<dataset>-<timestamp>.json`, with the full documents.
 */

const backupSchema = z.array(z.looseObject({ _id: z.string() }));

/**
 * Resolves with the file path once the content is flushed to disk and reads
 * back the same. It can hold unpublished content of a private dataset, so only
 * its owner can read it.
 */
export async function writeLegacyBackup(
  directory: string,
  dataset: string,
  documents: unknown[],
): Promise<string> {
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-');
  const file = path.join(directory, `legacy-${dataset}-${stamp}.json`);
  const content = `${JSON.stringify(documents, null, 2)}\n`;

  await mkdir(directory, { recursive: true });

  const handle = await open(file, 'wx', 0o600);

  try {
    await handle.writeFile(content);
    await handle.sync();
  } finally {
    await handle.close();
  }

  if ((await readFile(file, 'utf8')) !== content) {
    throw new Error(`The backup ${file} is incomplete.`);
  }

  return file;
}

/**
 * The document ids in every backup of a dataset, so a run can check the work of
 * an earlier one that was interrupted.
 */
export async function readLegacyBackupIds(directory: string, dataset: string): Promise<string[]> {
  // `legacy-a-b-<timestamp>` belongs to the dataset `a-b`, not to `a`.
  const prefix = `legacy-${dataset}-`;
  const files = (await readdir(directory).catch(ignoreMissing)).filter(
    (name) => name.startsWith(prefix) && /^\d{4}-[\dTZ-]+\.json$/.test(name.slice(prefix.length)),
  );
  const ids = new Set<string>();

  for (const name of files) {
    const content = await readFile(path.join(directory, name), 'utf8');

    for (const { _id } of backupSchema.parse(JSON.parse(content))) ids.add(_id);
  }

  return [...ids];
}

function ignoreMissing(error: unknown): string[] {
  if ((error as { code?: string } | null)?.code === 'ENOENT') return [];

  throw error;
}

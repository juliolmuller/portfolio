import { createHash } from 'node:crypto';
import { link, mkdir, open, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

/**
 * Backups of `skills:migrate --delete-legacy` (#93): one JSON file per run,
 * `legacy-<project>.<dataset>.<timestamp>.json`, with the full documents. Ids
 * and dataset names have no dots, so a file belongs to one target only.
 */

export interface LegacyTarget {
  dataset: string;
  projectId: string;
}

const backupSchema = z.array(z.looseObject({ _id: z.string() }));

const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$/;

/**
 * Resolves once the content reads back the same and both the file and its name
 * are flushed to disk. The file only gets its final name when it is complete,
 * so a leftover `.tmp` is from a run that stopped before the confirmation. It
 * can hold unpublished content of a private dataset, so only its owner can read
 * it.
 */
export async function writeLegacyBackup(
  directory: string,
  target: LegacyTarget,
  documents: unknown[],
): Promise<{ file: string; sha256: string }> {
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-');
  const file = path.join(directory, `${filePrefix(target)}${stamp}.json`);
  const draft = `${file}.tmp`;
  const content = `${JSON.stringify(documents, null, 2)}\n`;
  const created = await mkdir(directory, { recursive: true });

  // Outside the `try`: if the draft exists, it is of another run and must stay.
  const handle = await open(draft, 'wx', 0o600);

  try {
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }

    if ((await readFile(draft, 'utf8')) !== content) {
      throw new Error(`The backup ${draft} is incomplete.`);
    }

    // Unlike `rename`, `link` never replaces an existing backup.
    await link(draft, file);
  } finally {
    await rm(draft, { force: true });
  }

  await syncDirectories(directory, created);

  return { file, sha256: createHash('sha256').update(content).digest('hex') };
}

/**
 * Every backup of a target in the directory and the document ids in them, so a
 * run can check the work of an earlier one that was interrupted. It cannot tell
 * whether a backup is missing: the names are there for the operator to
 * compare.
 */
export async function readLegacyBackups(
  directory: string,
  target: LegacyTarget,
): Promise<{ files: string[]; ids: string[] }> {
  const prefix = filePrefix(target);
  const files = (await readdir(directory).catch(ignoreMissing))
    .filter((name) => name.startsWith(prefix) && STAMP.test(name.slice(prefix.length)))
    .toSorted();
  const ids = new Set<string>();

  for (const name of files) {
    const file = path.join(directory, name);

    try {
      const documents = backupSchema.parse(JSON.parse(await readFile(file, 'utf8')));

      for (const { _id } of documents) ids.add(_id);
    } catch (error) {
      throw new Error(`The backup ${file} is damaged. Replace it with your copy.`, {
        cause: error,
      });
    }
  }

  return { files, ids: [...ids] };
}

function filePrefix({ projectId, dataset }: LegacyTarget): string {
  return `legacy-${projectId}.${dataset}.`;
}

/**
 * Flushing a file does not flush its name, which lives in the directory. The
 * same goes for each directory that `mkdir` created, `created` being the
 * first.
 */
async function syncDirectories(directory: string, created: string | undefined): Promise<void> {
  // Windows cannot open a directory to flush it.
  if (process.platform === 'win32') return;

  const last = created === undefined ? directory : path.dirname(created);
  let current = directory;

  await syncDirectory(current);

  while (current !== last) {
    current = path.dirname(current);
    await syncDirectory(current);
  }
}

async function syncDirectory(directory: string): Promise<void> {
  const handle = await open(directory, 'r');

  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function ignoreMissing(error: unknown): string[] {
  if ((error as { code?: string } | null)?.code === 'ENOENT') return [];

  throw error;
}

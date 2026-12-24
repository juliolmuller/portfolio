import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { readLegacyBackupIds, writeLegacyBackup } from './legacy-backup';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'legacy-backup-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('legacy backup', () => {
  it('stores the full documents, readable by their owner only', async () => {
    const documents = [{ _id: 'technology.a', _rev: 'r1', name: 'A' }];
    const file = await writeLegacyBackup(path.join(root, 'new'), 'development', documents);

    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(documents);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await readdir(path.join(root, 'new'))).toEqual([path.basename(file)]);
  });

  it('collects the ids of every run, without repeating them', async () => {
    const write = (stamp: string, ids: string[]): Promise<void> =>
      writeFile(
        path.join(root, `legacy-development-${stamp}.json`),
        JSON.stringify(ids.map((_id) => ({ _id }))),
      );

    await write('2026-12-24T05-00-00-000Z', ['technology.a', 'drafts.practice.b']);
    await write('2026-12-24T06-00-00-000Z', ['drafts.practice.b']);

    expect((await readLegacyBackupIds(root, 'development')).toSorted()).toEqual([
      'drafts.practice.b',
      'technology.a',
    ]);
  });

  it('ignores the backups of other datasets and other files', async () => {
    await writeLegacyBackup(root, 'development-old', [{ _id: 'technology.other' }]);
    await writeLegacyBackup(root, 'production', [{ _id: 'technology.live' }]);
    await writeFile(path.join(root, 'refused-development.txt'), 'x');

    expect(await readLegacyBackupIds(root, 'development')).toEqual([]);
  });

  it('finds nothing when there was never a backup', async () => {
    expect(await readLegacyBackupIds(path.join(root, 'missing'), 'development')).toEqual([]);
  });

  it('rejects a damaged backup instead of skipping it', async () => {
    await writeFile(path.join(root, 'legacy-development-2026-12-24T05-00-00-000Z.json'), '[{');

    await expect(readLegacyBackupIds(root, 'development')).rejects.toThrow();
  });
});

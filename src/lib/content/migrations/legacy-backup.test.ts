import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { readLegacyBackups, writeLegacyBackup } from './legacy-backup';

const target = { projectId: 'abc123', dataset: 'development' };
const stamped = 'legacy-abc123.development.2026-12-24T05-00-00-000Z.json';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'legacy-backup-'));
});

afterEach(async () => {
  vi.useRealTimers();
  await rm(root, { recursive: true, force: true });
});

describe('legacy backup', () => {
  it('stores the full documents, readable by their owner only', async () => {
    const directory = path.join(root, 'new', 'nested');
    const documents = [{ _id: 'technology.a', _rev: 'r1', name: 'A' }];
    const { file, sha256 } = await writeLegacyBackup(directory, target, documents);
    const content = await readFile(file);

    expect(JSON.parse(content.toString())).toEqual(documents);
    expect(sha256).toBe(createHash('sha256').update(content).digest('hex'));
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await readdir(directory)).toEqual([path.basename(file)]);
    expect(await readLegacyBackups(directory, target)).toEqual({
      files: [path.basename(file)],
      ids: ['technology.a'],
    });
  });

  it('collects the ids of every run, without repeating them', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T05:00:00Z') });
    await writeLegacyBackup(root, target, [{ _id: 'technology.a' }, { _id: 'drafts.practice.b' }]);
    vi.setSystemTime(new Date('2026-12-24T06:00:00Z'));
    await writeLegacyBackup(root, target, [{ _id: 'drafts.practice.b' }]);

    expect(await readLegacyBackups(root, target)).toEqual({
      files: [stamped, stamped.replace('T05', 'T06')],
      ids: ['technology.a', 'drafts.practice.b'],
    });
  });

  it.each([
    ['a dataset with a longer name', { ...target, dataset: 'development-old' }],
    ['a dataset that ends like a year', { ...target, dataset: 'development-2026' }],
    ['the same dataset name in another project', { ...target, projectId: 'xyz789' }],
    ['a project whose id ends the same', { ...target, projectId: 'other-abc123' }],
  ])('ignores the backups of %s', async (_, other) => {
    await writeLegacyBackup(root, other, [{ _id: 'technology.other' }]);

    expect(await readLegacyBackups(root, target)).toEqual({ files: [], ids: [] });
    expect((await readLegacyBackups(root, other)).ids).toEqual(['technology.other']);
  });

  it('ignores a file that a stopped run left incomplete', async () => {
    await writeFile(path.join(root, `${stamped}.tmp`), '[{');

    expect(await readLegacyBackups(root, target)).toEqual({ files: [], ids: [] });
  });

  it('never replaces a backup with the same timestamp', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T05:00:00Z') });
    await writeLegacyBackup(root, target, [{ _id: 'technology.first' }]);

    await expect(writeLegacyBackup(root, target, [{ _id: 'technology.second' }])).rejects.toThrow(
      'EEXIST',
    );
    expect(await readdir(root)).toEqual([stamped]);
    expect((await readLegacyBackups(root, target)).ids).toEqual(['technology.first']);
  });

  it('leaves the unfinished file of another run alone', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T05:00:00Z') });
    await writeFile(path.join(root, `${stamped}.tmp`), 'other run');

    await expect(writeLegacyBackup(root, target, [{ _id: 'technology.a' }])).rejects.toThrow(
      'EEXIST',
    );
    expect(await readFile(path.join(root, `${stamped}.tmp`), 'utf8')).toBe('other run');
  });

  it('finds nothing when there was never a backup', async () => {
    expect(await readLegacyBackups(path.join(root, 'missing'), target)).toEqual({
      files: [],
      ids: [],
    });
  });

  it('names a damaged backup instead of skipping it', async () => {
    await writeFile(path.join(root, stamped), '[{');

    await expect(readLegacyBackups(root, target)).rejects.toThrow(stamped);
  });
});

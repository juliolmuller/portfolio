import { type SanityClient } from '@sanity/client';

import { legacySanityDocuments } from '../../../../tests/support/legacy-stack';
import { withLegacyTechRefs } from '../../../../tests/support/legacy-tech-links';
import {
  createMemoryGroqFetch,
  createSanityMemoryDataset,
} from '../../../../tests/support/sanity-memory';
import { createFixtureDataset } from '../fixtures/dataset';
import { type SanityDocument } from '../sanity/documents';
import {
  canDeleteLegacy,
  deleteLegacy,
  type LegacyDeletePlan,
  loadLegacyDeleteInput,
  lostSkillCopies,
  planDeleteLegacy,
} from './delete-legacy';
import { skillIdFor } from './skills';

const isLegacy = (doc: SanityDocument): boolean =>
  ['practice', 'technology'].includes(doc._type as string);

/**
 * A dataset after the copy and `--unset-legacy-refs`: legacy documents remain,
 * unreferenced.
 */
function migratedDocuments(): SanityDocument[] {
  return [...createSanityMemoryDataset(createFixtureDataset()), ...legacySanityDocuments()];
}

/**
 * Reads the live array, so a second plan sees what a delete left.
 */
function fetcher(documents: SanityDocument[]): (query: string) => Promise<unknown> {
  return (query) => createMemoryGroqFetch(documents)(query, {}, []);
}

async function planFor(documents: SanityDocument[]): Promise<LegacyDeletePlan> {
  return planDeleteLegacy(await loadLegacyDeleteInput(fetcher(documents)));
}

/**
 * Like Sanity, a commit is atomic, and it is rejected when a patched document
 * is missing or has another revision. Deleting an unknown id throws, so a wrong
 * target cannot pass. `beforeCommit` plays another client writing in between.
 */
function memoryClient(
  documents: SanityDocument[],
  log: string[],
  beforeCommit?: (commit: number) => void,
): Pick<SanityClient, 'transaction'> {
  let commits = 0;

  return {
    transaction: () => {
      const ids: string[] = [];
      const guards: Array<{ id: string; ifRevisionID?: string }> = [];

      return {
        delete: (id: string): number => ids.push(id),
        patch: (id: string, { ifRevisionID }: { ifRevisionID?: string }): number =>
          guards.push({ id, ifRevisionID }),
        commit: async (): Promise<void> => {
          await Promise.resolve();
          commits += 1;
          beforeCommit?.(commits);

          for (const { id, ifRevisionID } of guards) {
            const found = documents.find((doc) => doc._id === id);

            if (!found || (ifRevisionID && found._rev !== ifRevisionID)) {
              throw Object.assign(new Error(`rejected by ${id}`), { statusCode: 409 });
            }
          }

          for (const id of ids) {
            const index = documents.findIndex((doc) => doc._id === id);

            if (index === -1) throw new Error(`${id} does not exist`);

            documents.splice(index, 1);
          }

          log.push(`delete ${ids.length}`);
        },
      };
    },
  } as never;
}

interface Run {
  backups: unknown[][];
  log: string[];
  run: (plan: LegacyDeletePlan, answer?: boolean) => Promise<boolean>;
}

function setup(documents: SanityDocument[]): Run {
  const log: string[] = [];
  const backups: unknown[][] = [];

  return {
    log,
    backups,
    run: (plan, answer = true) =>
      deleteLegacy(plan, {
        client: memoryClient(documents, log),
        fetch: fetcher(documents),
        backup: (docs) => {
          log.push(`backup ${docs.length}`);
          backups.push(structuredClone(docs));

          return Promise.resolve();
        },
        confirm: (count) => {
          log.push(`confirm ${count}`);

          return Promise.resolve(answer);
        },
      }),
  };
}

describe('planDeleteLegacy', () => {
  it('lists every legacy document once they are copied and unreferenced', async () => {
    const plan = await planFor(migratedDocuments());

    expect(plan.remaining).toHaveLength(112);
    expect(plan.remaining).toContainEqual(
      expect.objectContaining({ type: 'technology', name: 'TypeScript' }),
    );
    expect(plan.remaining).toContainEqual(
      expect.objectContaining({ type: 'practice', name: 'SOLID' }),
    );
    expect(canDeleteLegacy(plan)).toBe(true);
  });

  it('refuses while an owner still links a technology, and names the owner', async () => {
    const documents = withLegacyTechRefs(migratedDocuments());
    const owner = documents.find((doc) => doc._type === 'project')! as {
      technologies: Array<{ _ref: string }>;
    } & SanityDocument;
    const plan = await planFor(documents);
    const target = plan.referenced.find((item) => item.id === owner.technologies[0]!._ref);

    expect(target?.referencedBy).toContain(owner._id);
    expect(canDeleteLegacy(plan)).toBe(false);
  });

  it('counts a link held only by a draft', async () => {
    const [technology] = legacySanityDocuments();
    const plan = await planFor([
      ...migratedDocuments(),
      {
        _id: 'drafts.project.x',
        _type: 'project',
        technologies: [{ _type: 'reference', _key: 'k', _ref: technology!._id }],
      } as SanityDocument,
    ]);

    expect(plan.referenced).toEqual([
      expect.objectContaining({ id: technology!._id, referencedBy: ['drafts.project.x'] }),
    ]);
  });

  it('refuses while a legacy document has no skill copy', async () => {
    const [technology] = legacySanityDocuments();
    const skillId = skillIdFor(technology!._id);
    const plan = await planFor(migratedDocuments().filter((doc) => doc._id !== skillId));

    expect(plan.missing).toEqual([
      expect.objectContaining({ id: technology!._id, skillId, published: true }),
    ]);
    expect(canDeleteLegacy(plan)).toBe(false);
  });

  it.each(['drafts.', 'versions.r1.'])(
    'tells a never published %s document from one the copy can fix',
    async (prefix) => {
      const [technology] = legacySanityDocuments();
      const id = `${prefix}technology.unpublished`;
      const plan = await planFor([...migratedDocuments(), { ...technology!, _id: id }]);

      expect(plan.missing).toEqual([expect.objectContaining({ id, published: false })]);
      expect(canDeleteLegacy(plan)).toBe(false);
    },
  );

  it('does not take a draft skill for a copy', async () => {
    const [technology] = legacySanityDocuments();
    const skillId = skillIdFor(technology!._id);
    const documents = migratedDocuments().map((doc) =>
      doc._id === skillId ? { ...doc, _id: `drafts.${skillId}` } : doc,
    ) as SanityDocument[];

    expect((await planFor(documents)).missing).toHaveLength(1);
  });

  it.each(['drafts.', 'versions.r1.'])(
    'matches a %s document to the copy of its published id',
    async (prefix) => {
      const [technology] = legacySanityDocuments();
      const plan = await planFor([
        ...migratedDocuments(),
        { ...technology!, _id: `${prefix}${technology!._id}` },
      ]);

      expect(plan.remaining).toHaveLength(113);
      expect(canDeleteLegacy(plan)).toBe(true);
    },
  );
});

describe('lostSkillCopies', () => {
  it('names the copies removed after their source was deleted', async () => {
    const documents = migratedDocuments();
    const { remaining } = await planFor(documents);
    const { skillIds } = await loadLegacyDeleteInput(fetcher(documents));
    const lost = skillIdFor(remaining[0]!.id);

    expect(lostSkillCopies(remaining, skillIds)).toEqual([]);
    expect(
      lostSkillCopies(
        // A draft shares the copy of its published document.
        [...remaining, { ...remaining[0]!, id: `drafts.${remaining[0]!.id}` }],
        skillIds.filter((id) => id !== lost),
      ),
    ).toEqual([lost]);
  });
});

describe('deleteLegacy', () => {
  it('backs up, asks, then deletes only the legacy documents', async () => {
    const documents = migratedDocuments();
    const before = structuredClone(documents);
    const { backups, log, run } = setup(documents);

    expect(await run(await planFor(documents))).toBe(true);
    expect(log).toEqual(['backup 112', 'confirm 112', 'delete 100', 'delete 12']);
    expect(documents).toEqual(before.filter((doc) => !isLegacy(doc)));
    expect(new Set(backups[0])).toEqual(new Set(before.filter(isLegacy)));
    expect((await planFor(documents)).remaining).toEqual([]);
  });

  it('deletes nothing without the confirmation', async () => {
    const documents = migratedDocuments();
    const { log, run } = setup(documents);

    expect(await run(await planFor(documents), false)).toBe(false);
    expect(log).toEqual(['backup 112', 'confirm 112']);
    expect(documents.filter(isLegacy)).toHaveLength(112);
  });

  it.each([
    [
      'a legacy document was edited',
      (documents: SanityDocument[]): void => {
        Object.assign(documents.find(isLegacy)!, { _rev: 'r2' });
      },
    ],
    [
      'a skill copy was deleted',
      (documents: SanityDocument[]): void => {
        documents.splice(
          documents.findIndex((doc) => doc._type === 'skill'),
          1,
        );
      },
    ],
  ])('deletes nothing when %s while the confirmation was open', async (_, change) => {
    const documents = migratedDocuments();
    const log: string[] = [];

    await expect(
      deleteLegacy(await planFor(documents), {
        client: memoryClient(documents, log),
        fetch: fetcher(documents),
        backup: () => Promise.resolve(),
        confirm: () => {
          change(documents);

          return Promise.resolve(true);
        },
      }),
    ).rejects.toThrow('changed since the backup');
    expect(log).toEqual([]);
    expect(documents.filter(isLegacy)).toHaveLength(112);
  });

  it.each([
    [
      'a legacy document was edited',
      (documents: SanityDocument[]): void => {
        Object.assign(documents.findLast(isLegacy)!, { _rev: 'r2' });
      },
    ],
    [
      'a skill copy was deleted',
      (documents: SanityDocument[]): void => {
        const skillId = skillIdFor(documents.findLast(isLegacy)!._id);

        documents.splice(
          documents.findIndex((doc) => doc._id === skillId),
          1,
        );
      },
    ],
  ])('rejects the batch when %s after the last read', async (_, change) => {
    const documents = migratedDocuments();
    const log: string[] = [];

    await expect(
      deleteLegacy(await planFor(documents), {
        fetch: fetcher(documents),
        backup: () => Promise.resolve(),
        confirm: () => Promise.resolve(true),
        client: memoryClient(documents, log, (commit) => {
          if (commit === 2) change(documents);
        }),
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(log).toEqual(['delete 100']);
    expect(documents.filter(isLegacy)).toHaveLength(12);
  });

  it('deletes nothing when the backup fails', async () => {
    const documents = migratedDocuments();
    const log: string[] = [];

    await expect(
      deleteLegacy(await planFor(documents), {
        client: memoryClient(documents, log),
        fetch: fetcher(documents),
        backup: () => Promise.reject(new Error('disk full')),
        confirm: () => Promise.resolve(true),
      }),
    ).rejects.toThrow('disk full');
    expect(log).toEqual([]);
  });

  it('refuses a plan with references or missing copies before the backup', async () => {
    const documents = withLegacyTechRefs(migratedDocuments());
    const { log, run } = setup(documents);

    await expect(run(await planFor(documents))).rejects.toThrow('still referenced');
    expect(log).toEqual([]);
  });

  it('refuses when a legacy document appeared after the plan', async () => {
    const documents = migratedDocuments();
    const plan = await planFor(documents);
    const { log, run } = setup(documents);

    documents.push({ _id: 'technology.new', _rev: 'r1', _type: 'technology' } as SanityDocument);

    await expect(run(plan)).rejects.toThrow('changed since they were read');
    expect(log).toEqual([]);
  });
});

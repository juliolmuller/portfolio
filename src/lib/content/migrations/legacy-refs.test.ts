import { type SanityClient } from '@sanity/client';

import { legacySanityDocuments } from '../../../../tests/support/legacy-stack';
import { withLegacyTechRefs } from '../../../../tests/support/legacy-tech-links';
import {
  createMemoryGroqFetch,
  createSanityMemoryDataset,
} from '../../../../tests/support/sanity-memory';
import { createFixtureDataset } from '../fixtures/dataset';
import { type SanityDocument } from '../sanity/documents';
import { loadLegacyOwners } from './input';
import {
  acceptanceFor,
  isUnsetComplete,
  type LegacyRefsPlan,
  planUnsetLegacyRefs,
  unsetLegacyRefs,
} from './legacy-refs';
import { skillIdFor } from './skills';

vi.mock('server-only', () => ({}));

type StoredOwner = {
  skills?: Array<{ _ref: string }>;
  technologies?: Array<{ _ref: string }>;
} & SanityDocument;

const isOwner = (doc: SanityDocument): boolean =>
  doc._type === 'project' || doc._type === 'experience';

function legacyDocuments(): StoredOwner[] {
  return withLegacyTechRefs([
    ...createSanityMemoryDataset(createFixtureDataset()),
    ...legacySanityDocuments(),
  ]).map((doc) => ({ ...doc, _rev: 'r1' }) as StoredOwner);
}

async function planFor(
  documents: SanityDocument[],
  accepted: string[] = [],
): Promise<LegacyRefsPlan> {
  const fetch = createMemoryGroqFetch(documents);
  const { input, skipped } = await loadLegacyOwners((query) => fetch(query, {}, []));

  expect(skipped).toEqual([]);

  return planUnsetLegacyRefs(input, accepted);
}

/**
 * Applies patches to `documents` on commit, or rejects the whole transaction
 * when a revision does not match, as Sanity does.
 */
function memoryClient(documents: StoredOwner[]): {
  client: Pick<SanityClient, 'patch' | 'transaction'>;
  commits: number[];
} {
  interface FakePatch {
    ifRevisionId: (rev: string) => FakePatch;
    keys: string[];
    rev?: string;
    target: string;
    unset: (keys: string[]) => FakePatch;
  }

  const commits: number[] = [];
  const patch = (target: string): FakePatch => {
    const self: FakePatch = {
      target,
      keys: [],
      ifRevisionId: (rev): FakePatch => Object.assign(self, { rev }),
      unset: (keys): FakePatch => Object.assign(self, { keys }),
    };

    return self;
  };
  const transaction = (): unknown => {
    const patches: FakePatch[] = [];

    return {
      patch: (item: FakePatch): number => patches.push(item),
      commit: (): Promise<void> => {
        const pairs = patches.map(
          (item) => [item, documents.find((doc) => doc._id === item.target)] as const,
        );

        if (pairs.some(([item, doc]) => (doc as { _rev?: string })._rev !== item.rev)) {
          return Promise.reject(Object.assign(new Error('conflict'), { statusCode: 409 }));
        }

        for (const [item, doc] of pairs) {
          for (const key of item.keys) Reflect.deleteProperty(doc!, key);
        }

        commits.push(patches.length);

        return Promise.resolve();
      },
    };
  };

  return { client: { patch, transaction } as never, commits };
}

describe('planUnsetLegacyRefs', () => {
  it('unsets every owner whose skills mirror its technologies', async () => {
    const documents = legacyDocuments();
    const plan = await planFor(documents);

    expect(plan.refused).toEqual([]);
    expect(plan.unset.map((item) => item.id).sort()).toEqual(
      documents
        .filter(isOwner)
        .map((doc) => doc._id)
        .sort(),
    );
    expect(plan.unset.every((item) => item.rev === 'r1')).toBe(true);
    expect(isUnsetComplete(plan)).toBe(false);
  });

  it('ignores owners without the field and still clears an empty one', async () => {
    const documents = legacyDocuments();
    const [first, second] = documents.filter(isOwner);

    delete first!.technologies;
    second!.technologies = [];

    const plan = await planFor(documents);

    expect(plan.unset.map((item) => item.id)).not.toContain(first!._id);
    expect(plan.unset).toContainEqual(expect.objectContaining({ id: second!._id, links: 0 }));
  });

  it('refuses an owner that lacks the skill of a linked technology', async () => {
    const documents = legacyDocuments();
    const owner = documents.find((doc) => (doc.technologies?.length ?? 0) > 1)!;
    const lost = skillIdFor(owner.technologies![0]!._ref);

    owner.skills = owner.skills!.filter((ref) => ref._ref !== lost);

    const plan = await planFor(documents);

    expect(plan.refused).toEqual([
      { type: owner._type, id: owner._id, rev: 'r1', missing: [lost] },
    ]);
    expect(plan.unset.map((item) => item.id)).not.toContain(owner._id);
  });

  it('unsets a refused owner only when that owner is accepted', async () => {
    const documents = legacyDocuments();
    const [first, second] = documents.filter((doc) => (doc.technologies?.length ?? 0) > 1);

    first!.skills = [];
    second!.skills = [];

    const plan = await planFor(documents, [`${first!._id}@r1`]);

    expect(plan.unset.map((item) => item.id)).toContain(first!._id);
    expect(plan.refused.map((item) => item.id)).toEqual([second!._id]);
    expect(plan.unmatched).toEqual([]);
  });

  it('refuses an accepted owner again once it was edited', async () => {
    const documents = legacyDocuments();
    const owner = documents.find((doc) => (doc.technologies?.length ?? 0) > 1)!;

    owner.skills = [];

    const [refused] = (await planFor(documents)).refused;
    const acceptance = acceptanceFor(refused!);

    Object.assign(owner, { _rev: 'r2' });

    const plan = await planFor(documents, [acceptance]);

    expect(plan.refused.map((item) => item.id)).toEqual([owner._id]);
    expect(plan.unmatched).toEqual([acceptance]);
  });

  it('reports an acceptance that no refused owner needs', async () => {
    const documents = legacyDocuments();
    const accepted = [`${documents.find(isOwner)!._id}@r1`, 'project.typo@r1'];

    expect((await planFor(documents, accepted)).unmatched).toEqual(accepted);
  });

  it('is complete when no owner has the field', async () => {
    const plan = await planFor(createSanityMemoryDataset(createFixtureDataset()));

    expect(plan).toEqual({ unset: [], refused: [], unmatched: [] });
    expect(isUnsetComplete(plan)).toBe(true);
  });
});

describe('unsetLegacyRefs', () => {
  it('removes only the technologies field, and a second run finds nothing', async () => {
    const documents = legacyDocuments();
    const before = structuredClone(documents);
    const { client, commits } = memoryClient(documents);

    await unsetLegacyRefs(client, (await planFor(documents)).unset);

    expect(commits).toEqual([10]);
    expect(documents).toEqual(
      before.map((doc) => {
        const { technologies: _technologies, ...rest } = doc;

        return rest;
      }),
    );
    expect(isUnsetComplete(await planFor(documents))).toBe(true);
  });

  it('commits in batches of 100', async () => {
    const documents = Array.from(
      { length: 150 },
      (_, index) =>
        ({ _id: `project.${index}`, _type: 'project', _rev: 'r1' }) as unknown as StoredOwner,
    );
    const { client, commits } = memoryClient(documents);

    await unsetLegacyRefs(
      client,
      documents.map((doc) => ({ type: 'project' as const, id: doc._id, rev: 'r1', links: 0 })),
    );

    expect(commits).toEqual([100, 50]);
  });

  it('writes nothing in a batch that holds an owner edited since the plan', async () => {
    const documents = legacyDocuments();
    const plan = await planFor(documents);
    const { client } = memoryClient(documents);

    Object.assign(documents.find(isOwner)!, { _rev: 'r2' });

    const before = structuredClone(documents);

    await expect(unsetLegacyRefs(client, plan.unset)).rejects.toMatchObject({ statusCode: 409 });
    expect(documents).toEqual(before);
  });

  it('refuses an owner without a revision', async () => {
    const { client } = memoryClient([]);

    await expect(
      unsetLegacyRefs(client, [{ type: 'project', id: 'project.x', links: 1 }]),
    ).rejects.toThrow('project project.x has no revision');
  });
});

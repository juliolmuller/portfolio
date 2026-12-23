import { legacyTechIdsFor, withLegacyTechRefs } from '../../../../tests/support/legacy-tech-links';
import {
  createMemoryGroqFetch,
  createSanityMemoryDataset,
} from '../../../../tests/support/sanity-memory';
import { createFixtureDataset } from '../fixtures/dataset';
import { L, meta } from '../fixtures/helpers';
import { legacyOwnerLinksQuery } from '../migrations/legacy';
import { parseDocument } from '../pipeline';
import { documentSchemas, type SkillInput } from '../schema';
import { adminGetQuery, adminListQuery, EXPERIENCE_QUERY, PROJECTS_QUERY } from './queries';

const full: SkillInput = {
  ...meta('skill', 'clean-architecture'),
  order: 20,
  name: L('Clean Architecture', 'Arquitetura limpa'),
  categories: ['engineering', 'backend'],
  iconSource: 'custom-svg',
  customSvg: { viewBox: '0 0 24 24', paths: ['M0 0h24v24H0z'] },
  brandColor: '#ff0000',
  url: 'https://example.com/clean',
  showInCloud: true,
  priority: 1,
};

const minimal: SkillInput = {
  ...meta('skill', 'testing'),
  order: 10,
  name: L('Testing', 'Testes'),
  categories: ['engineering'],
};

const fetchGroq = createMemoryGroqFetch(
  createSanityMemoryDataset({ ...createFixtureDataset(), skill: [full, minimal] }),
);

describe('admin experience projection', () => {
  it('reads the stored skill references back as skillIds', async () => {
    const job = createFixtureDataset().experience[0];

    if (!job) throw new Error('Expected a fixture experience');

    const row = await fetchGroq(adminGetQuery('experience'), { id: job.id }, []);

    expect(job.skillIds?.length).toBeGreaterThan(0);
    expect(row).toMatchObject({ skillIds: job.skillIds });
    expect(parseDocument('experience', row)).toEqual(documentSchemas.experience.parse(job));
  });
});

describe('public reads', () => {
  it('carry no technology refs', async () => {
    const projects = (await fetchGroq(PROJECTS_QUERY, {}, [])) as Record<string, unknown>;
    const experience = (await fetchGroq(EXPERIENCE_QUERY, {}, [])) as Record<string, unknown>;

    expect(projects).not.toHaveProperty('technologies');
    expect(experience).not.toHaveProperty('technologies');

    for (const row of [...(projects.projects as object[]), ...(experience.entries as object[])]) {
      expect(row).not.toHaveProperty('techIds');
    }
  });

  it.each(['project', 'experience'] as const)(
    'no longer carry technology links in the %s admin projections',
    async (type) => {
      const dataset = createFixtureDataset();
      const doc = dataset[type][0];

      if (!doc) throw new Error(`Expected a fixture ${type}`);

      const legacyFetch = createMemoryGroqFetch(
        withLegacyTechRefs(createSanityMemoryDataset(dataset)),
      );

      for (const query of [adminGetQuery(type), adminListQuery(type)]) {
        const rows = await legacyFetch(query, { id: doc.id }, []);
        const row = Array.isArray(rows)
          ? rows.find((r) => r._id === doc.id || r.id === doc.id)
          : rows;

        expect(row).toMatchObject({ id: doc.id });
        expect(row).not.toHaveProperty('techIds');
      }
    },
  );

  it.each(['project', 'experience'] as const)(
    'reads the raw legacy technology links of %s owners',
    async (type) => {
      const dataset = createFixtureDataset();
      const legacyFetch = createMemoryGroqFetch(
        withLegacyTechRefs(createSanityMemoryDataset(dataset)),
      );
      const rows = (await legacyFetch(legacyOwnerLinksQuery(type), {}, [])) as Array<{
        id: string;
        skillIds: string[];
        techIds?: null | string[];
      }>;

      expect(rows).toHaveLength(dataset[type].length);

      for (const row of rows) expect(row.techIds).toEqual(legacyTechIdsFor(row.skillIds));

      if (type === 'project') {
        const orbit = dataset.project.find((project) => project.slug === 'orbit-dashboard');

        expect(rows.find((row) => row.id === orbit?.id)?.techIds?.length).toBeGreaterThan(0);
      }
    },
  );

  it('returns no technology links for an owner without the stored field', async () => {
    const rows = (await fetchGroq(legacyOwnerLinksQuery('project'), {}, [])) as Array<{
      techIds?: null | string[];
    }>;

    expect(rows.length).toBeGreaterThan(0);

    for (const row of rows) expect(row.techIds ?? []).toEqual([]);
  });
});

describe('admin education projection', () => {
  it('reads the stored skill references back as skillIds', async () => {
    const degree = createFixtureDataset().education[0];

    if (!degree) throw new Error('Expected fixture education');

    const row = await fetchGroq(adminGetQuery('education'), { id: degree.id }, []);

    expect(degree.skillIds?.length).toBeGreaterThan(0);
    expect(row).toMatchObject({ skillIds: degree.skillIds });
    expect(parseDocument('education', row)).toEqual(documentSchemas.education.parse(degree));
  });

  it('parses an entry without skills to an empty list', async () => {
    const plain = createFixtureDataset().education.find(
      (entry) => (entry.skillIds ?? []).length === 0,
    );

    if (!plain) throw new Error('Expected a fixture education without skills');

    const row = await fetchGroq(adminGetQuery('education'), { id: plain.id }, []);

    expect(parseDocument('education', row)).toMatchObject({ skillIds: [] });
  });
});

describe('admin skill projection', () => {
  it.each([
    ['a full skill', full],
    ['a skill without an icon', minimal],
  ])('reads %s back as the contract document', async (_name, skill) => {
    const row = await fetchGroq(adminGetQuery('skill'), { id: skill.id }, []);

    expect(parseDocument('skill', row)).toEqual(documentSchemas.skill.parse(skill));
  });

  it('projects absent icon fields as GROQ nulls that the pipeline accepts', async () => {
    const row = await fetchGroq(adminGetQuery('skill'), { id: minimal.id }, []);

    expect(row).toMatchObject({
      iconSource: null,
      iconSlug: null,
      customSvg: null,
      monogram: null,
      brandColor: null,
      url: null,
      showInCloud: false,
      priority: 2,
    });
    expect(parseDocument('skill', row)).not.toBeNull();
  });

  it('lists every skill by order', async () => {
    const rows = (await fetchGroq(adminListQuery('skill'), {}, [])) as Array<{ id: string }>;

    expect(rows.map((row) => row.id)).toEqual([minimal.id, full.id]);
    expect(rows.map((row) => parseDocument('skill', row))).toEqual([
      documentSchemas.skill.parse(minimal),
      documentSchemas.skill.parse(full),
    ]);
  });
});

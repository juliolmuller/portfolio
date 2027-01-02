import { createFixtureDataset } from '@/lib/content/fixtures/dataset';
import { FIXTURE_UPDATED_AT } from '@/lib/content/fixtures/helpers';
import { stableId } from '@/lib/content/ids';
import {
  legacySchemas,
  type PracticeDocument,
  type TechnologyDocument,
} from '@/lib/content/migrations/legacy';
import { PRACTICE_ORDER_OFFSET } from '@/lib/content/migrations/skills';
import { type SanityDocument } from '@/lib/content/sanity/documents';
import { documentSchemas } from '@/lib/content/schema';

const stored = { rev: 'fixture', updatedAt: FIXTURE_UPDATED_AT, isFixture: true };

/**
 * Technology and practice documents as they were before the move to Skills
 * (D93), rebuilt from the skill fixtures (#89). Only the migration needs them:
 * copying them back must give the fixture skills again.
 */
export function legacyStack(): { practice: PracticeDocument[]; technology: TechnologyDocument[] } {
  const skills = createFixtureDataset().skill.map((skill) => documentSchemas.skill.parse(skill));
  const isPractice = (order: number): boolean => order >= PRACTICE_ORDER_OFFSET;

  return {
    technology: skills
      .filter((skill) => !isPractice(skill.order))
      .map(({ categories, name, showInCloud: _showInCloud, ...skill }) =>
        legacySchemas.technology.parse({
          ...skill,
          ...stored,
          id: stableId('technology', name.en),
          name: name.en,
          category: categories[0],
        }),
      ),
    practice: skills
      .filter((skill) => isPractice(skill.order))
      .map(({ name, order, visible }) =>
        legacySchemas.practice.parse({
          ...stored,
          id: stableId('practice', name.en),
          label: name,
          order: order - PRACTICE_ORDER_OFFSET,
          visible,
        }),
      ),
  };
}

/**
 * The same documents in Sanity storage shape, to add to a memory dataset.
 */
export function legacySanityDocuments(): SanityDocument[] {
  const { practice, technology } = legacyStack();
  const store = (
    type: 'practice' | 'technology',
    { id, rev, updatedAt, ...fields }: PracticeDocument | TechnologyDocument,
  ): SanityDocument =>
    ({ ...fields, _id: id, _type: type, _rev: rev, _updatedAt: updatedAt }) as SanityDocument;

  return [
    ...technology.map((doc) => store('technology', doc)),
    ...practice.map((doc) => store('practice', doc)),
  ];
}

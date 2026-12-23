import { createFixtureDataset, type FixtureDataset } from '@/lib/content/fixtures/dataset';
import { FIXTURE_UPDATED_AT } from '@/lib/content/fixtures/helpers';
import { derivedId } from '@/lib/content/ids';
import { PRACTICE_ORDER_OFFSET } from '@/lib/content/migrations/skills';
import {
  documentSchemas,
  type PracticeDocument,
  type TechCategory,
  type TechnologyDocument,
} from '@/lib/content/schema';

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
        documentSchemas.technology.parse({
          ...skill,
          ...stored,
          id: derivedId('technology', name.en),
          name: name.en,
          category: categories[0] as TechCategory,
        }),
      ),
    practice: skills
      .filter((skill) => isPractice(skill.order))
      .map(({ name, order, visible }) =>
        documentSchemas.practice.parse({
          ...stored,
          id: derivedId('practice', name.en),
          label: name,
          order: order - PRACTICE_ORDER_OFFSET,
          visible,
        }),
      ),
  };
}

/**
 * The fixture dataset with its technology and practice documents, as a dataset
 * in the middle of the migration holds them.
 */
export function createLegacyDataset(): FixtureDataset {
  return { ...createFixtureDataset(), ...legacyStack() };
}

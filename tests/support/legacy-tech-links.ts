import { createFixtureDataset } from '@/lib/content/fixtures/dataset';
import { skillIdFor } from '@/lib/content/migrations/skills';
import { references, type SanityDocument } from '@/lib/content/sanity/documents';

/**
 * Stand-in for datasets that predate #87: the fixtures no longer carry
 * technology links, but every fixture skill id mirrors a technology id, so the
 * legacy links can be rebuilt from an owner's skills.
 */
let skillToTech: Map<string, string> | undefined;

function lookup(): Map<string, string> {
  skillToTech ??= new Map(
    createFixtureDataset().technology.map((tech) => [skillIdFor(tech.id), tech.id]),
  );

  return skillToTech;
}

/**
 * Technology ids behind the given skill ids; practice-sourced skills are
 * dropped because owners never had practice links.
 */
export function legacyTechIdsFor(skillIds: readonly string[]): string[] {
  const map = lookup();

  return skillIds.flatMap((id) => {
    const tech = map.get(id);

    return tech === undefined ? [] : [tech];
  });
}

/**
 * Adds the stored `technologies` field to project and experience documents.
 */
export function withLegacyTechRefs(docs: SanityDocument[]): SanityDocument[] {
  return docs.map((doc) => {
    if (doc._type !== 'project' && doc._type !== 'experience') return doc;

    const skills = (doc as { skills?: Array<{ _ref: string }> }).skills ?? [];

    return {
      ...doc,
      technologies: references(
        doc._id,
        'technologies',
        legacyTechIdsFor(skills.map((ref) => ref._ref)),
      ),
    } as SanityDocument;
  });
}

import 'server-only';

import { type AdminDoc, type AdminStore } from '@/lib/content/admin';
import { readSkillUsage, type SkillUsage } from '@/lib/content/admin/service';

import { type AreaConfig, type FormOptions } from './area-config';

type Flags = Pick<AreaConfig, 'needsSkillOwners' | 'needsSkills' | 'needsTechnologies'>;

const byLabel = (a: { label: string }, b: { label: string }): number =>
  a.label.localeCompare(b.label, 'en', { sensitivity: 'base' });

/**
 * Builds the pick-lists an area's form needs, reading only what its flags ask
 * for.
 */
export async function loadFormOptions(store: AdminStore, config: Flags): Promise<FormOptions> {
  const [skillOptions, techOptions, ownerOptions] = await Promise.all([
    config.needsSkills ? loadSkillOptions(store) : [],
    config.needsTechnologies ? loadTechOptions(store) : [],
    config.needsSkillOwners
      ? loadOwnerOptions(store)
      : { education: [], experience: [], project: [] },
  ]);

  return { skillOptions, techOptions, ownerOptions };
}

/**
 * A skill document with the virtual `usage` the editor shows (D101).
 */
export async function withSkillUsage(
  store: AdminStore,
  doc: AdminDoc,
): Promise<{ usage: SkillUsage } & AdminDoc> {
  return { ...doc, usage: await readSkillUsage(store, doc.id) };
}

async function loadSkillOptions(store: AdminStore): Promise<FormOptions['skillOptions']> {
  const options = (await store.list('skill')).map((skill) => ({
    value: skill.id,
    label: (skill['name'] as { en?: string } | undefined)?.en || skill.id,
  }));

  return options.sort(byLabel);
}

async function loadOwnerOptions(store: AdminStore): Promise<FormOptions['ownerOptions']> {
  const options = async (
    type: 'education' | 'experience' | 'project',
    label: (doc: AdminDoc) => string | undefined,
  ): Promise<FormOptions['ownerOptions']['project']> =>
    (await store.list(type))
      .map((doc) => ({ value: doc.id, label: label(doc) || doc.id }))
      .sort(byLabel);
  const title = (doc: AdminDoc): string | undefined =>
    (doc['title'] as { en?: string } | undefined)?.en;
  const [project, experience, education] = await Promise.all([
    options('project', title),
    options('experience', (doc) => doc['company'] as string | undefined),
    options('education', title),
  ]);

  return { project, experience, education };
}

async function loadTechOptions(store: AdminStore): Promise<FormOptions['techOptions']> {
  return (await store.list('technology')).map((tech) => ({
    value: tech.id,
    label: String(tech['name'] ?? tech.id),
  }));
}

import { type SanityClient } from '@sanity/client';
import { z } from 'zod';

import { type LegacyType, legacyTypes } from './legacy';
import { skillIdFor } from './skills';

/**
 * `skills:migrate --delete-legacy` (#93, D93): deletes the technology and
 * practice documents, after a backup and a typed confirmation. Everything is
 * refused while any of them is still referenced or has no skill copy.
 *
 * Reads need the `raw` perspective: a draft is a document too, and a draft
 * owner that still links a technology would bring the link back.
 */

const TYPES = JSON.stringify(legacyTypes);
const BATCH_SIZE = 100;

export const legacyExportQuery = `*[_type in ${TYPES}] | order(_type asc, _id asc)`;

const legacyDeleteQuery = `{
  "documents": *[_type in ${TYPES}] | order(_type asc, _id asc){
    "id": _id, "type": _type, "name": coalesce(name, label.en, ""),
    "referencedBy": *[references(^._id)]._id
  },
  "skillIds": *[_type == "skill"]._id
}`;

const inputSchema = z.object({
  documents: z.array(
    z.object({
      id: z.string().min(1),
      type: z.enum(legacyTypes),
      name: z.string(),
      referencedBy: z.array(z.string()),
    }),
  ),
  skillIds: z.array(z.string()),
});

export type LegacyDeleteInput = z.infer<typeof inputSchema>;

interface LegacyItem {
  id: string;
  name: string;
  type: LegacyType;
}

export interface LegacyDeletePlan {
  /**
   * Legacy documents without a published skill copy. The copy reads published
   * documents only, so it cannot fix one that is not `published`.
   */
  missing: Array<{ published: boolean; skillId: string } & LegacyItem>;
  referenced: Array<{ referencedBy: string[] } & LegacyItem>;
  /**
   * Every legacy document found, drafts included.
   */
  remaining: LegacyItem[];
}

/**
 * The published id behind a draft or a release version.
 */
function publishedId(id: string): string {
  return id.replace(/^(?:drafts\.|versions\.[^.]+\.)/, '');
}

export async function loadLegacyDeleteInput(
  fetch: (query: string) => Promise<unknown>,
): Promise<LegacyDeleteInput> {
  return inputSchema.parse(await fetch(legacyDeleteQuery));
}

export function planDeleteLegacy(input: LegacyDeleteInput): LegacyDeletePlan {
  const skills = new Set(input.skillIds);
  const ids = new Set(input.documents.map((item) => item.id));
  const plan: LegacyDeletePlan = { remaining: [], referenced: [], missing: [] };

  for (const { referencedBy, ...item } of input.documents) {
    const sourceId = publishedId(item.id);
    const skillId = skillIdFor(sourceId);

    plan.remaining.push(item);

    if (referencedBy.length > 0) plan.referenced.push({ ...item, referencedBy });

    if (!skills.has(skillId)) {
      plan.missing.push({ ...item, skillId, published: ids.has(sourceId) });
    }
  }

  return plan;
}

export function canDeleteLegacy(plan: LegacyDeletePlan): boolean {
  return plan.referenced.length === 0 && plan.missing.length === 0;
}

/**
 * The skill copies of the deleted documents that no longer exist. The guards in
 * each batch end with its commit, so a skill removed while a later batch was
 * running shows up only here.
 */
export function lostSkillCopies(
  deleted: LegacyDeletePlan['remaining'],
  skillIds: string[],
): string[] {
  const skills = new Set(skillIds);
  const copies = new Set(deleted.map((item) => skillIdFor(publishedId(item.id))));

  return [...copies].filter((id) => !skills.has(id));
}

export interface DeleteLegacySteps {
  /**
   * Stores the full documents; it must reject when they are not safely stored.
   */
  backup: (documents: unknown[]) => Promise<void>;
  client: Pick<SanityClient, 'transaction'>;
  /**
   * Resolves to true only when the owner typed the dataset name.
   */
  confirm: (count: number) => Promise<boolean>;
  fetch: (query: string) => Promise<unknown>;
}

const exportSchema = z.array(z.looseObject({ _id: z.string(), _rev: z.string() }));

const revisionsOf = (documents: z.infer<typeof exportSchema>): string =>
  JSON.stringify(documents.map((doc) => [doc._id, doc._rev]));

/**
 * Backup first, then the confirmation, then the deletes. Only documents in the
 * backup are deleted, and only when it holds exactly the planned ones. The
 * confirmation can take minutes, so everything is read again after it: an edit
 * the backup does not hold, or a new refusal, stops the run. Each batch then
 * checks both again as it commits. Returns false, with nothing deleted, when
 * the owner does not confirm.
 */
export async function deleteLegacy(
  plan: LegacyDeletePlan,
  { backup, client, confirm, fetch }: DeleteLegacySteps,
): Promise<boolean> {
  if (!canDeleteLegacy(plan)) {
    throw new Error('Legacy documents are still referenced or have no skill copy');
  }

  const documents = exportSchema.parse(await fetch(legacyExportQuery));
  const ids = documents.map((doc) => doc._id);
  const planned = new Set(plan.remaining.map((item) => item.id));

  if (ids.length !== planned.size || ids.some((id) => !planned.has(id))) {
    throw new Error('The legacy documents changed since they were read. Run the command again.');
  }

  await backup(documents);

  if (!(await confirm(ids.length))) return false;

  const latest = planDeleteLegacy(await loadLegacyDeleteInput(fetch));
  const current = exportSchema.parse(await fetch(legacyExportQuery));

  if (!canDeleteLegacy(latest) || revisionsOf(current) !== revisionsOf(documents)) {
    throw new Error('The dataset changed since the backup. Nothing was deleted: start again.');
  }

  for (let start = 0; start < documents.length; start += BATCH_SIZE) {
    const batch = documents.slice(start, start + BATCH_SIZE);
    const transaction = client.transaction();

    // A delete takes no conditions, but a patch fails when its document is gone
    // or has another revision, and that rejects the whole batch. These patches
    // change no field: the first ones keep the skill copies, the others the
    // backed-up revisions.
    for (const skillId of new Set(batch.map((doc) => skillIdFor(publishedId(doc._id))))) {
      transaction.patch(skillId, { unset: ['deletedMarker'] });
    }

    for (const { _id, _rev } of batch) {
      transaction.patch(_id, { ifRevisionID: _rev, unset: ['deletedMarker'] });
      transaction.delete(_id);
    }

    await transaction.commit({ tag: 'skills.migrate', visibility: 'sync' });
  }

  return true;
}

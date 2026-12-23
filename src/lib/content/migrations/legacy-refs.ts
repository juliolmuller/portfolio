import { type SanityClient } from '@sanity/client';

import { type SkillOwnerRef, type SkillOwnerType } from './plan';
import { mapTechIds } from './skills';

/**
 * `skills:migrate --unset-legacy-refs` (#88, D93): removes the unused
 * `technologies` field from projects and experience entries. An owner that
 * links a technology whose skill it does not link is refused, so no link is
 * lost. No I/O besides the client passed to `unsetLegacyRefs`.
 */

export interface LegacyRefsInput {
  experience: SkillOwnerRef[];
  projects: SkillOwnerRef[];
}

export interface LegacyRefsOwner {
  id: string;
  rev?: string | undefined;
  type: SkillOwnerType;
}

export interface LegacyRefsPlan {
  /**
   * Ids passed as accepted that match no refused owner, such as a typo.
   */
  notRefused: string[];
  /**
   * Owners left untouched, with the skill ids their technologies map to and
   * their `skills` lack.
   */
  refused: Array<{ missing: string[] } & LegacyRefsOwner>;
  unset: Array<{ links: number } & LegacyRefsOwner>;
}

const BATCH_SIZE = 100;

/**
 * `accepted` holds the ids of owners whose current skills are right as they
 * are, although they lack some of the linked technologies. Only a person can
 * tell a link removed on purpose from one that was never copied.
 */
export function planUnsetLegacyRefs(
  input: LegacyRefsInput,
  accepted: readonly string[] = [],
): LegacyRefsPlan {
  const plan: LegacyRefsPlan = { unset: [], refused: [], notRefused: [] };
  const pending = new Set(accepted);
  const owners: Array<[SkillOwnerType, SkillOwnerRef[]]> = [
    ['project', input.projects],
    ['experience', input.experience],
  ];

  for (const [type, list] of owners) {
    for (const { hasLegacyRefs, id, rev, skillIds, techIds } of list) {
      if (!hasLegacyRefs) continue;

      const have = new Set(skillIds);
      const missing = [...new Set(mapTechIds(techIds))].filter((skillId) => !have.has(skillId));

      if (missing.length > 0 && !pending.delete(id)) {
        plan.refused.push({ type, id, rev, missing });
      } else {
        plan.unset.push({ type, id, rev, links: techIds.length });
      }
    }
  }

  plan.notRefused = [...pending];

  return plan;
}

export function isUnsetComplete(plan: LegacyRefsPlan): boolean {
  return plan.unset.length === 0 && plan.refused.length === 0;
}

/**
 * Every patch checks the revision that was planned, so an owner edited since
 * then rejects its whole batch (409) and nothing in that batch is written.
 */
export async function unsetLegacyRefs(
  client: Pick<SanityClient, 'patch' | 'transaction'>,
  owners: LegacyRefsPlan['unset'],
): Promise<void> {
  for (let start = 0; start < owners.length; start += BATCH_SIZE) {
    const transaction = client.transaction();

    for (const owner of owners.slice(start, start + BATCH_SIZE)) {
      if (!owner.rev) throw new Error(`${owner.type} ${owner.id} has no revision`);

      transaction.patch(client.patch(owner.id).ifRevisionId(owner.rev).unset(['technologies']));
    }

    await transaction.commit({ tag: 'skills.migrate', visibility: 'sync' });
  }
}

/**
 * Copies technologies and practices into skills and links them from projects
 * and experience (D93, #65). Re-runnable: it only creates missing skills and
 * appends missing references; it never modifies or deletes technologies,
 * practices or existing skills.
 *
 * With `--unset-legacy-refs` (#88) it removes the unused `technologies` field
 * from projects and experience instead, and refuses owners whose skills do not
 * mirror it, unless `--accept-skills <id>@<revision>` (repeatable) confirms
 * them.
 *
 * With `--delete-legacy` (#93) it deletes the technology and practice
 * documents, drafts included. `--apply` first writes them to
 * `.cache/legacy-<project>.<dataset>.<timestamp>.json`, then asks for the
 * dataset name.
 *
 * Every mode is a dry run by default; `--apply` writes, `--check` exits 1 while
 * work is left, and writing to `production` needs `--force`. Commands and owner
 * steps: docs/SANITY.md, "Skills migration".
 */
import { createClient, type SanityClient } from '@sanity/client';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';

import { env } from '@/env';
import {
  canDeleteLegacy,
  deleteLegacy,
  type LegacyDeletePlan,
  loadLegacyDeleteInput,
  lostSkillCopies,
  planDeleteLegacy,
} from '@/lib/content/migrations/delete-legacy';
import {
  loadLegacyOwners,
  loadSkillCopyInput,
  type SkippedDocument,
} from '@/lib/content/migrations/input';
import {
  type LegacyTarget,
  readLegacyBackups,
  writeLegacyBackup,
} from '@/lib/content/migrations/legacy-backup';
import {
  acceptanceFor,
  isUnsetComplete,
  type LegacyRefsPlan,
  planUnsetLegacyRefs,
  unsetLegacyRefs,
} from '@/lib/content/migrations/legacy-refs';
import { isPlanComplete, planSkillCopy, type SkillCopyPlan } from '@/lib/content/migrations/plan';
import { references, toSanityDocument } from '@/lib/content/sanity/documents';

const { values: args } = parseArgs({
  options: {
    'dataset': { type: 'string' },
    'apply': { type: 'boolean', default: false },
    'check': { type: 'boolean', default: false },
    'force': { type: 'boolean', default: false },
    'delete-legacy': { type: 'boolean', default: false },
    'unset-legacy-refs': { type: 'boolean', default: false },
    'accept-skills': { type: 'string', multiple: true, default: [] },
  },
});

function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

const dataset = args.dataset ?? env.SANITY_DATASET;
// A dry run and `--check` only read, so they prefer the read-only token.
const token = args.apply
  ? env.SANITY_WRITE_TOKEN
  : (env.SANITY_READ_TOKEN ?? env.SANITY_WRITE_TOKEN);

if (args.apply && args.check) fail('--apply and --check cannot be combined.');

if (args['unset-legacy-refs'] && args['delete-legacy']) {
  fail('--unset-legacy-refs and --delete-legacy cannot be combined.');
}

if (args['accept-skills'].length > 0 && !args['unset-legacy-refs']) {
  fail('--accept-skills only works with --unset-legacy-refs.');
}

if (!env.SANITY_PROJECT_ID) fail('SANITY_PROJECT_ID is not set.');

if (!dataset) fail('Pass --dataset or set SANITY_DATASET.');

if (!/^[a-z0-9_-]+$/.test(dataset)) fail('Invalid dataset name.');

if (args.apply && dataset === 'production' && !args.force) {
  fail('Refusing to write to "production" without --force.');
}

if (args.apply && !env.SANITY_WRITE_TOKEN) fail('SANITY_WRITE_TOKEN is not set.');

if (!token) fail('SANITY_READ_TOKEN or SANITY_WRITE_TOKEN is not set.');

const client: SanityClient = createClient({
  projectId: env.SANITY_PROJECT_ID,
  dataset,
  apiVersion: env.SANITY_API_VERSION,
  token,
  useCdn: false,
  perspective: 'published',
});

const noAssets = {
  image: (): string => fail('A skill cannot hold an image.'),
  file: (): string => fail('A skill cannot hold a file.'),
};

function section(title: string, lines: string[]): void {
  if (lines.length === 0) return;

  console.info(`\n${title}`);
  for (const line of lines) console.info(`  ${line}`);
}

/**
 * Names can repeat, so the id is always printed.
 */
function skillLabel(id: string, names: ReadonlyMap<string, null | string>): string {
  if (!names.has(id)) return `${id} (no such skill)`;

  return `${names.get(id) ?? 'name unavailable'} (${id})`;
}

function reportSkipped(skipped: SkippedDocument[]): void {
  section(
    'Skipped documents (invalid fields)',
    skipped.map((item) => `${item.type} ${item.id}: ${item.paths.join(', ')}`),
  );
}

function report(plan: SkillCopyPlan, skipped: SkippedDocument[]): void {
  const linked = (type: 'experience' | 'project'): number =>
    plan.link.filter((item) => item.type === type).length;
  const names = new Map(plan.create.map((item) => [item.skill.id, item.skill.name.en]));

  section(
    `Create ${plan.create.length} skills`,
    plan.create.map((item) => `${item.skill.name.en} (${item.sourceType} ${item.sourceId})`),
  );
  section(
    `Link ${linked('project')} projects and ${linked('experience')} experience entries`,
    plan.link.map(
      (item) =>
        `${item.type} ${item.id}: +${item.added.length} (${item.added
          .map((id) => (names.has(id) ? skillLabel(id, names) : id))
          .join(', ')})`,
    ),
  );
  section(
    'Overflow (not linked, over the limit)',
    plan.overflow.map(
      (item) =>
        `${item.type} ${item.id}: ${item.current} stored + ${item.missing} missing > ${item.cap}`,
    ),
  );
  section(
    'Unresolved (skill missing, not linked)',
    plan.unresolved.map((item) => `${item.type} ${item.id}: ${item.skillIds.join(', ')}`),
  );
  section(
    'Invalid sources (not copied)',
    plan.invalid.map((item) => `${item.sourceId}: ${item.message}`),
  );
  reportSkipped(skipped);
  section(
    'Drift (copy differs from its source; informational)',
    plan.drift.map(
      (item) =>
        `${item.sourceId} → ${item.skillId}: ${item.fields.join(', ')} (source ${item.sourceUpdatedAt}, copy ${item.skillUpdatedAt})`,
    ),
  );
  section(
    'Name collisions (informational)',
    plan.collisions.map(
      (item) =>
        `"${item.key}": ${item.entries.map((entry) => `${entry.type} ${entry.id}`).join(', ')}`,
    ),
  );
}

function isConflict(error: unknown): boolean {
  return (error as { statusCode?: number } | null)?.statusCode === 409;
}

async function load(): Promise<Awaited<ReturnType<typeof loadSkillCopyInput>>> {
  return loadSkillCopyInput((query) => client.fetch(query));
}

async function apply(plan: SkillCopyPlan): Promise<boolean> {
  for (let start = 0; start < plan.create.length; start += 100) {
    const transaction = client.transaction();

    for (const item of plan.create.slice(start, start + 100)) {
      transaction.createIfNotExists(toSanityDocument('skill', item.skill, noAssets));
    }

    await transaction.commit({ tag: 'skills.migrate', visibility: 'sync' });
  }

  let conflicts = 0;

  for (const item of plan.link) {
    const patch = client.patch(item.id);

    if (item.rev) patch.ifRevisionId(item.rev);

    try {
      await client
        .transaction()
        .patch(patch.set({ skills: references(item.id, 'skills', item.skillIds) }))
        .commit({ tag: 'skills.migrate', visibility: 'sync' });
    } catch (error) {
      if (isConflict(error)) {
        conflicts += 1;
        console.error(`✗ ${item.type} ${item.id} changed since it was read; re-run.`);
        continue;
      }

      throw error;
    }
  }

  return conflicts === 0;
}

async function loadUnsetPlan(
  accepted: string[] = [],
): Promise<{ plan: LegacyRefsPlan; skipped: SkippedDocument[] }> {
  const { input, skipped } = await loadLegacyOwners((query) => client.fetch(query));

  return { plan: planUnsetLegacyRefs(input, accepted), skipped };
}

async function reportUnset(plan: LegacyRefsPlan, skipped: SkippedDocument[]): Promise<void> {
  const skills = await client.fetch<Array<{ id: string; name: null | string }>>(
    '*[_type == "skill"]{ "id": _id, "name": name.en }',
  );
  const names = new Map(skills.map((skill) => [skill.id, skill.name]));

  section(
    `Unset technologies on ${plan.unset.length} owners`,
    plan.unset.map((item) => `${item.type} ${item.id}: ${item.links} links`),
  );
  section(
    'Refused (technologies without the matching skill link, left untouched)',
    plan.refused.map(
      (item) =>
        `${item.type} ${item.id}: missing ${item.missing.map((id) => skillLabel(id, names)).join(', ')}\n`
        + `      to keep its skills as they are: --accept-skills ${acceptanceFor(item)}`,
    ),
  );
  reportSkipped(skipped);
}

async function unsetMain(): Promise<void> {
  const { plan, skipped } = await loadUnsetPlan(args['accept-skills']);

  await reportUnset(plan, skipped);

  if (plan.unmatched.length > 0) {
    fail(
      `No refused owner matches --accept-skills ${plan.unmatched.join(', ')}: it is already unset, was edited since, or is mistyped. Nothing was written. Start again from a dry run without --accept-skills.`,
    );
  }

  if (args.apply) {
    try {
      await unsetLegacyRefs(client, plan.unset);
    } catch (error) {
      if (isConflict(error)) fail('A document changed since it was read. Run the command again.');

      throw error;
    }
  } else if (!args.check) {
    console.info('\nDry run: nothing written. Re-run with --apply.');

    return;
  }

  const after = args.apply ? await loadUnsetPlan() : { plan, skipped };

  if (!isUnsetComplete(after.plan) || after.skipped.length > 0) {
    fail(
      `Left to do: ${after.plan.unset.length} to unset, ${after.plan.refused.length} refused, ${after.skipped.length} skipped. See docs/SANITY.md for how to resolve a refused owner.`,
    );
  }

  console.info('\n✓ No owner stores technology links.');
}

// Drafts count here: they can hold a link or be a legacy document themselves.
const rawClient = client.withConfig({ perspective: 'raw' });
const fetchRaw = (query: string): Promise<unknown> => rawClient.fetch(query);

function reportDelete(plan: LegacyDeletePlan): void {
  section(
    `Delete ${plan.remaining.length} documents`,
    plan.remaining.map((item) => `${item.type} ${item.id}: ${item.name}`),
  );
  section(
    'Refused: still referenced (publish or discard drafts, then run --unset-legacy-refs --apply)',
    plan.referenced.map((item) => `${item.type} ${item.id}: ${item.referencedBy.join(', ')}`),
  );
  section(
    'Refused: no skill copy (run skills:migrate --apply)',
    plan.missing
      .filter((item) => item.published)
      .map((item) => `${item.type} ${item.id}: missing ${item.skillId}`),
  );
  section(
    'Refused: never published, so it cannot be copied (publish it and run skills:migrate --apply, or keep its content elsewhere and discard it)',
    plan.missing
      .filter((item) => !item.published)
      .map((item) => `${item.type} ${item.id}: ${item.name}`),
  );
}

const BACKUP_DIRECTORY = path.resolve(import.meta.dirname, '../.cache');
// Function declarations do not see that both were checked above.
const BACKUP_TARGET: LegacyTarget = { projectId: env.SANITY_PROJECT_ID, dataset };

async function backupLegacy(documents: unknown[]): Promise<void> {
  const { file, sha256 } = await writeLegacyBackup(BACKUP_DIRECTORY, BACKUP_TARGET, documents);

  console.info(
    `\nBackup: ${documents.length} documents in ${file}\nsha256: ${sha256}\nIt is the only way back. Copy it to a private place outside this machine and compare the checksum before you confirm.`,
  );
}

/**
 * Checks the copies of everything in this machine's backups, not only of this
 * run, so repeating the command also completes one that was interrupted.
 */
async function checkCopies(skillIds: string[]): Promise<void> {
  const { files, ids } = await readLegacyBackups(BACKUP_DIRECTORY, BACKUP_TARGET);
  const lost = lostSkillCopies(ids, skillIds);

  if (lost.length > 0) {
    fail(
      `No technology or practice documents remain, but these skill copies no longer exist: ${lost.join(', ')}. If you removed them on purpose, there is nothing else to do. If not, see docs/SANITY.md for how to bring them back from the backup.`,
    );
  }

  if (files.length === 0) {
    console.info(
      '\nNo technology or practice documents remain. There is no backup on this machine, so the skill copies were not checked.',
    );

    return;
  }

  section(`Backups checked: ${files.length}, with ${ids.length} documents`, files);
  console.info(
    '\n✓ No technology or practice documents remain, and every skill copy in these backups exists. Compare the list with the backups you copied: if one is missing, put it back and run --check.',
  );
}

async function confirmDelete(count: number): Promise<boolean> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(
    `Delete ${count} documents from "${dataset}"? Type the dataset name to confirm: `,
  );

  prompt.close();

  return answer.trim() === dataset;
}

/**
 * A guard of `deleteLegacy` failed: a stale revision or a missing document.
 */
function isGuardError(error: unknown): boolean {
  return isConflict(error) || (error as { statusCode?: number } | null)?.statusCode === 404;
}

async function deleteMain(): Promise<void> {
  const input = await loadLegacyDeleteInput(fetchRaw);
  const plan = planDeleteLegacy(input);

  reportDelete(plan);

  if (plan.remaining.length === 0) {
    await checkCopies(input.skillIds);

    return;
  }

  if (args.check) fail(`${plan.remaining.length} technology and practice documents remain.`);

  if (!canDeleteLegacy(plan)) fail('Nothing deleted: fix the refused documents first.');

  if (!args.apply) {
    console.info('\nDry run: nothing deleted. Re-run with --apply.');

    return;
  }

  if (!process.stdin.isTTY) fail('--delete-legacy --apply needs an interactive terminal.');

  // The final check needs every backup, so a damaged one stops the run here.
  await readLegacyBackups(BACKUP_DIRECTORY, BACKUP_TARGET);

  let deleted: boolean;

  try {
    deleted = await deleteLegacy(plan, {
      client: rawClient,
      fetch: fetchRaw,
      backup: backupLegacy,
      confirm: confirmDelete,
    });
  } catch (error) {
    if (isGuardError(error)) {
      fail(
        'A technology, a practice or a skill copy changed during the delete. Its batch was not deleted, but earlier ones may have been. Keep the backup and run the command again.',
      );
    }

    throw error;
  }

  if (!deleted) fail('Aborted: nothing deleted.');

  const after = await loadLegacyDeleteInput(fetchRaw);

  if (after.documents.length > 0) {
    fail(`${after.documents.length} technology and practice documents remain.`);
  }

  await checkCopies(after.skillIds);
}

async function main(): Promise<void> {
  const mode = args.apply ? 'apply' : args.check ? 'check' : 'dry run';
  const task = args['delete-legacy']
    ? 'delete legacy documents'
    : args['unset-legacy-refs']
      ? 'unset legacy references'
      : 'copy';

  console.info(`Dataset: ${dataset} · task: ${task} · mode: ${mode}`);

  if (args['unset-legacy-refs']) {
    await unsetMain();

    return;
  }

  if (args['delete-legacy']) {
    await deleteMain();

    return;
  }

  const { input, skipped } = await load();
  const plan = planSkillCopy(input, new Date().toISOString());

  report(plan, skipped);

  if (args.check) {
    if (isPlanComplete(plan) && skipped.length === 0) {
      console.info('\n✓ Nothing left to do.');

      return;
    }

    fail(
      skipped.length > 0
        ? 'Some documents were skipped (invalid fields) or skills are missing or not linked. Fix the skipped documents, then run with --apply.'
        : 'Skills are missing or not linked. Run with --apply.',
    );
  }

  if (!args.apply) {
    console.info('\nDry run: nothing written. Re-run with --apply.');

    return;
  }

  const clean = await apply(plan);
  const reloaded = await load();
  const after = planSkillCopy(reloaded.input, new Date().toISOString());

  console.info(
    isPlanComplete(after) && reloaded.skipped.length === 0
      ? '\n✓ Nothing left to do.'
      : `\nLeft to do: ${after.create.length} skills, ${after.link.length} links, ${after.overflow.length} overflow, ${after.unresolved.length} unresolved, ${after.invalid.length} invalid, ${reloaded.skipped.length} skipped.`,
  );
  console.info('Then press "Revalidate all public pages" in the admin dashboard.');

  if (!clean) process.exit(1);
}

main().catch((error: unknown) => {
  fail(error instanceof Error ? error.message : 'Migration failed.');
});

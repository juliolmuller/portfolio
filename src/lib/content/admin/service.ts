import { z } from 'zod';

import {
  documentIdSchema,
  type DocumentOf,
  documentSchemas,
  type DocumentType,
  SKILL_LINK_CAPS,
} from '../schema';
import { type FieldErrors, labelOf, pruneEmpty, toFieldErrors } from './normalize';
import {
  type AdminDoc,
  type AdminStore,
  type Reference,
  type SkillLinkChange,
  type SkillLinkOwner,
} from './types';

export const SINGLETONS = ['profile', 'contact', 'resume'] as const;
const singletons: readonly DocumentType[] = SINGLETONS;
const ORDER_STEP = 10;

/**
 * Side effects the service triggers; injected so tests stay pure.
 */
export interface AdminHooks {
  audit(event: { action: string; id: string; type: DocumentType }): void;
  now(): Date;
  revalidate(type: DocumentType, slugs: string[]): void;
}

export type SaveOutcome =
  | {
      doc: Record<string, unknown>;
      id: string;
      ok: true;
      rev: string;
      slug?: string;
    }
  | {
      fieldErrors: FieldErrors;
      formErrors: string[];
      kind: 'invalid';
      ok: false;
    }
  | { kind: 'conflict' | 'exists' | 'missing' | 'readonly'; ok: false };

export type DeleteOutcome =
  | { kind: 'conflict' | 'missing' | 'readonly' | 'singleton'; ok: false }
  | { kind: 'in-use'; ok: false; references: Reference[] }
  | { ok: true };

export type FlagOutcome =
  { kind: 'conflict' | 'missing' | 'readonly'; ok: false } | { ok: true; rev: string };

/**
 * The owners (by id) that should link a skill, per owner type.
 */
export const skillUsageSchema = z.object({
  education: z.array(documentIdSchema),
  experience: z.array(documentIdSchema),
  project: z.array(documentIdSchema),
});

export type SkillUsage = z.infer<typeof skillUsageSchema>;

export type SkillUsageOutcome =
  | { changed: number; ok: true }
  | { fieldErrors: FieldErrors; formErrors: string[]; kind: 'invalid'; ok: false }
  | { kind: 'conflict' | 'missing' | 'readonly'; ok: false };

const SKILL_OWNER_TYPES = Object.keys(SKILL_LINK_CAPS) as SkillLinkOwner[];
const OWNER_NOUN: Record<SkillLinkOwner, string> = {
  project: 'project',
  experience: 'experience entry',
  education: 'education entry',
};

/**
 * The ids, in list order, of the owners whose `skillIds` include the skill.
 */
export function skillUsageOf(
  lists: Record<SkillLinkOwner, AdminDoc[]>,
  skillId: string,
): SkillUsage {
  const linked = (owners: AdminDoc[]): string[] =>
    owners
      .filter((owner) => ((owner['skillIds'] as string[] | undefined) ?? []).includes(skillId))
      .map((owner) => owner.id);

  return {
    project: linked(lists.project),
    experience: linked(lists.experience),
    education: linked(lists.education),
  };
}

/**
 * Reads where a skill is used, straight from the owners (D93).
 */
export async function readSkillUsage(store: AdminStore, skillId: string): Promise<SkillUsage> {
  const lists = await Promise.all(
    SKILL_OWNER_TYPES.map(async (type) => [type, await store.list(type)] as const),
  );

  return skillUsageOf(Object.fromEntries(lists) as Record<SkillLinkOwner, AdminDoc[]>, skillId);
}

/**
 * Two usages are the same when each type holds the same set of ids.
 */
export function sameUsage(a: SkillUsage, b: SkillUsage): boolean {
  return SKILL_OWNER_TYPES.every((type) => {
    const left = new Set(a[type]);
    const right = new Set(b[type]);

    return left.size === right.size && [...left].every((id) => right.has(id));
  });
}

const META_KEYS = ['id', 'rev', 'updatedAt', 'isFixture', 'order'];

const invalid = (fieldErrors: FieldErrors, formErrors: string[] = []): SaveOutcome => ({
  ok: false,
  kind: 'invalid',
  fieldErrors,
  formErrors,
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Types frozen after the move to Skills (D102), with the reason shown in the
 * admin. Every mutation on them is refused.
 */
export const LEGACY_TYPES = {
  technology: 'Technologies moved to Skills',
  practice: 'Practices moved to Skills',
} as const satisfies Partial<Record<DocumentType, string>>;

export function legacyReason(type: DocumentType): null | string {
  return (LEGACY_TYPES as Partial<Record<DocumentType, string>>)[type] ?? null;
}

/**
 * Why `type` cannot be edited: the store-wide reason first, then the legacy
 * one.
 */
export function readOnlyReasonFor(
  store: Pick<AdminStore, 'readOnlyReason'>,
  type: DocumentType,
): null | string {
  return store.readOnlyReason ?? legacyReason(type);
}

const unique = <T>(values: T[]): T[] => [...new Set(values)];

export function createAdminService(
  store: AdminStore,
  hooks: AdminHooks,
): {
  readOnlyReason: null | string;
  remove(type: DocumentType, id: string, rev?: string): Promise<DeleteOutcome>;
  reorder(type: DocumentType, ids: string[]): Promise<FlagOutcome>;
  save(type: DocumentType, id: null | string, values: unknown, rev?: string): Promise<SaveOutcome>;
  saveSkillUsage(
    skillId: string,
    usage: SkillUsage,
    expected?: SkillUsage,
  ): Promise<SkillUsageOutcome>;
  setFlag(
    type: DocumentType,
    id: string,
    field: 'featured' | 'visible',
    value: boolean,
    rev?: string,
  ): Promise<FlagOutcome>;
} {
  const readonly = store.readOnlyReason !== null;

  async function nextOrder(type: DocumentType): Promise<number> {
    const docs = await store.list(type);
    const max = Math.max(0, ...docs.map((doc) => Number(doc['order'] ?? 0)));

    return max + ORDER_STEP;
  }

  /**
   * Without an icon source a skill is never in the cloud and keeps no stale
   * icon data.
   */
  function normalizeSkill(candidate: Record<string, unknown>): void {
    if (candidate['iconSource']) return;

    candidate['showInCloud'] = false;
    delete candidate['iconSlug'];
    delete candidate['customSvg'];
    delete candidate['monogram'];
  }

  /**
   * A slug change keeps the old one so its URL still redirects (§8.4).
   */
  function trackSlugs(candidate: Record<string, unknown>, existing: AdminDoc | null): void {
    const slug = candidate['slug'] as string | undefined;
    const previous = ((candidate['previousSlugs'] as string[] | undefined) ?? []).filter(
      (item) => item !== slug,
    );
    const old = existing?.['slug'] as string | undefined;

    candidate['previousSlugs'] = unique(old && old !== slug ? [...previous, old] : previous);
  }

  async function crossChecks(
    type: DocumentType,
    doc: Record<string, unknown>,
  ): Promise<FieldErrors> {
    const errors: FieldErrors = {};

    if (type === 'project') {
      const others = (await store.list('project')).filter((item) => item.id !== doc['id']);
      const slug = doc['slug'] as string;
      const taken = others.find(
        (item) =>
          item['slug'] === slug
          || ((item['previousSlugs'] as string[] | undefined) ?? []).includes(slug),
      );

      if (taken) errors['slug'] = 'Another project already uses this slug';

      const previous = (doc['previousSlugs'] as string[]).find((old) =>
        others.some((item) => item['slug'] === old),
      );

      if (previous) errors['previousSlugs'] = `"${previous}" is the slug of another project`;
    }

    if (type === 'project' || type === 'experience') {
      const known = new Set((await store.list('technology')).map((tech) => tech.id));

      (doc['techIds'] as string[]).forEach((techId, index) => {
        if (!known.has(techId)) errors[`techIds.${index}`] = 'Unknown technology';
      });
    }

    if (type === 'project' || type === 'experience' || type === 'education') {
      const known = new Set((await store.list('skill')).map((skill) => skill.id));

      ((doc['skillIds'] as string[] | undefined) ?? []).forEach((skillId, index) => {
        if (!known.has(skillId)) errors[`skillIds.${index}`] = 'Unknown skill';
      });
    }

    return errors;
  }

  return {
    readOnlyReason: store.readOnlyReason,

    /**
     * Validates and writes one document. `id` is `null` for a new document;
     * `rev` is the revision the form loaded (optimistic concurrency).
     */
    async save(
      type: DocumentType,
      id: null | string,
      values: unknown,
      rev?: string,
    ): Promise<SaveOutcome> {
      if (readonly || legacyReason(type) !== null) return { ok: false, kind: 'readonly' };

      if (!isObject(values)) return invalid({}, ['Invalid form data']);

      const singleton = singletons.includes(type);
      const documentId = singleton ? type : (id ?? `${type}.${crypto.randomUUID()}`);
      const existing = await store.get(type, documentId);

      if (!singleton && id && !existing) return { ok: false, kind: 'missing' };

      if (!singleton && !id && existing) return { ok: false, kind: 'exists' };

      const clean = pruneEmpty(
        Object.fromEntries(Object.entries(values).filter(([key]) => !META_KEYS.includes(key))),
      ) as Record<string, unknown> | undefined;
      const candidate: Record<string, unknown> = {
        ...clean,
        id: documentId,
        updatedAt: hooks.now().toISOString(),
        ...(existing?.isFixture ? { isFixture: true } : {}),
      };

      if (type !== 'profile' && type !== 'contact' && type !== 'resume') {
        candidate['order'] = Number(existing?.['order'] ?? (await nextOrder(type)));
      }

      if (type === 'project') trackSlugs(candidate, existing);

      if (type === 'skill') normalizeSkill(candidate);

      const result = documentSchemas[type].safeParse(candidate);

      if (!result.success) {
        const { fieldErrors, formErrors } = toFieldErrors(result.error.issues);

        return invalid(fieldErrors, formErrors);
      }

      const parsed = result.data as Record<string, unknown>;
      const crossErrors = await crossChecks(type, parsed);

      if (Object.keys(crossErrors).length > 0) return invalid(crossErrors);

      const written = await store.write(type, parsed as DocumentOf<typeof type>, {
        isNew: !existing,
        expectedRev: existing ? rev : undefined,
      });

      if (!written.ok) return { ok: false, kind: written.reason };

      const slug = parsed['slug'] as string | undefined;
      const oldSlug = existing?.['slug'] as string | undefined;

      hooks.revalidate(type, unique([slug, oldSlug].filter(Boolean) as string[]));
      hooks.audit({
        type,
        id: documentId,
        action: existing ? 'update' : 'create',
      });

      return {
        ok: true,
        id: documentId,
        rev: written.rev,
        doc: { ...parsed, rev: written.rev },
        ...(slug ? { slug } : {}),
      };
    },

    async remove(type: DocumentType, id: string, rev?: string): Promise<DeleteOutcome> {
      if (readonly || legacyReason(type) !== null) return { ok: false, kind: 'readonly' };

      if (singletons.includes(type)) return { ok: false, kind: 'singleton' };

      const existing = await store.get(type, id);

      if (!existing) return { ok: false, kind: 'missing' };

      if (type === 'technology' || type === 'skill') {
        const references = await store.referencesTo(id);

        if (references.length > 0) return { ok: false, kind: 'in-use', references };
      }

      const result = await store.remove(type, id, rev);

      if (!result.ok)
        return {
          ok: false,
          kind: result.reason === 'exists' ? 'conflict' : result.reason,
        };

      hooks.revalidate(type, [existing['slug'] as string].filter(Boolean));
      hooks.audit({ type, id, action: 'delete' });

      return { ok: true };
    },

    /**
     * Visibility and featured toggles skip full validation on purpose.
     */
    async setFlag(
      type: DocumentType,
      id: string,
      field: 'featured' | 'visible',
      value: boolean,
      rev?: string,
    ): Promise<FlagOutcome> {
      if (readonly || legacyReason(type) !== null) return { ok: false, kind: 'readonly' };

      const existing = await store.get(type, id);

      if (!existing) return { ok: false, kind: 'missing' };

      const result = await store.patch(type, id, { [field]: value }, rev);

      if (!result.ok)
        return {
          ok: false,
          kind: result.reason === 'exists' ? 'conflict' : result.reason,
        };

      hooks.revalidate(type, [existing['slug'] as string].filter(Boolean));
      hooks.audit({ type, id, action: `${field}=${value}` });

      return { ok: true, rev: result.rev };
    },

    /**
     * Makes `usage` the set of owners that link the skill: appends the skill to
     * owners that gain it and removes it from the ones that drop it, in one
     * all-or-nothing write. Other links keep their order. With `expected`, the
     * write is refused (`conflict`) when the stored usage no longer matches
     * it.
     */
    async saveSkillUsage(
      skillId: string,
      usage: SkillUsage,
      expected?: SkillUsage,
    ): Promise<SkillUsageOutcome> {
      if (readonly) return { ok: false, kind: 'readonly' };

      // A missing key must not read as "no owners" and unlink the skill everywhere.
      const parsed = skillUsageSchema.safeParse(usage);

      if (!parsed.success) {
        return { ok: false, kind: 'invalid', ...toFieldErrors(parsed.error.issues) };
      }

      const parsedExpected =
        expected === undefined ? undefined : skillUsageSchema.safeParse(expected);

      if (parsedExpected && !parsedExpected.success) {
        return { ok: false, kind: 'invalid', ...toFieldErrors(parsedExpected.error.issues) };
      }

      if (!(await store.get('skill', skillId))) return { ok: false, kind: 'missing' };

      const fieldErrors: FieldErrors = {};
      const changes: SkillLinkChange[] = [];
      const slugs: string[] = [];
      const changedTypes = new Set<SkillLinkOwner>();
      const lists = await Promise.all(
        SKILL_OWNER_TYPES.map(async (type) => [type, await store.list(type)] as const),
      );

      if (
        parsedExpected?.success
        && !sameUsage(
          skillUsageOf(Object.fromEntries(lists) as Record<SkillLinkOwner, AdminDoc[]>, skillId),
          parsedExpected.data,
        )
      ) {
        return { ok: false, kind: 'conflict' };
      }

      for (const [type, owners] of lists) {
        const byId = new Map(owners.map((owner) => [owner.id, owner]));
        const sent = parsed.data[type];
        const wanted = new Set(sent);

        sent.forEach((id, index) => {
          if (!byId.has(id)) fieldErrors[`${type}.${index}`] = `Unknown ${OWNER_NOUN[type]}`;
        });

        for (const owner of owners) {
          const skillIds = (owner['skillIds'] as string[] | undefined) ?? [];
          const has = skillIds.includes(skillId);
          const want = wanted.has(owner.id);

          if (want === has) continue;

          let next: string[];

          if (want) {
            const cap = SKILL_LINK_CAPS[type];

            if (skillIds.length >= cap) {
              fieldErrors[`${type}.${sent.indexOf(owner.id)}`] =
                `${labelOf(owner)} already has the maximum of ${cap} skills`;
              continue;
            }

            next = [...skillIds, skillId];
          } else {
            next = skillIds.filter((id) => id !== skillId);
          }

          changes.push({ type, id: owner.id, skillIds: next, expectedRev: owner.rev ?? '' });
          changedTypes.add(type);

          if (type === 'project') slugs.push(owner['slug'] as string);
        }
      }

      if (Object.keys(fieldErrors).length > 0) {
        return { ok: false, kind: 'invalid', fieldErrors, formErrors: [] };
      }

      if (changes.length === 0) return { ok: true, changed: 0 };

      const result = await store.setSkillLinks(changes);

      if (!result.ok) {
        return { ok: false, kind: result.reason === 'exists' ? 'conflict' : result.reason };
      }

      for (const type of changedTypes) {
        hooks.revalidate(type, type === 'project' ? unique(slugs.filter(Boolean)) : []);
      }

      hooks.audit({ type: 'skill', id: skillId, action: 'skill-usage' });

      return { ok: true, changed: changes.length };
    },

    /**
     * Renumbers `order` (10, 20, …) to match `ids`; only changed rows are
     * written.
     */
    async reorder(type: DocumentType, ids: string[]): Promise<FlagOutcome> {
      if (readonly || legacyReason(type) !== null) return { ok: false, kind: 'readonly' };

      const docs = new Map((await store.list(type)).map((doc) => [doc.id, doc]));
      let last = '';
      for (const [index, id] of ids.entries()) {
        const doc = docs.get(id);

        if (!doc) return { ok: false, kind: 'missing' };

        const order = (index + 1) * ORDER_STEP;

        if (doc['order'] !== order) {
          const result = await store.patch(type, id, { order });

          if (!result.ok)
            return {
              ok: false,
              kind: result.reason === 'exists' ? 'conflict' : result.reason,
            };

          last = result.rev;
        }
      }
      hooks.revalidate(type, []);
      hooks.audit({ type, id: '*', action: 'reorder' });

      return { ok: true, rev: last };
    },
  };
}

export type AdminService = ReturnType<typeof createAdminService>;

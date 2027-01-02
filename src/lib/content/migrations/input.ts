import 'server-only';

import { z } from 'zod';

import { stripNulls } from '../pipeline';
import { adminListQuery } from '../sanity/queries';
import { documentIdSchema, skillSchema } from '../schema';
import { legacyListQuery, legacyOwnerLinksQuery, legacySchemas } from './legacy';
import { type LegacyRefsInput } from './legacy-refs';
import { type SkillCopyInput, type SkillOwnerRef } from './plan';

/**
 * Loads and validates what `planSkillCopy` needs (#65). Sources are parsed with
 * the full document schemas and skipped when invalid; owners only need their id
 * and link lists, so an unrelated invalid field does not block them. Owners are
 * read raw, including the legacy `technologies` field the content contract no
 * longer has.
 */

const ownerSchema = z.object({
  id: documentIdSchema,
  rev: z.string().min(1).max(64),
  hasLegacyRefs: z.boolean().default(false),
  techIds: z.array(documentIdSchema).default([]),
  skillIds: z.array(documentIdSchema).default([]),
});

export interface SkippedDocument {
  id: string;
  /**
   * Field paths only, never values.
   */
  paths: string[];
  type: string;
}

export type GroqRunner = (query: string) => Promise<unknown>;

function idOf(row: unknown): string {
  const id = (row as { id?: unknown } | null)?.id;

  return typeof id === 'string' ? id : '(no id)';
}

function pathsOf(error: z.ZodError): string[] {
  return [...new Set(error.issues.map((issue) => issue.path.join('.') || '(root)'))];
}

async function loadRows(fetch: GroqRunner, query: string): Promise<unknown[]> {
  const result = await fetch(query);

  return Array.isArray(result) ? result.map(stripNulls) : [];
}

async function loadOwners(
  fetch: GroqRunner,
  type: 'experience' | 'project',
  skipped: SkippedDocument[],
): Promise<SkillOwnerRef[]> {
  const valid: SkillOwnerRef[] = [];

  for (const row of await loadRows(fetch, legacyOwnerLinksQuery(type))) {
    const result = ownerSchema.safeParse(row);

    if (result.success) {
      valid.push(result.data);
    } else {
      skipped.push({ type, id: idOf(row), paths: pathsOf(result.error) });
    }
  }

  return valid;
}

/**
 * The owners alone, for `--unset-legacy-refs` (#88).
 */
export async function loadLegacyOwners(
  fetch: GroqRunner,
): Promise<{ input: LegacyRefsInput; skipped: SkippedDocument[] }> {
  const skipped: SkippedDocument[] = [];
  const projects = await loadOwners(fetch, 'project', skipped);
  const experience = await loadOwners(fetch, 'experience', skipped);

  return { input: { projects, experience }, skipped };
}

export async function loadSkillCopyInput(
  fetch: GroqRunner,
): Promise<{ input: SkillCopyInput; skipped: SkippedDocument[] }> {
  const skipped: SkippedDocument[] = [];

  async function sources<T extends z.ZodType>(
    type: string,
    schema: T,
    query: string,
  ): Promise<Array<z.infer<T>>> {
    const valid: Array<z.infer<T>> = [];

    for (const row of await loadRows(fetch, query)) {
      const result = schema.safeParse(row);

      if (result.success) {
        valid.push(result.data);
      } else {
        skipped.push({ type, id: idOf(row), paths: pathsOf(result.error) });
      }
    }

    return valid;
  }

  const technologies = await sources(
    'technology',
    legacySchemas.technology,
    legacyListQuery('technology'),
  );
  const practices = await sources('practice', legacySchemas.practice, legacyListQuery('practice'));
  const skills = await sources('skill', skillSchema, adminListQuery('skill'));
  const projects = await loadOwners(fetch, 'project', skipped);
  const experience = await loadOwners(fetch, 'experience', skipped);

  return { input: { technologies, practices, skills, projects, experience }, skipped };
}

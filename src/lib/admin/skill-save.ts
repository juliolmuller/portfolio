import { type FieldErrors, toFieldErrors } from '@/lib/content/admin/normalize';
import {
  type AdminService,
  sameUsage,
  type SaveOutcome,
  type SkillUsage,
  skillUsageSchema,
} from '@/lib/content/admin/service';

/**
 * What the editor gets back. A skill save can succeed while its links step
 * fails: then `ok` is true and `linkError` says what was not saved (D101).
 */
export type EditorSaveOutcome =
  | ({
      linkError?: { fieldErrors: FieldErrors; message: string };
      usage?: SkillUsage;
    } & Extract<SaveOutcome, { ok: true }>)
  | Extract<SaveOutcome, { ok: false }>;

type Service = Pick<AdminService, 'save' | 'saveSkillUsage'>;

const EMPTY_USAGE: SkillUsage = { project: [], experience: [], education: [] };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const partial = (reason: string): string =>
  `Skill saved; links not saved: ${reason}. Reload and try again.`;

/**
 * `project.3` becomes `usage.project`, several messages on one key are joined.
 */
function remapFieldErrors(fieldErrors: FieldErrors): FieldErrors {
  const mapped: FieldErrors = {};

  for (const [path, message] of Object.entries(fieldErrors)) {
    const key = `usage.${path.split('.')[0] ?? path}`;

    mapped[key] = mapped[key] ? `${mapped[key]}; ${message}` : message;
  }

  return mapped;
}

/**
 * Saves a skill, then its virtual `usage` field through `saveSkillUsage`. The
 * links are written only when they differ from the baseline the form loaded.
 */
export async function saveSkillWithUsage(
  service: Service,
  id: null | string,
  values: unknown,
  rev: string | undefined,
  usageBaseline: unknown,
): Promise<EditorSaveOutcome> {
  if (!isObject(values) || !('usage' in values)) return service.save('skill', id, values, rev);

  const { usage: rawUsage, ...rest } = values;
  const saved = await service.save('skill', id, rest, rev);

  if (!saved.ok) return saved;

  const usage = skillUsageSchema.safeParse(rawUsage);

  if (!usage.success) {
    const { fieldErrors, formErrors } = toFieldErrors(usage.error.issues);
    const reason = [...formErrors, ...Object.values(fieldErrors)].join('; ') || 'invalid links';

    return {
      ...saved,
      linkError: { message: partial(reason), fieldErrors: remapFieldErrors(fieldErrors) },
    };
  }

  const parsedBaseline = skillUsageSchema.safeParse(usageBaseline);
  const baseline = parsedBaseline.success ? parsedBaseline.data : EMPTY_USAGE;

  if (sameUsage(usage.data, baseline)) return { ...saved, usage: usage.data };

  let result: Awaited<ReturnType<Service['saveSkillUsage']>>;

  try {
    result = await service.saveSkillUsage(saved.id, usage.data, baseline);
  } catch {
    // The skill is already stored: report a partial save so the editor learns
    // its id instead of failing the whole action (a retry would duplicate it).
    return {
      ...saved,
      usage: usage.data,
      linkError: { message: partial('the links could not be written'), fieldErrors: {} },
    };
  }

  if (result.ok) return { ...saved, usage: usage.data };

  let reason: string;
  let fieldErrors: FieldErrors = {};

  switch (result.kind) {
    case 'conflict':
      reason = 'the links changed elsewhere';
      break;
    case 'invalid':
      reason =
        [...result.formErrors, ...Object.values(result.fieldErrors)].join('; ') || 'invalid links';
      fieldErrors = remapFieldErrors(result.fieldErrors);
      break;
    case 'missing':
      reason = 'the skill no longer exists';
      break;
    default:
      reason = 'this data is read-only';
  }

  return {
    ...saved,
    usage: usage.data,
    linkError: { message: partial(reason), fieldErrors },
  };
}

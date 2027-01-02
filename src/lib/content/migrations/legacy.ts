import { z } from 'zod';

import {
  checkSkillIcon,
  documentMeta,
  hexColorSchema,
  httpsUrlSchema,
  localized,
  orderSchema,
  skillIconFields,
  visibleSchema,
} from '../schema';
import { iconSources, skillCategories } from '../taxonomy';

/**
 * The technology and practice documents that Skills replaced (D93). They left
 * the content contract in #92 and live on only here, so `skills:migrate` can
 * still copy, check and delete what a dataset holds. Nothing else may import
 * this module.
 */

export const legacyTypes = ['technology', 'practice'] as const;

export type LegacyType = (typeof legacyTypes)[number];

const technologySchema = z
  .object({
    ...documentMeta,
    name: z.string().trim().min(1).max(40),
    category: z.enum(skillCategories).exclude(['engineering']),
    iconSource: z.enum(iconSources),
    ...skillIconFields,
    brandColor: hexColorSchema.optional(),
    url: httpsUrlSchema.optional(),
    priority: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    order: orderSchema,
    visible: visibleSchema,
  })
  .superRefine((tech, ctx) => {
    checkSkillIcon(tech, ctx);
  });

const practiceSchema = z.object({
  ...documentMeta,
  label: localized(60),
  order: orderSchema,
  visible: visibleSchema,
});

export const legacySchemas = { technology: technologySchema, practice: practiceSchema } as const;

export type TechnologyDocument = z.infer<typeof technologySchema>;
export type PracticeDocument = z.infer<typeof practiceSchema>;

const FIELDS: Record<LegacyType, string> = {
  technology: /* groq */ `name, category, iconSource, iconSlug,
  customSvg{ viewBox, paths }, monogram, brandColor, url, priority`,
  practice: 'label',
};

export const legacyListQuery = (
  type: LegacyType,
): string => /* groq */ `*[_type == "${type}"] | order(order asc, _id asc){
  "id": _id, "rev": _rev, "updatedAt": _updatedAt, isFixture, ${FIELDS[type]}, order, visible
}`;

/**
 * Raw stored technology links of the owners, which no read carries since #87.
 */
export const legacyOwnerLinksQuery = (type: 'experience' | 'project'): string =>
  `*[_type == "${type}"]{ "id": _id, "rev": _rev, "hasLegacyRefs": defined(technologies), "techIds": technologies[]._ref, "skillIds": skills[]._ref }`;

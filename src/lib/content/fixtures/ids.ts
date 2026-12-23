import { derivedId, stableId } from '../ids';
import { type DocumentType } from '../schema';

/**
 * Stable `<type>.<uuid>` id for a fixture document, derived from a readable key
 * so the seed stays idempotent and references can be written by name.
 */
export function fixtureId(type: DocumentType, key: string): string {
  return derivedId(type, key);
}

/**
 * Id of a fixture skill. Skills began as copies of technologies and practices
 * (D93), so the seed and `skills:migrate` agree only while the id still derives
 * from the id of the document it was copied from.
 */
export function legacySkillId(type: 'practice' | 'technology', key: string): string {
  return derivedId('skill', stableId(type, key));
}

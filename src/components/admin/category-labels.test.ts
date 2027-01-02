import { describe, expect, it } from 'vitest';

import { skillCategories } from '@/lib/content/taxonomy';

import { categoryOptions, isSkillCategory } from './category-labels';

describe('categoryOptions', () => {
  it('labels every category, software engineering last', () => {
    expect(categoryOptions(skillCategories)).toEqual([
      { value: 'language', label: 'Languages' },
      { value: 'frontend', label: 'Frontend' },
      { value: 'backend', label: 'Backend & APIs' },
      { value: 'data', label: 'Data & messaging' },
      { value: 'cloud', label: 'Cloud & DevOps' },
      { value: 'integration', label: 'Integrations & automation' },
      { value: 'ai', label: 'AI agents & tooling' },
      { value: 'engineering', label: 'Software engineering' },
    ]);
  });

  it('recognizes only known categories', () => {
    expect(isSkillCategory('ai')).toBe(true);
    expect(isSkillCategory('nope')).toBe(false);
  });
});

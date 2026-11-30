import { describe, expect, it } from 'vitest';

import { createFixturesAdminStore } from '@/lib/content/admin/fixtures-store';
import { createFixtureDataset } from '@/lib/content/fixtures/dataset';

import { loadFormOptions } from './form-options';

const store = createFixturesAdminStore(createFixtureDataset(), {
  readOnlyReason: 'test',
  writable: false,
});

describe('loadFormOptions', () => {
  it('gives sorted skill options and no technologies', async () => {
    const options = await loadFormOptions(store, { needsSkills: true });
    const skills = await store.list('skill');
    const labels = options.skillOptions.map((option) => option.label);

    expect(options.techOptions).toEqual([]);
    expect(options.skillOptions).toHaveLength(skills.length);
    expect(new Set(options.skillOptions.map((option) => option.value))).toEqual(
      new Set(skills.map((skill) => skill.id)),
    );
    expect(labels).toEqual(
      [...labels].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })),
    );

    const first = skills[0]!;
    const option = options.skillOptions.find((item) => item.value === first.id);

    expect(option?.label).toBe((first['name'] as { en: string }).en);
  });

  it('gives technologies only when asked', async () => {
    const options = await loadFormOptions(store, { needsTechnologies: true });

    expect(options.skillOptions).toEqual([]);
    expect(options.techOptions.length).toBeGreaterThan(0);
  });

  it('gives an area with neither flag nothing', async () => {
    await expect(loadFormOptions(store, {})).resolves.toEqual({
      skillOptions: [],
      techOptions: [],
      ownerOptions: { project: [], experience: [], education: [] },
    });
  });

  it('gives sorted owner options only when asked', async () => {
    const options = await loadFormOptions(store, { needsSkillOwners: true });
    const projects = await store.list('project');
    const experience = await store.list('experience');
    const labels = options.ownerOptions.project.map((option) => option.label);

    expect(options.skillOptions).toEqual([]);
    expect(options.ownerOptions.project).toHaveLength(projects.length);
    expect(options.ownerOptions.education.length).toBeGreaterThan(0);
    expect(labels).toEqual(
      [...labels].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })),
    );

    const job = experience[0]!;

    expect(options.ownerOptions.experience.find((item) => item.value === job.id)?.label).toBe(
      job['company'],
    );

    const project = projects[0]!;

    expect(options.ownerOptions.project.find((item) => item.value === project.id)?.label).toBe(
      (project['title'] as { en: string }).en,
    );
  });
});

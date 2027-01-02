import { icons as lucideIcons } from 'lucide-react';
import { createHash } from 'node:crypto';

import { documentSchemas, documentTypes } from '../schema';
import { skillRef } from './data/skills';
import { createFixtureDataset } from './dataset';

const dataset = createFixtureDataset();

const pascalCase = (name: string): string =>
  name.replace(/(^|-)([a-z0-9])/g, (_, __, char: string) => char.toUpperCase());

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((item) => collectStrings(item, out));
  else if (value && typeof value === 'object') {
    Object.values(value).forEach((item) => collectStrings(item, out));
  }

  return out;
}

describe('fixture dataset', () => {
  it('keeps the 112 skill ids stable, so a re-seed leaves no stale documents', () => {
    const ids = dataset.skill.map((skill) => skill.id);

    expect(ids).toHaveLength(112);
    // Golden digest of the ids in order: a new value means the development
    // dataset needs `sanity:seed --reset`.
    expect(createHash('sha256').update(ids.join('\n')).digest('hex')).toBe(
      '44b481576c20b301e97ae3b3d34c5089fdd9742679a4c7b91dffb7190fa17dc8',
    );
  });

  it('puts every skill with an icon in the cloud and the engineering ones after them', () => {
    const cloud = dataset.skill.filter((skill) => skill.showInCloud);
    const rest = dataset.skill.filter((skill) => !skill.showInCloud);

    expect(cloud).toHaveLength(96);
    expect(cloud.every((skill) => skill.iconSource)).toBe(true);
    expect(rest).toHaveLength(16);
    expect(rest.every((skill) => skill.categories.join() === 'engineering')).toBe(true);
    expect(Math.min(...rest.map((skill) => skill.order))).toBeGreaterThan(
      Math.max(...cloud.map((skill) => skill.order)),
    );
  });

  it('resolves skillRef by English name and rejects unknown names', () => {
    const solution = dataset.skill.find((skill) => skill.name.en === 'Solution architecture');

    expect(skillRef('TypeScript')).toBe('skill.99609fbb-7be5-5f16-8d36-abe063d9df76');
    expect(skillRef('Solution architecture')).toBe(solution?.id);
    expect(() => skillRef('Nope')).toThrow('Nope');
  });

  it('resolves every project and experience skill reference', () => {
    const skillIds = new Set(dataset.skill.map((skill) => skill.id));

    for (const project of dataset.project) {
      expect((project.skillIds ?? []).every((id) => skillIds.has(id))).toBe(true);
    }

    for (const job of dataset.experience) {
      const jobSkills = job.skillIds ?? [];

      expect(jobSkills.length).toBeGreaterThan(0);
      expect(jobSkills.every((id) => skillIds.has(id))).toBe(true);
    }
  });

  it('carries no technology references on projects or experience', () => {
    for (const doc of [...dataset.project, ...dataset.experience]) {
      expect('techIds' in doc).toBe(false);
    }
  });

  it('links the orbit dashboard to its skills by name', () => {
    const orbit = dataset.project.find((project) => project.slug === 'orbit-dashboard');

    expect(orbit?.skillIds).toEqual(
      ['TypeScript', 'React', 'Next.js', 'PostgreSQL', 'Redis'].map(skillRef),
    );
  });

  it('gives education entries existing skill references', () => {
    const skillIds = new Set(dataset.skill.map((skill) => skill.id));

    for (const entry of dataset.education) {
      expect((entry.skillIds ?? []).every((id) => skillIds.has(id))).toBe(true);
    }

    expect(dataset.education.some((entry) => (entry.skillIds ?? []).length > 1)).toBe(true);
    expect(
      dataset.education.some(
        (entry) => entry.kind === 'certification' && (entry.skillIds ?? []).length > 0,
      ),
    ).toBe(true);
  });

  it.each(documentTypes)('every %s document passes strict validation', (type) => {
    for (const document of dataset[type]) {
      const result = documentSchemas[type].safeParse(document);

      expect(
        result.success,
        `${type} ${document.id}: ${result.error?.issues
          .map((issue) => `${issue.path.join('.')} ${issue.message}`)
          .join('; ')}`,
      ).toBe(true);
    }
  });

  it('flags every document as fixture data', () => {
    for (const type of documentTypes) {
      for (const document of dataset[type]) {
        expect(document.isFixture).toBe(true);
      }
    }
  });

  it('has unique ids in the <type>.<uuid> format', () => {
    const ids = documentTypes.flatMap((type) => dataset[type].map((document) => document.id));

    expect(new Set(ids).size).toBe(ids.length);
    for (const type of documentTypes) {
      for (const { id } of dataset[type]) {
        if (id === type) continue;

        expect(id).toMatch(
          new RegExp(
            `^${type}\\.[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`,
          ),
        );
      }
    }
  });

  it('uses only example.com links outside the skills inventory', () => {
    const urls = collectStrings(
      documentTypes.filter((type) => type !== 'skill').map((type) => dataset[type]),
    ).filter((value) => /^(?:https?:|mailto:)/.test(value));

    expect(urls.length).toBeGreaterThan(10);
    for (const url of urls) {
      expect(url).toMatch(/^(https:\/\/example\.com(\/|$)|mailto:[^@]+@example\.com$)/);
    }
    expect(dataset.contact[0]?.email).toMatch(/@example\.com$/);
  });

  it('contains no placeholder text', () => {
    const text = collectStrings(dataset).join('\n');

    expect(text).not.toMatch(/lorem ipsum/i);
    // Case-sensitive: "todo" is a Portuguese word.
    expect(text).not.toMatch(/\b(?:TODO|TBD|FIXME)\b/);
  });

  it('references Lucide icons that exist', () => {
    for (const link of dataset.featuredLink) {
      if (!link.icon.startsWith('lucide:')) continue;

      expect(pascalCase(link.icon.slice('lucide:'.length)) in lucideIcons).toBe(true);
    }
  });

  it('references Devicon link icons that exist', async () => {
    const { resolveLinkIcon } = await import('../icons/resolve');
    const slugs = dataset.featuredLink
      .map((link) => link.icon)
      .filter((icon) => icon.startsWith('devicon:'));

    expect(slugs.length).toBeGreaterThan(0);

    for (const icon of slugs) {
      expect((await resolveLinkIcon(icon)).type, icon).toBe('svg');
    }
  });

  it('covers every project kind and the Appendix A cases', () => {
    const projects = dataset.project;

    expect(new Set(projects.map((project) => project.kind)).size).toBe(6);
    expect(projects.filter((project) => project.featured)).toHaveLength(3);
    expect(projects.filter((project) => project.visible === false)).toHaveLength(1);
    expect(projects.find((project) => project.slug === 'invoice-bot')?.cover).toBeUndefined();
    expect(projects.find((project) => project.slug === 'pay-bridge')?.previousSlugs).toEqual([
      'paybridge',
    ]);
  });
});

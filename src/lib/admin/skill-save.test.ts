import { describe, expect, it, vi } from 'vitest';

import { type AdminService } from '@/lib/content/admin/service';

import { saveSkillWithUsage } from './skill-save';

const empty = { project: [], experience: [], education: [] };
const saved = { ok: true as const, id: 'skill.1', rev: 'r1', doc: { id: 'skill.1' } };

function fakeService(usageResult: Awaited<ReturnType<AdminService['saveSkillUsage']>>): {
  save: ReturnType<typeof vi.fn>;
  saveSkillUsage: ReturnType<typeof vi.fn>;
} {
  return {
    save: vi.fn().mockResolvedValue(saved),
    saveSkillUsage: vi.fn().mockResolvedValue(usageResult),
  };
}

const run = (
  service: ReturnType<typeof fakeService>,
  usage: unknown,
  baseline: unknown = empty,
): ReturnType<typeof saveSkillWithUsage> =>
  saveSkillWithUsage(service as never, null, { name: 'x', usage }, undefined, baseline);

describe('saveSkillWithUsage', () => {
  it('removes usage from the values passed to save', async () => {
    const service = fakeService({ ok: true, changed: 0 });

    await run(service, empty);

    expect(service.save).toHaveBeenCalledWith('skill', null, { name: 'x' }, undefined);
  });

  it('skips the links step when usage is unchanged', async () => {
    const service = fakeService({ ok: true, changed: 0 });
    const outcome = await run(
      service,
      { ...empty, project: ['a', 'b'] },
      { ...empty, project: ['b', 'a'] },
    );

    expect(service.saveSkillUsage).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ ok: true });
    expect('linkError' in outcome).toBe(false);
  });

  it('writes links with the baseline as expected', async () => {
    const service = fakeService({ ok: true, changed: 1 });
    const usage = { ...empty, project: ['project.a'] };
    const outcome = await run(service, usage);

    expect(service.saveSkillUsage).toHaveBeenCalledWith('skill.1', usage, empty);
    expect(outcome).toMatchObject({ ok: true, usage });
    expect('linkError' in outcome).toBe(false);
  });

  it('reports a conflict as a partial save', async () => {
    const service = fakeService({ ok: false, kind: 'conflict' });
    const outcome = await run(service, { ...empty, project: ['project.a'] });

    expect(outcome).toMatchObject({
      ok: true,
      linkError: {
        message: 'Skill saved; links not saved: the links changed elsewhere. Reload and try again.',
      },
    });
  });

  it('maps cap errors to the usage field and joins messages', async () => {
    const service = fakeService({
      ok: false,
      kind: 'invalid',
      formErrors: [],
      fieldErrors: { 'project.0': 'A is full', 'project.2': 'B is full' },
    });
    const outcome = await run(service, { ...empty, project: ['a', 'b', 'c'] });

    expect(outcome).toMatchObject({
      ok: true,
      linkError: {
        fieldErrors: { 'usage.project': 'A is full; B is full' },
        message: 'Skill saved; links not saved: A is full; B is full. Reload and try again.',
      },
    });
  });

  it('reports a malformed usage as a partial save', async () => {
    const service = fakeService({ ok: true, changed: 0 });
    const outcome = await run(service, { project: 'nope' });

    expect(service.saveSkillUsage).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({
      ok: true,
      id: 'skill.1',
      linkError: { message: expect.stringContaining('Skill saved; links not saved') },
    });
  });

  it('reports a thrown links write as a partial save', async () => {
    const service = fakeService({ ok: true, changed: 0 });

    service.saveSkillUsage.mockRejectedValue(new Error('network'));

    const outcome = await run(service, { ...empty, project: ['project.a'] });

    expect(outcome).toMatchObject({
      ok: true,
      id: 'skill.1',
      linkError: {
        message:
          'Skill saved; links not saved: the links could not be written. Reload and try again.',
      },
    });
  });

  it('falls back to a generic reason when invalid has no messages', async () => {
    const service = fakeService({ ok: false, kind: 'invalid', formErrors: [], fieldErrors: {} });
    const outcome = await run(service, { ...empty, project: ['project.a'] });

    expect(outcome).toMatchObject({
      linkError: { message: expect.stringContaining('invalid links') },
    });
  });

  it('reports read-only', async () => {
    const service = fakeService({ ok: false, kind: 'readonly' });
    const outcome = await run(service, { ...empty, project: ['a'] });

    expect(outcome).toMatchObject({
      linkError: { message: expect.stringContaining('this data is read-only') },
    });
  });

  it('returns save failures unchanged and does not touch links', async () => {
    const service = fakeService({ ok: true, changed: 0 });

    service.save.mockResolvedValue({ ok: false, kind: 'conflict' });

    await expect(run(service, { ...empty, project: ['a'] })).resolves.toEqual({
      ok: false,
      kind: 'conflict',
    });
    expect(service.saveSkillUsage).not.toHaveBeenCalled();
  });

  it('passes values without usage straight to save', async () => {
    const service = fakeService({ ok: true, changed: 0 });

    await saveSkillWithUsage(service as never, 'skill.1', { name: 'x' }, 'r', undefined);

    expect(service.save).toHaveBeenCalledWith('skill', 'skill.1', { name: 'x' }, 'r');
    expect(service.saveSkillUsage).not.toHaveBeenCalled();
  });
});

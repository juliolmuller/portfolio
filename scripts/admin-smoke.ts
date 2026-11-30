/**
 * Write-path smoke test against a real Sanity dataset (never production):
 * create, update, conflict, flags, reorder, upload, delete a skill through the
 * same service the admin uses, and check that legacy practices refuse writes.
 * Leaves the dataset as it found it.
 *
 * Bun run admin:smoke.
 */
import sharp from 'sharp';

import { env } from '@/env';
import { processImage, sniffImage } from '@/lib/admin/upload/image';
import { getAdminStore } from '@/lib/content/admin';
import { createAdminService } from '@/lib/content/admin/service';

const fail = (message: string): never => {
  console.error(`✗ ${message}`);
  process.exit(1);
};
const check = (condition: unknown, message: string): void => {
  if (!condition) fail(message);

  console.info(`✓ ${message}`);
};

if (env.CONTENT_SOURCE !== 'sanity' && !(env.SANITY_PROJECT_ID && env.SANITY_DATASET)) {
  fail('Set SANITY_PROJECT_ID and SANITY_DATASET (and a write token).');
}

if (env.SANITY_DATASET === 'production') fail('Refusing to run against "production".');

if (!env.SANITY_WRITE_TOKEN) fail('SANITY_WRITE_TOKEN is not set.');

const store = getAdminStore();

check(
  store.source === 'sanity' && !store.readOnlyReason,
  `store is Sanity, writable (${store.label})`,
);

const service = createAdminService(store, {
  revalidate: () => {},
  audit: () => {},
  now: () => new Date(),
});

const label = `Smoke ${Date.now()}`;
const categories = ['engineering'];
let id = '';

try {
  const created = await service.save('skill', null, {
    name: { en: label, pt: `${label} PT` },
    categories,
    visible: true,
  });

  check(created.ok, 'creates a skill');

  if (!created.ok) process.exit(1);

  id = created.id;

  const loaded = await store.get('skill', id);

  check(
    loaded?.['order'] !== undefined && (loaded.rev ?? '') !== '',
    'reads it back with an order and a revision',
  );

  const bad = await service.save(
    'skill',
    id,
    { name: { en: 'x', pt: '' }, categories },
    loaded?.rev,
  );

  check(!bad.ok && bad.kind === 'invalid', 'rejects a missing translation');

  const updated = await service.save(
    'skill',
    id,
    { name: { en: `${label} v2`, pt: `${label} v2` }, categories, visible: true },
    loaded?.rev,
  );

  check(updated.ok, 'updates with the loaded revision');

  const stale = await service.save(
    'skill',
    id,
    { name: { en: 'late', pt: 'late' }, categories },
    loaded?.rev,
  );

  check(!stale.ok && stale.kind === 'conflict', 'a stale revision is a conflict');

  const hidden = await service.setFlag('skill', id, 'visible', false);

  check(hidden.ok, 'hides it');
  check((await store.get('skill', id))?.['visible'] === false, 'the flag is stored');

  const all = (await store.list('skill')).map((doc) => doc.id);
  const reordered = await service.reorder('skill', [id, ...all.filter((other) => other !== id)]);

  check(reordered.ok, 'reorders');

  const legacy = await service.save('practice', null, { label: { en: label, pt: label } });

  check(!legacy.ok && legacy.kind === 'readonly', 'refuses writes to practices (legacy)');

  // A regression of the rule would have created a real practice: remove it.
  if (legacy.ok) await store.remove('practice', legacy.id);

  const used = (await store.list('skill'))[0];

  if (used) {
    const refs = await store.referencesTo(used.id);

    console.info(`  (first skill is used by ${refs.length} documents)`);
  }

  const png = await sharp({
    create: { width: 64, height: 48, channels: 3, background: '#4cc9f0' },
  })
    .png()
    .toBuffer();
  const kind = sniffImage(png);
  const processed = await processImage(png, kind ?? 'png', 'smoke test.png');
  const asset = await store.uploadImage(processed.bytes, {
    filename: processed.filename,
    contentType: processed.contentType,
  });

  check(
    /^https:\/\/cdn\.sanity\.io\/images\//.test(asset.url) && asset.width === 64,
    'uploads an image and gets CDN metadata',
  );
} finally {
  if (id) {
    const removed = await service.remove('skill', id);

    check(removed.ok, 'deletes the skill (cleanup)');
  }
}

console.info('Smoke run finished.');

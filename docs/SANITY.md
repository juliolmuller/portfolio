# Sanity

Sanity is the content store. The app talks to it only from the server, through `@/lib/content` (D25–D30). Setup order: [SETUP.md §4](./SETUP.md#4-sanity-one-time-shared-by-staging-and-production).

## Project and datasets

|               |                                                                          |
| ------------- | ------------------------------------------------------------------------ |
| Organization  | `ow3ahfjbr`                                                              |
| Project       | `njcnsmax`                                                               |
| `production`  | private; real content, written by the admin                              |
| `development` | private; fictional seed (`isFixture: true`), for local work and previews |

Both datasets are **private**: nothing is readable without a token, so hidden items (`visible: false`) and drafts never leak through the public API. No CORS origins are configured, because the browser never calls Sanity.

## Tokens

Create them in [sanity.io/manage](https://www.sanity.io/manage/project/njcnsmax) → API → Tokens. Paste each value straight into `.env.local` (locally) or the Vercel project settings, and never anywhere else.

| Variable             | Role   | Used by                                               |
| -------------------- | ------ | ----------------------------------------------------- |
| `SANITY_READ_TOKEN`  | Viewer | public reads (`sanity/http.ts`)                       |
| `SANITY_WRITE_TOKEN` | Editor | admin writes, `sanity:seed`, `skills:migrate --apply` |

Use one token pair per environment (local, preview, production) so a leaked token can be revoked alone. A Viewer token can read every dataset in the project. If previews must never read `production`, add a custom role scoped to `development`. Custom roles need an Enterprise plan; otherwise accept the risk.

```dotenv
CONTENT_SOURCE=sanity
SANITY_PROJECT_ID=njcnsmax
SANITY_DATASET=development
SANITY_API_VERSION=2026-10-01
SANITY_READ_TOKEN=…
SANITY_WRITE_TOKEN=…
```

## Reads

- `GET /v<apiVersion>/data/query/<dataset>` with `perspective=published`, no CDN (D8, D26). Next's fetch cache is the cache layer: every read carries `content:*` tags and `revalidate: 86400`.
- Queries live in `src/lib/content/sanity/queries.ts`. Projections rename storage fields to schema names; the shared pipeline validates with zod and skips invalid documents (logged with paths, never values).
- Images come back as `asset->{ url, metadata.dimensions, metadata.lqip }` plus `alt` and `hotspot`. `next/image` only allows `https://cdn.sanity.io/images/**`.

## Schema

`sanity/schema.ts` is the Studio-ready schema as plain data (D29). It is deployed to both datasets as the `default` workspace. After changing it:

1. `bun run test src/lib/content/sanity/schema.test.ts` (every field the converter writes must be declared);
2. `bun run sanity:schema` prints the declaration;
3. deploy it to `development` and `production` with Sanity's MCP `deploy_schema` (workspace `default`), or wire `schemaTypes` into a Studio and run `sanity schema deploy`.

### Skills (D93, epic #54)

The `skill` type is in the schema, previewed by English name and primary category. The public reader `getSkills` (tag `content:skills`) exists (#57) and feeds the Stack section (#74); the admin has a Skills area (#66). Fixtures hold 112 skills (96 with a logo, 16 for engineering; `fixtures/data/skills.ts`) and, since #89, no technology or practice documents. The skill ids still derive from the former technology and practice ids, so they match the ones `skills:migrate` writes, and a test fails if they change; re-seed `development` (`bun run sanity:seed --dataset development`; `--reset` is only needed when ids change, or to drop the technology and practice documents of an older seed) or run `skills:migrate` there (see "Skills migration" below), since both write the same ids. Until then `content:smoke` against `development` reports a `getSkills` difference. Projects, experience entries and education entries store `skills` (strong references to `skill`, #60, #61; a few technology and practice references on education, #62); the public repository returns them as `skillIds` (visible skills only, #63); the resume experience chips (#76) and the project page, which also ranks related projects by them (#79), render them, and the admin checks on every save that each one exists (`Unknown skill` on `skillIds.<n>`; #64). Projects and experience store only `skills`: since #87 the `technologies` field is no longer written, and every admin save of an owner removes it; unsaved owners keep it until #88. The Studio no longer declares the field, so documents that still hold it show an "unknown field" notice until #88; this is harmless, but do not use Studio's "remove field" on production unless the owner's skills already mirror it. Fixtures no longer carry technology links, so re-seeding `development` writes owners without the field. `AdminService.remove` refuses to delete a skill that a project, an experience entry or an education entry still links (the Sanity store's `references()` reports them all; the fixtures store scans the three types, #64). Redeploy the schema to each dataset so the Studio shows the new field (the admin writes it either way), and re-seed `development` so fixture projects, experience and education get `skills`. Until then `content:smoke` may report a difference in admin reads of projects, experience and education, and in `skillIds` from `getProjects`, `getProject`, `getExperience` and `getEducation`. Owner steps:

1. Redeploy the `default` workspace schema to `development` now.
2. Redeploy it to `production` at release gate R1.
3. Add `"skill"` to the webhook `_type` filter (see "Revalidation webhook"). With `skill` in the filter, a skill change revalidates `content:skills`. `bun run content:smoke` now also reads skills; running it against `development` after the schema redeploy is optional but useful.
4. R3 (after #87 is deployed): run `skills:migrate --check` and confirm nothing is left to link, since an owner whose `skills` do not mirror its `technologies` loses those links on its next admin save. Then redeploy the schema to `development` and `production`, and run `skills:migrate --unset-legacy-refs` on each (see "Unset legacy references (R3)" below).
5. After #92, first run `skills:migrate --check` on each dataset and fix any invalid technology or practice it lists, while Studio can still edit them. Then redeploy the schema to both datasets: Studio stops listing Technology and Practice. Documents of those types stay stored, without a schema, until you delete them (see "Delete legacy documents (R4)" below). `skills:migrate` does not need the types in the schema.

#### Skills migration (D93)

`bun run skills:migrate` copies technologies and practices into skills and adds the matching references to projects and experience entries (#65). It needs `SANITY_PROJECT_ID` and, because the datasets are private, `SANITY_READ_TOKEN` (or `SANITY_WRITE_TOKEN`); `--apply` needs `SANITY_WRITE_TOKEN`. Prerequisites: the schema is redeployed with the `skill` type and the `skills` fields, `"skill"` is in the webhook `_type` filter, and no Studio draft of a project or experience entry is open (publish or discard it first: the script patches published documents, and publishing an older draft later would drop the new links).

```sh
bun run skills:migrate --dataset development            # dry run, writes nothing
bun run skills:migrate --dataset development --apply    # writes
bun run skills:migrate --dataset development --check    # exit 0 when nothing is left
bun run skills:migrate --dataset production --apply --force
```

- Re-running is safe. A second `--apply` reports "Nothing left to do". Run it again before release gate R2.
- It reads the legacy owner links raw (`technologies` on projects and experience) and the technology and practice documents with its own queries and schemas (`src/lib/content/migrations/legacy.ts`), because the content contract no longer has them (#87, #92).
- It only creates missing skills (`createIfNotExists`) and appends missing references. It never modifies or deletes technologies, practices or existing skills, never removes or reorders a stored link, and reads published documents only (drafts are ignored).
- An owner that would pass its limit (32 skills on a project, 48 on experience), or whose technology has no skill, is reported and left unlinked.
- Edits to Technologies and Practices after the copy are not carried over (they are frozen between R1 and R2). Drift (a copy that differs from its source) and name collisions are printed but do not fail `--check`, because skills are meant to be edited after the copy. `--check` fails only on missing copies or links, overflow, unresolved links, invalid sources or skipped documents (a document with invalid fields is listed by id and field path and is never copied or linked until it is fixed). The admin has no form for technologies and practices, and since #92 neither has the current Studio: to fix one, run the Studio (see "Running a Studio" below) from a checkout of `8895b26`, the last commit on `next` before #92, against that dataset, correct the listed fields, publish, and run `--check` again.
- A "changed since it was read" error means an owner was edited meanwhile: run the command again.
- The script does not revalidate. Press "Revalidate all public pages" in the admin dashboard afterwards.

**Unset legacy references (R3).** Once the release with #87 is deployed and `skills:migrate --check` passes, remove the unused `technologies` field from every project and experience entry (#88):

```sh
bun run skills:migrate --unset-legacy-refs --dataset development            # dry run, writes nothing
bun run skills:migrate --unset-legacy-refs --dataset development --apply    # writes
bun run skills:migrate --unset-legacy-refs --dataset development --check    # exit 0 when no owner has the field
bun run skills:migrate --unset-legacy-refs --dataset production --apply --force
```

- It touches nothing but that field, on published documents. Publish or discard open Studio drafts first: a draft keeps its own copy of the field and would bring it back when published.
- An owner that links a technology without linking its skill is refused and left untouched. The dry run only reports it; `--apply` and `--check` also exit 1. The script cannot tell a link that was never copied from one removed on purpose, so decide owner by owner, using the skill names and ids it prints. If two skills share a name, open each one in the admin: the address ends with the id without its `skill.` prefix.
  - Some of the skills belong there: open the owner in the admin, tick them and save. The save also drops the field.
  - None of them does: add the `--accept-skills <id>@<revision>` that the dry run prints under that owner (repeat the flag for more owners). It accepts only the version you reviewed: if the owner was edited since, was already unset or is mistyped, the run stops before anything is written.
  - Do not run `skills:migrate --apply` to fix a refusal: it links every missing skill on every owner, including the ones removed on purpose. The exception is a skill printed as "no such skill", which was never copied. Then, in this order, and with nobody editing Skills, Projects or Experience in the admin or Studio until the last step is done:
    1. Save the dry run to a file (create `.cache` if needed and add `| tee .cache/refused-<dataset>.txt`) and mark in it every link that was removed on purpose. After the copy nothing in the dataset tells those links apart, so the file is the only record.
    2. Run `skills:migrate --apply` and compare the links it reports with the file. A link that it added and the file does not list was removed after step 1: mark it too.
    3. In the admin, untick every marked link, and tick it off in the file.
    4. Only when the whole file is ticked off, go on with `--unset-legacy-refs`. If you were interrupted, finish the file first: neither `--check` reports what is left in it.
- Each patch checks the revision it read. If an owner was edited meanwhile, its batch (up to 100 documents) is not written, but earlier batches are. Start again from a dry run without `--accept-skills` and pass only the ones it prints then; the same goes for a separate `--check`.
- No public read uses the field, so there is nothing to revalidate.

**Delete legacy documents (R4).** Once the release with #91 is deployed and no owner has the field any more, delete the technology and practice documents (#93). This is the only step that deletes data:

```sh
bun run skills:migrate --delete-legacy --dataset development            # dry run, lists ids and names
bun run skills:migrate --delete-legacy --dataset development --apply    # backup, confirmation, delete
bun run skills:migrate --delete-legacy --dataset development --check    # exit 0 when none is left
bun run skills:migrate --delete-legacy --dataset production --apply --force
```

- `--apply` first writes every document in full to `.cache/legacy-<project>.<dataset>.<timestamp>.json` (git-ignored, on your machine only and readable only by your user: it can hold drafts), then asks you to type the dataset name. The file is the only way back: before you confirm, copy it to a private place outside this machine (another disk or your cloud storage), download or reopen that copy and check that `shasum -a 256 <copy>` prints the checksum the command showed. Without an interactive terminal, or with any other answer, nothing is deleted. The same goes if a document changed while the question was open: start again.
- Unschedule every scheduled release that holds a technology or practice first, and wait until it is active again: Sanity locks the documents of a scheduled release, so their batch would fail, and running the command again would not help. Write down each release and its publication time before you unschedule it. Afterwards, whether the delete finished or you stopped halfway, review what is left in each one and schedule it again: nothing else will.
- Each batch (up to 100 documents) also checks, as it is written, that its documents are still the backed-up revisions and that their skill copies still exist. If not, that batch is not deleted, but earlier ones may already be.
- Do not delete skills until the command ends with a "✓" line and its "Backups checked" list has every backup you copied outside the machine. That is the check that the skill copy of every deleted document still exists; it fails with the ids of the ones that do not. It only reads the backups in `.cache/`, and cannot know that one is missing: if the list is incomplete, or you had to change machines, put the missing files back in `.cache/` under their original names and run `--check`. Do the same after an interrupted run, even when nothing is left to delete. From then on the skills are the only record, and deleting one is a normal edit; a later `--check` still reports it while the backups are in `.cache/`.
- If a run stops halfway, run it again until `--check` passes, and keep every backup file: each one holds only the documents that were left at that moment. A `.json.tmp` file is not a backup: it is from a run that stopped before the confirmation, so nothing was deleted in it and you can remove it. If a `.json` file is reported as damaged, replace it with your copy.
- It covers drafts and release versions too, and refuses the whole run while any document, draft included, still references a technology or practice (run `--unset-legacy-refs` first, and publish or discard open drafts), or while one has no published skill copy (run `skills:migrate --apply` first; if you had deleted that skill on purpose, delete it again afterwards). One that was never published (only a draft or a release version) is listed apart, because the copy reads published documents only: publish it and run `skills:migrate --apply`, or keep its content elsewhere and discard it. The current Studio no longer has these types; the `--check` note above says which checkout does.
- There is no restore command. If you ever need a document back, copy it from the backup to a new file and create it with `sanity documents create <file> --dataset <dataset>`. Leave the backup as it is.
- To bring back a lost skill copy, restore its technology or practice and copy it again:
  1. Copy the source from the backup to a new file, the published document if there is one. The copy reads published documents only, so if there is just a draft or a release version, remove the `drafts.` or `versions.<release>.` prefix from its `_id`.
  2. Create it with the command above and run `skills:migrate` as a dry run. It must be listed as a skill to create. If the dry run lists any link to add, stop: some owner has the old field again, and `--apply` would also add back links you removed on purpose. Go through the steps for refused owners under `--unset-legacy-refs` above first.
  3. If it is listed as skipped or invalid instead, which can happen with an unfinished draft, correct the fields named there in the new file, create it again with `--replace`, and repeat the dry run.
  4. Run `skills:migrate --apply`, then repeat the delete.

### Migration 2026-11 (D67)

Redeploy the schema, then for each dataset (`development`, then `production`):

- Profile: `unset: ["heroHeadline", "rotatingWords"]`. Set `heroLead` to a value of at most 120 characters in both languages (for example EN “I design and build web software, end to end.”, PT “Projeto e construo software web de ponta a ponta.”) when the current one is longer. Optionally set `titleFont` (one of the ids in `src/lib/content/taxonomy.ts`).
- Every `featuredLink` whose `placements` contains `"hero"`: set `placements` to the same array with `"hero"` replaced by `"header"` (the header shows at most three).
- Query `*[_type == "featuredLink" && "hero" in placements]` again: it must return nothing. Until then the reader skips those links and a profile with a longer lead.

### Running a Studio (optional)

The admin area is the intended editor. If you also want Sanity Studio, run it as a separate app; the repository ships what it needs in `sanity/studio.ts` (D65):

- `studioSchemaTypes`: `schemaTypes` plus list previews (English title, subtitle, image, and `· hidden` for `visible: false`), a "Display order" ordering for collections, and field validation that calls the app's zod schemas, so length limits, slug/URL/colour/date patterns, Markdown without raw HTML and "both English and Portuguese" rules match the admin exactly. Images need an uploaded asset and alt text in both languages.
- `singletonTypes`: `profile`, `contact` and `resume`, whose `_id` equals their type.

Cross-field and cross-document rules (unique slugs, existing skills, an icon slug for Simple Icons/Devicon) are not repeated in Studio. A document that breaks them is skipped and logged by the read pipeline, so check the public page after publishing from Studio.

Scaffold the Studio next to (not inside) the app, for example `studio/` with its own `package.json` (`bun create sanity@latest`, then `bun add zod`), and keep the `sanity` package out of the app's dependencies:

```ts
// studio/sanity.config.ts
import { defineConfig } from 'sanity';
import { structureTool } from 'sanity/structure';

import { singletonTypes, studioSchemaTypes } from '../sanity/studio';

const singletons = new Set<string>(singletonTypes);

export default defineConfig({
  projectId: 'njcnsmax',
  dataset: 'development',
  plugins: [
    structureTool({
      structure: (S) =>
        S.list()
          .title('Content')
          .items([
            ...singletonTypes.map((type) =>
              S.listItem()
                .title(type)
                .id(type)
                .child(S.document().schemaType(type).documentId(type)),
            ),
            S.divider(),
            ...S.documentTypeListItems().filter((item) => !singletons.has(item.getId() ?? '')),
          ]),
    }),
  ],
  schema: {
    types: studioSchemaTypes,
    templates: (templates) => templates.filter((template) => !singletons.has(template.schemaType)),
  },
  document: {
    actions: (actions, { schemaType }) =>
      singletons.has(schemaType)
        ? actions.filter(({ action }) => action !== 'duplicate' && action !== 'delete')
        : actions,
  },
});
```

Notes for Studio editing:

- Studio creates drafts; the site reads `perspective=published`, so nothing shows until you publish. Publishing triggers the revalidation webhook below.
- New documents get Studio's random ids instead of `<type>.<uuid>`. The site reads them fine (ids only need to match `documentIdSchema`), but the admin's URLs assume `<type>.<uuid>` (D55), so it cannot open a Studio-created document. Create documents in the admin and edit them in either place.
- The Studio's own origin must be added under API → CORS origins with credentials, and editors sign in with their Sanity account; no app token is involved.

## Seeding

```sh
bun run sanity:seed --dry-run                 # convert only, no writes
bun run sanity:seed                           # SANITY_DATASET (development)
bun run sanity:seed --dataset development --reset
bun run sanity:seed --dataset production --force   # never for real content
```

- Writes the Appendix A fixtures (136 documents) in one `createOrReplace` transaction with stable ids, so re-running is idempotent.
- Uploads the 14 images and 2 PDFs from `public/fixtures`. Sanity deduplicates assets by content hash, and only `lqip` metadata is extracted.
- `--reset` deletes documents with `isFixture == true` only, after you type the dataset name in an interactive terminal.
- Refuses `production` without `--force`.

### Live smoke test

After seeding `development`, run `bun run content:smoke`. It reads every repository method in both locales from Sanity and from fixtures, and fails on any difference other than asset URLs, LQIPs and revision metadata, or on any content warning. The repository equality test proves the same offline against `groq-js` (D27); the live run covers the hosted GROQ engine, the auth header and the asset pipeline.

Last run, 2026-11-02, on `development`: `--reset` deleted 145 fixture documents (renamed technologies had left stale copies, e.g. `HTML5` next to `HTML`), then 136 documents and 16 assets were seeded; `content:smoke` passed, with all 24 reads matching. A plain re-seed never deletes, so use `--reset` after fixture ids change.

## Writes and revalidation

### Admin writes

The admin (`/admin`) is the editor: it writes through `src/lib/content/admin/` with `SANITY_WRITE_TOKEN` (an Editor token), documents are written already published, and every change calls `updateTag` for the affected `content:*` tags (D53).

### Revalidation webhook

Edits made outside the admin (Studio, the Sanity Manage UI) reach the site through `POST /api/revalidate`, which maps the document type to `content:*` tags (`tagsForDocument`) and calls `revalidateTag(tag, { expire: 0 })` (D9). After deploying:

1. In [sanity.io/manage](https://www.sanity.io/manage/project/njcnsmax) → API → Webhooks, add a webhook to `https://<your-domain>/api/revalidate`, method POST, dataset `production` (and one for `development` if previews matter; see [SETUP.md §6.7](./SETUP.md#67-staging-webhook-optional)).
2. Filter: `_type in ["profile","contact","resume","featuredLink","recommendedProfile","project","experience","education","skill"]`. Projection: `{_type, "slug": slug.current}`. Trigger on create, update and delete; drafts off. If the filter still lists `technology` and `practice`, remove them: the types are gone (#92) and the route ignores them.
3. Set a secret and put the same value in `SANITY_WEBHOOK_SECRET`. Anything unsigned, stale (over 10 minutes) or malformed gets a bare 404.

### Smoke run against a real dataset

`bun run admin:smoke` drives the real Sanity store and the admin service on the dataset in `.env.local`. It refuses `production`, needs `SANITY_WRITE_TOKEN`, and cleans up after itself:

- creates a skill and reads it back with an order and a revision;
- rejects a missing translation;
- updates with the loaded revision, then proves a stale revision is a conflict;
- hides it (a flag patch), reorders, and checks reference lookups;
- processes and uploads an image and checks the CDN metadata;
- deletes the skill.

Last run: the practice version passed on `development`; the skill version has not been run there yet (owner step). Leftovers: the uploaded test image stays as an unreferenced asset (remove it in Manage → Media if you care), and the reorder renumbered the skills' `order` values (the relative order is unchanged; `sanity:seed --reset` restores the seed).

To try the UI itself, run the app with `CONTENT_SOURCE=sanity`, `SANITY_DATASET=development`, an admin password and `SESSION_SECRET`, sign in through the terminal, edit something, and confirm the change on the public page. Do not point it at `production` until you are ready to enter real content.

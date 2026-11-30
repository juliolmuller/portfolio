# Usage guide: signing in and editing the site

Everything on the public site except the UI labels (`messages/*.json`) and the owner's name, job title and city (`src/config/site.ts`) is edited in the **admin** at `/admin`. This guide is enough to update any page and add a portfolio item without reading the code. Setting up the password and secrets is in [SETUP.md](./SETUP.md#23-admin-optional).

## 1. Sign in

The admin has no login page and no link anywhere. It is reached through the terminal:

1. Open the site and press `Ctrl + /` (`Cmd + /` on a Mac), or click the **Terminal** button in the header (`>_`).
2. Type `su julio` and press Enter. A password prompt appears (nothing is echoed; pasting works; `Ctrl + C` cancels).
3. Enter the admin password. On success the terminal prints `Authenticated.` and the prompt turns red (`julio@…#`).
4. Type `admin` and press Enter. The dashboard opens.

Other secret commands: `logout` ends the session. They are invisible in `help` and completion.

**Session.** 30 minutes idle, 8 hours at most, renewed at most once a minute while you browse the admin, and every 10 minutes while an editor has unsaved changes. If saving or uploading finds the session gone, the message says so and your edits stay on the page: sign in again in another tab and retry. Two minutes before expiry a dialog offers **Stay signed in**. The header also has a **Sign out** button and a **View site** link.

**Where to sign in.** On whichever deployment you want to edit: local (`localhost:3000`), staging (`next-juliolmuller.vercel.app`, behind a Vercel login) or production (`juliolmuller.com`). Each has its own password and its own data ([SETUP.md](./SETUP.md#environments-at-a-glance)). Staging edits go to the `development` dataset; **production edits are live immediately**.

### If sign-in does not work

| Symptom                                          | Cause and fix                                                                                                                                        |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Authentication failure` with the right password | The admin is disabled: `SESSION_SECRET` (32+ characters) or the password / hash is missing or too weak. The server log names the variable once.      |
| Same failure after several wrong tries           | Lockout: 5 failures per 15 minutes lock the client for 15 minutes (doubling for repeat offenders); 30 failures per hour pause everyone. Wait it out. |
| `admin` prints "command not found"               | You are not signed in (or the session expired). Run `su julio` again.                                                                                |
| `/admin` shows the site's 404                    | Expected without a session: anonymous requests get the same 404 as any unknown URL.                                                                  |
| Dashboard says **Demo data, read-only**          | A production build running on fixtures. Connect Sanity (`CONTENT_SOURCE=sanity` and tokens) to edit real content.                                    |
| Saves fail with a read-only message              | `SANITY_WRITE_TOKEN` is missing (the admin fell back to the read token).                                                                             |
| Everyone got signed out                          | `SESSION_SECRET` was rotated, or the session hit the 8-hour cap.                                                                                     |

Every login answer takes at least 800 ms whether it succeeds or not; that is deliberate.

## 2. The admin at a glance

The **dashboard** shows counts of visible and hidden items per area, a **Needs attention** list, recent changes and two buttons (**Revalidate all public pages**, **Open public site**). **Needs attention** flags: missing Portuguese, images without alt text, project titles or summaries outside their length ranges, thin write-ups (under 150 words in a language) and more than six featured projects.

Areas (sidebar on desktop, tab bar on phones): **Profile, Links, Recommended, Projects, Experience, Education, Skills, Technologies (legacy, read-only), Practices (legacy, read-only), Contact, Resume.**

Technologies and Practices moved to **Skills** (D93, D102). Their lists and editors only show the frozen originals: nothing can be saved, toggled, reordered or deleted there, and there is no "New …" button. Edit those items in Skills.

How every area behaves:

- Lists have search, filters, a **Visible** toggle (and **Featured** for projects) and reordering by arrows or dragging the handle. Order is used on the public pages.
- Editors show localized fields side by side (EN | PT) from 1024 px and as tabs below. The **Copy** menu next to each field's badge copies English to Portuguese (or the reverse) as a starting point — rewrite it in natural Brazilian Portuguese. A badge warns when a translation is missing or identical to the English.
- **Save and publish** publishes at once and refreshes the affected public pages ("Published · public pages refreshed"). There are no drafts.
- Problems appear in a summary at the top that links to each field. Unsaved changes trigger a warning (it cannot intercept the browser's Back button).
- If someone saved a newer version, a dialog offers **Reload** or **Overwrite**.
- **Hide** (switch off Visible) is reversible and answers 404 on the public site; **Delete…** asks you to type the item's name and cannot be undone. A technology or skill used by a project, job or education entry cannot be deleted.
- Images: JPEG, PNG, WebP or AVIF, **up to 4 MB** (Vercel's request limit), re-encoded and stripped of metadata. PDFs: up to 4 MB, checked for scripts. Custom icons are pasted as SVG and reduced to plain filled shapes.

## 3. Add a portfolio item

### Step 1: make sure its skills exist

A project can only reference existing skills. In **Skills**, check that every tool and practice it used is there. If one is missing: **New skill** → name in both languages, categories (the first ticked is the main one), icon optional (search Simple Icons or Devicon, paste a single-colour SVG, use a monogram, or choose No icon), **Show in the skills cloud** (needs an icon), priority, website (optional), then **Save and publish**. You can also do it while editing: the form links to Skills in a new tab, then click **Refresh the list**. The technologies a project stored before the switch are kept untouched and are no longer shown here; the project page already reads skills, while the Work cards and the projects list still read those technologies until they move too.

### Step 2: create the project

**Projects → New project.**

| Field                     | What to write                                                                                                         | Limits                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Title                     | The product's name, not a sentence                                                                                    | 80; aim for ≤ 60 (search results)                      |
| Tagline                   | One line on what it is                                                                                                | 90                                                     |
| Summary                   | Two sentences: the problem and the result. Also the meta description                                                  | 160; aim for 70–160                                    |
| Slug                      | Lowercase words with hyphens (`pay-bridge`); becomes the URL                                                          | Changing it later keeps the old URL working (308)      |
| Year                      | The year it shipped or started                                                                                        | 1990–2100                                              |
| Kind                      | web, mobile, desktop, automation, integration or open-source                                                          | Drives the filter on `/projects`                       |
| Status                    | live, in-progress, archived or private                                                                                | Shown as a badge                                       |
| My role                   | e.g. "Tech lead and backend"                                                                                          | 80                                                     |
| Featured                  | Shows on Home (the first six) and first on `/projects`                                                                | More than six raises a dashboard warning               |
| Visible on the site       | Off keeps it out of every page, the sitemap, the terminal and search engines                                          | Use it for drafts                                      |
| Context                   | The situation before you arrived                                                                                      | 1200                                                   |
| Approach                  | What you did and why                                                                                                  | 1200                                                   |
| Highlights                | 3 to 5 short, concrete outcomes ("Cut checkout errors by 40%")                                                        | 160 each                                               |
| Outcome (optional)        | Where it ended up                                                                                                     | 400                                                    |
| Full write-up (optional)  | Markdown: headings, lists, links, code, gallery pictures (`![alt](gallery:1)`). Raw HTML and scripts are removed      | Under 150 words per language is flagged as a thin page |
| Live URL / Repository URL | `https://` links only                                                                                                 | Live adds the "Visit app" button                       |
| Skills                    | Pick from the list (step 1)                                                                                           | Up to 32                                               |
| Cover image               | JPEG, PNG, WebP or AVIF ≤ 4 MB. Alt text in both languages is required. Set the focal point so crops keep the subject | Without a cover a generated one is used                |
| Gallery                   | Up to 12 images, each with alt text and an optional caption                                                           | Opens in the lightbox                                  |

Project cards (Home, `/projects` and related projects) show the project's skills (`skillIds`, up to four plus a count), and the Skills section on the project page lists them all (with their icon when they have one, by name otherwise). Related projects are ranked by how many skills they share. The form no longer shows a project's old technologies: they stay stored but unseen, so a project created before the switch shows no skills until you pick them in the form or `bun run skills:migrate` links the matching ones (see [SANITY.md](./SANITY.md#skills-migration-d93)).

Click **Save and publish**. The project is live at `/en/projects/<slug>` and `/pt/projects/<slug>`.

### Step 3: check it

1. Open both URLs. With Sanity the pages update at once; with demo data they can take a few seconds.
2. Check **Needs attention** on the dashboard.
3. In the terminal: `ls projects`, `open <slug>`.

### Order, hide, remove

Reorder in the list (arrows or drag); hide with **Visible**; delete from the item with **Delete…**.

## 4. Update page content by area

| Page section / area             | Edit in                       | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Hero (name, lead, photo)        | **Profile**                   | The H1 is the display name. Lead ≤ 120 characters. Photo: square, plus an optional 3:4 for large screens. **Title font**: one of ten script fonts or Geist; the dropdown previews each font. Below large screens the photo sits centered above the centered text.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| About, metrics                  | **Profile**                   | Bio; up to 4 metrics shown as count-up tiles. Facts (location, languages, focus) show only in the terminal.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Header / footer / contact icons | **Links**                     | Choose where each link shows (header, footer, contact; the header shows three at most). "Own profile" adds `rel="me"` and feeds structured data. Icons: Simple Icons (brands), Devicon (brands and developer tools; **LinkedIn is here**), Lucide (generic glyphs) or the generic link. The preview says "No icon with this name" when a name does not exist.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Stack (skills cloud + list)     | **Skills**                    | "Show in the skills cloud" puts a skill on the sphere (it needs an icon). The List view shows every visible skill under each of its categories; skills without an icon are listed by name. Edits to Technologies and Practices no longer reach this section.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Selected work, `/projects`      | **Projects**                  | See §3. Featured projects (max six) appear on Home.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Resume timeline                 | **Experience**, **Education** | Dated entries; current role has no end date. **Collapsed by default on the site** sets how each job starts: unchecked starts expanded, checked starts collapsed (visitors can always open or close it). No employer logos. Location is optional. Long summaries show four lines with a "Show more" toggle beneath; the full text is always on the page (the counter caps at 5000). In a role summary, a blank line starts a new paragraph and a single Enter is a line break (plain text, no Markdown). The chips under each job are the skills linked to the entry (`skillIds`), in the stored order; hidden skills are not shown. Education entries show their linked skills (`skillIds`) as chips the same way, in stored order, with hidden skills omitted; an entry without skills shows none. Skills come from **Skills**: add a missing one there (the form links to it), then **Refresh the list**. The Experience form picks up to 48 skills and the Education form up to 24; the technologies a job stored before the switch are kept untouched and no longer shown. |
| Resume PDF buttons              | **Resume**                    | One PDF per language, ≤ 4 MB, checked for scripts. Without a file the buttons hide and the terminal says it is not available yet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Contact section                 | **Contact**                   | Email (shown obfuscated), phone (only when "show phone" is on, and never in metadata or the terminal), booking URL, call-to-action text.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Worth following                 | **Recommended**               | People worth following; a note up to 140 characters. Hide every entry to hide the section.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Not editable in the admin (change the code and redeploy):

- UI labels, navigation, accessibility statement: `messages/en.json` and `messages/pt.json` (add every key to both).
- Owner name, job title, city: `src/config/site.ts`.
- To offer another title font: add its id/label in `src/lib/content/taxonomy.ts`, a loader call in `src/styles/title-fonts.ts`, and redeploy the Sanity schema.
- Section order and the schema itself.

### Skills

**Skills → New skill.** Name in both languages (60 characters). Categories: tick one or more; the first one ticked is the main category and the list shows them in stored order (untick and re-tick to change the main one). Website (optional, https only). Visible. Technologies and Practices are frozen (read-only, D102); the public pages and the terminal read skills, and only the `/tech-icons` logo route still falls back to technologies. Projects, experience and education entries pick skills in their forms. In the terminal, `skills` and `~/stack/` list skills by category (a skill under each of its categories); the former practices sit under Software engineering (`~/stack/engineering.txt`, no more `practices.txt`). In fixtures mode the Skills list starts with a copy of every technology and practice.

**Used in.** The last section ticks the projects, jobs (Experience) and education entries that use the skill. It edits the same links as the Skills picker in those forms, so both sides always agree, and a new skill can be linked in the same save. Links are written only when you change the ticks. If you see "Skill saved; links not saved: … Reload and try again.", the skill itself was published but the links were not (for example they changed elsewhere, or an item is full): reload and tick them again. A new skill is not created twice if you save again.

**Icon.** Choose Simple Icons, Devicon, Custom SVG or Monogram, with the same search and live preview as technologies, or **No icon**. A monogram left empty is generated from the English name. **Skills cloud.** "Show in the skills cloud" is only available once an icon is set (a name for Simple Icons and Devicon, an applied SVG for Custom SVG, or a monogram); choosing No icon turns it off, and the server never stores it without an icon. Prominence and Brand color only matter in the cloud. The Skills list has an "In cloud" column (Yes/No) you can filter on.

## 5. Replacing the demo data (owner checklist)

The site launches with fictional demo data (flagged `isFixture`). Replace all of it:

- [ ] Profile: headline lead, bio, facts, metrics, portrait.
- [ ] Projects: real projects with covers, bilingual alt text and technologies. Delete or hide the demo ones (`orbit-dashboard`, `pocket-ledger`, `tidy-desk`, `invoice-bot`, `pay-bridge`, `lint-kit`, `scratch-pad`).
- [ ] Experience and education: real employers, roles, dates, outcomes.
- [ ] Links: real GitHub and LinkedIn URLs (flag them "own profile"); remove demo links.
- [ ] Recommended: real people, or hide the section.
- [ ] Contact: real email, booking URL, call to action; phone only if wanted.
- [ ] Resume: PDFs in English and Portuguese.
- [ ] Skills: confirm the mobile and desktop frameworks (none are seeded on purpose).
- [ ] After launch: Search Console / Bing verification ([SEO.md](./SEO.md)) and the Sanity webhook ([SANITY.md](./SANITY.md)).

## 6. Editing outside the admin

Content can also be edited in Sanity's Manage UI or an optional separate Studio ([SANITY.md](./SANITY.md#running-a-studio-optional)); those edits reach the site through the revalidation webhook. Documents created in Studio get random ids that the admin's URLs cannot open — create in the admin, edit in either.

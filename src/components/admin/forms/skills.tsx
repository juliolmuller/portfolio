'use client';

import { skillCategories } from '@/lib/content/taxonomy';

import { type FormOptions } from '../area-config';
import { categoryOptions } from '../category-labels';
import {
  CheckboxGroup,
  LocalizedField,
  Section,
  SelectField,
  TextField,
  ToggleField,
} from '../editor/fields';
import { type FormApi, useForm } from '../editor/form';
import { TechIconFields } from '../editor/icon-fields';

const PROMINENCE_OPTIONS = [
  { value: 1, label: '1 · Core (largest)' },
  { value: 2, label: '2 · Regular' },
  { value: 3, label: '3 · Occasional (smallest)' },
];

/**
 * An icon counts once its source has what the schema asks for (a name for
 * Simple Icons and Devicon, an applied SVG for Custom SVG); a monogram is
 * always generated.
 */
function hasIcon(form: FormApi): boolean {
  switch (form.get('iconSource')) {
    case 'custom-svg':
      return Boolean(form.get('customSvg'));
    case 'devicon':
    case 'simple-icons':
      return Boolean(form.get('iconSlug'));
    case 'monogram':
      return true;
    default:
      return false;
  }
}

export function SkillForm({ ownerOptions }: FormOptions): React.JSX.Element {
  const form = useForm();
  const iconSet = hasIcon(form);

  return (
    <>
      <Section title="Skill">
        <LocalizedField path="name" label="Name" max={60} />
        <CheckboxGroup
          path="categories"
          label="Categories"
          hint="Tick the main category first; the list shows them in stored order."
          options={categoryOptions(skillCategories)}
        />
        <TextField path="url" label="Website (optional)" type="url" />
        <ToggleField path="visible" label="Visible on the site" />
      </Section>
      <Section title="Icon">
        <TechIconFields allowNone namePath="name.en" />
      </Section>
      <Section title="Skills cloud">
        <ToggleField
          path="showInCloud"
          label="Show in the skills cloud"
          disabled={!iconSet}
          hint={
            iconSet
              ? 'Shown in the 3D cloud on the home page.'
              : 'Add an icon to show this skill in the cloud.'
          }
        />
        <SelectField
          path="priority"
          label="Prominence"
          hint="How large it appears in the cloud. Only matters in the cloud."
          options={PROMINENCE_OPTIONS}
        />
        <TextField
          path="brandColor"
          label="Brand color (optional)"
          mono
          placeholder="#8b7cff"
          maxLength={7}
        />
      </Section>
      <Section title="Used in">
        <CheckboxGroup
          path="usage.project"
          label="Projects"
          hint="The same links are edited in each project, job and education entry form; saving here updates those items."
          options={ownerOptions.project}
        />
        <CheckboxGroup
          path="usage.experience"
          label="Experience"
          options={ownerOptions.experience}
        />
        <CheckboxGroup path="usage.education" label="Education" options={ownerOptions.education} />
      </Section>
    </>
  );
}

import Link from 'next/link';

/**
 * Explains that a legacy area is frozen and points to Skills (D102).
 */
export function LegacyNotice({ label }: { label: string }): React.JSX.Element {
  return (
    <>
      {label} moved to Skills. This area is read-only and stays only until it is removed; edit those
      items in{' '}
      <Link href="/admin/skills" className="underline">
        Skills
      </Link>
      .
    </>
  );
}

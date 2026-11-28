import Link from 'next/link';

/**
 * Explains that a legacy area is frozen and points to Skills (D101).
 */
export function LegacyNotice({ label }: { label: string }): React.JSX.Element {
  return (
    <>
      {label} moved to Skills. This area is read-only and stays only until the move is complete;
      edit them in{' '}
      <Link href="/admin/skills" className="inline-flex min-h-11 items-center px-1 underline">
        Skills
      </Link>
      .
    </>
  );
}

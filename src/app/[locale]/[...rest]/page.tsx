import { type Metadata } from 'next';

import { notFoundMetadata, NotFoundPage } from '@/components/layout/localized-not-found';

export const revalidate = 86400;
export const dynamicParams = true;

/**
 * No path is known at build time; declaring it makes the route ISR, which
 * `NotFoundPage` needs.
 */
export function generateStaticParams(): Array<{ rest: string[] }> {
  return [];
}

export function generateMetadata(): Promise<Metadata> {
  return notFoundMetadata();
}

/**
 * Unknown localized paths get the localized 404 with a real 404 status.
 */
export default function CatchAllPage(): React.JSX.Element {
  return <NotFoundPage />;
}

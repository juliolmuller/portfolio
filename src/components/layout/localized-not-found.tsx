import { type Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';

import { NotFoundView } from '@/components/layout/not-found-view';

/**
 * Body of the localized 404, without the status.
 */
export async function LocalizedNotFound(): Promise<React.JSX.Element> {
  const [t, locale] = await Promise.all([getTranslations('errors'), getLocale()]);

  return (
    <NotFoundView
      title={t('notFoundTitle')}
      text={t('notFoundText')}
      prompt={t('notFoundPrompt', { path: '???' })}
      homeHref={`/${locale}`}
      homeLabel={t('backHome')}
    />
  );
}

function NotFoundStatus(): never {
  notFound();
}

/**
 * Return this from a prerendered (ISR) page instead of calling `notFound()`. A
 * call outside a Suspense boundary makes Next drop the whole document and send
 * an empty shell that only fills in with JavaScript. Inside a boundary, the
 * prerender keeps the content around it and still answers 404 (D105).
 */
export function NotFoundPage(): React.JSX.Element {
  return (
    <>
      <LocalizedNotFound />
      <Suspense fallback={null}>
        <NotFoundStatus />
      </Suspense>
    </>
  );
}

export async function notFoundMetadata(): Promise<Metadata> {
  const t = await getTranslations('errors');

  return { title: t('notFoundTitle'), robots: { index: false, follow: false } };
}

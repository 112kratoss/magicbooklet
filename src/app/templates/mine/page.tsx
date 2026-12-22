import type { Metadata } from 'next';

import { RequireAuth } from '@/components/RouteAuthBoundary';
import TemplateCatalogClient from '@/components/templates/TemplateCatalogClient';

export const metadata: Metadata = {
  title: 'My Templates',
};

/** The owner's templates. The public catalog always lists one, Anime Studio, so "Browse templates" is offered. */
export default function MyTemplatesPage() {
  return (
    <RequireAuth returnTo="/templates/mine">
      <TemplateCatalogClient mode="owner" templatesLive />
    </RequireAuth>
  );
}

import Link from 'next/link';

import { requireAdminIdentity } from '@/lib/admin-auth';
import { Surface, Text } from '@/components/DesignSystem';
import { STUDIO_TEMPLATE_CARDS } from '@/components/templates/studio-template-cards';
import { createServiceClient } from '@/lib/server-helpers';
import { listStudioTemplateSwitches } from '@/lib/studio-template-switches';

import { PageHeader, StatusBadge, formatTimestamp } from '../AdminUi';
import { TemplateSwitch } from './TemplateSwitch';

export const dynamic = 'force-dynamic';

export default async function AdminTemplatesPage() {
  await requireAdminIdentity();
  const templates = await listStudioTemplateSwitches(createServiceClient());

  return (
    <>
      <PageHeader
        title="Templates"
        description="Switch a template off and it leaves the apps and the website, and nobody can start a new one. What is already being made is finished, and people keep what they made."
      />

      <div className="space-y-3">
        {templates.map(({ slug, name, isOn, changedAt }) => (
          <Surface key={slug} variant="card" padding="md" className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Text as="h2" variant="cardTitle">
                  <Link href={`/templates/${slug}`} className="ui-focus-ring underline">{name}</Link>
                </Text>
                <StatusBadge status={isOn ? 'on' : 'off'} tone={isOn ? 'ok' : 'neutral'} />
              </div>
              {STUDIO_TEMPLATE_CARDS.some(({ template }) => template === slug) ? null : (
                <Text variant="bodySm" className="mt-1">Not listed on Templates yet. People open it by its link.</Text>
              )}
              {changedAt ? (
                <Text variant="caption" className="mt-1">Switched {isOn ? 'on' : 'off'} {formatTimestamp(changedAt)}</Text>
              ) : null}
            </div>
            <TemplateSwitch template={slug} name={name} isOn={isOn} />
          </Surface>
        ))}
      </div>
    </>
  );
}

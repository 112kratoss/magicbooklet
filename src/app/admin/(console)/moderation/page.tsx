import { requireAdminIdentity } from '@/lib/admin-auth';
import Link from 'next/link';
import { ExternalLink, History } from 'lucide-react';

import { Surface, Text } from '@/components/DesignSystem';
import type { AdminGenerationRow } from '@/lib/admin-generations-service';
import { collectAdminModerationQueue } from '@/lib/admin-moderation-service';
import type { AdminPerson } from '@/lib/admin-people';
import { adminPostName } from '@/lib/admin-posts-service';
import { createServiceClient } from '@/lib/server-helpers';

import { EmptyState, NO_PUBLIC_POST_PAGE, PageHeader, PersonLink, StatCard, StatusBadge, adminPostHref, adminPublicPostHref, formatRelative, formatTimestamp, shortId } from '../AdminUi';
import { MediaThumb } from '../MediaThumb';
import { GenerationModerationControls } from '../generations/GenerationModerationControls';
import { MEDIUM_LABELS } from '../generations/GenerationsTable';
import { PostReportActions, SubjectReportActions } from './ModerationActions';

export const dynamic = 'force-dynamic';

/** Matches the SLOs documented in docs/moderation-operations.md. */
const QUEUE_AGE_WARNING_MINUTES = 4 * 60;
const QUEUE_AGE_BREACH_MINUTES = 24 * 60;

function queueAgeTone(oldestOpenAt: string | null) {
  if (!oldestOpenAt) return 'ok' as const;
  const ageMinutes = (Date.now() - new Date(oldestOpenAt).getTime()) / 60000;
  if (ageMinutes >= QUEUE_AGE_BREACH_MINUTES) return 'danger' as const;
  if (ageMinutes >= QUEUE_AGE_WARNING_MINUTES) return 'warning' as const;
  return 'ok' as const;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <Text as="span" variant="caption" className="uppercase tracking-[0.08em]">{label}</Text>
      <div className="mt-0.5 text-sm text-[var(--ui-text-secondary)]">{children}</div>
    </div>
  );
}

function ReportedGeneration({
  generation,
  people,
}: {
  generation: AdminGenerationRow | undefined;
  people: Map<string, AdminPerson>;
}) {
  if (!generation) {
    return <Text variant="bodySm" className="mt-3">The reported generation has since been deleted.</Text>;
  }
  const medium = generation.medium ? MEDIUM_LABELS[generation.medium] : 'Generation';
  return (
    <div className="mt-3 flex flex-wrap items-start gap-4 rounded-xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-inset)] p-3">
      <MediaThumb
        subject="generation"
        id={generation.id}
        thumb={generation.thumb}
        label={`${medium} from ${generation.model ?? 'an unknown model'}`}
        size="lg"
      />
      <div className="min-w-0 flex-1 text-sm text-[var(--ui-text-secondary)]">
        <div className="flex flex-wrap items-center gap-2">
          <Text as="span" variant="label">{medium}</Text>
          <StatusBadge status={generation.onShow ? 'public' : 'private'} />
          {generation.removedAt ? <StatusBadge status="removed" tone="danger" /> : null}
        </div>
        <p className="mt-2">
          Made by <PersonLink userId={generation.userId} person={generation.userId ? people.get(generation.userId) : null} />
          {generation.model ? ` with ${generation.model}` : ''}, {formatTimestamp(generation.createdAt)}
        </p>
        <div className="mt-3">
          <GenerationModerationControls generationId={generation.id} isRemoved={Boolean(generation.removedAt)} />
        </div>
      </div>
    </div>
  );
}

export default async function AdminModerationPage() {
  await requireAdminIdentity();
  const queue = await collectAdminModerationQueue(createServiceClient());

  return (
    <>
      <PageHeader
        title="Moderation"
        description="Open reports across posts, comments, users, generations, and templates. Every decision records your reviewer id."
        actions={
          <Link href="/admin/moderation/history" className="ui-button ui-button-secondary ui-focus-ring">
            <History className="h-4 w-4" aria-hidden />
            Decision history
          </Link>
        }
      />

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard
          label="Open reports"
          value={queue.openCount}
          tone={queue.openCount >= 25 ? 'danger' : queue.openCount >= 10 ? 'warning' : 'ok'}
          hint="Warns at 10, degrades at 25"
        />
        <StatCard label="Post reports" value={queue.postReports.length} />
        <StatCard
          label="Oldest open"
          value={formatRelative(queue.oldestOpenAt)}
          tone={queueAgeTone(queue.oldestOpenAt)}
          hint="4h warning · 24h SLO breach"
        />
      </section>

      <section className="mt-8">
        <Text as="h2" variant="cardTitle" className="mb-3">
          Post reports ({queue.postReports.length})
        </Text>

        {queue.postReports.length === 0 ? (
          <EmptyState message="No open post reports." />
        ) : (
          <div className="flex flex-col gap-3">
            {queue.postReports.map((report) => {
              const post = report.post ? queue.posts.get(report.post.id) : undefined;
              const name = post ? adminPostName(post) : 'Deleted post';
              const href = post ? adminPublicPostHref(post) : null;
              return (
                <Surface key={report.id} variant="card" padding="md">
                  <div className="flex flex-wrap items-start gap-4">
                    {post ? (
                      <MediaThumb subject="post" id={post.id} thumb={post.thumb} label={name} size="lg" />
                    ) : null}
                    <div className="min-w-[230px] flex-1">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge status={report.reason} tone="warning" />
                            <StatusBadge status={report.status} />
                            <Text as="span" variant="caption">{formatRelative(report.createdAt)}</Text>
                          </div>
                          <Text as="p" variant="label" className="mt-2 truncate">{name}</Text>
                        </div>
                        {href ? (
                          <Link
                            href={href}
                            target="_blank"
                            rel="noreferrer"
                            className="ui-button ui-button-secondary ui-focus-ring shrink-0"
                          >
                            View post
                            <ExternalLink className="h-4 w-4" aria-hidden />
                          </Link>
                        ) : null}
                      </div>

                      {report.details ? (
                        <blockquote className="mt-3 rounded-xl border-l-2 border-[var(--ui-border-default)] bg-[var(--ui-surface-inset)] px-3 py-2">
                          <Text variant="bodySm">{report.details}</Text>
                        </blockquote>
                      ) : null}

                      <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
                        <Field label="Author">
                          <PersonLink userId={report.post?.userId} person={report.post ? queue.people.get(report.post.userId) : null} />
                        </Field>
                        <Field label="Visibility">{report.post?.visibility ?? '—'}</Field>
                        <Field label="Review status">{report.post?.reviewStatus ?? '—'}</Field>
                        <Field label="Report count">{report.post?.reportCount ?? '—'}</Field>
                        <Field label="Reported at">{formatTimestamp(report.createdAt)}</Field>
                        <Field label="Bundle">{report.bundleId ? shortId(report.bundleId) : '—'}</Field>
                        <Field label="Report id"><span className="font-mono text-xs">{shortId(report.id)}</span></Field>
                        <Field label="Post id"><span className="font-mono text-xs">{shortId(report.postId)}</span></Field>
                      </div>
                    </div>
                  </div>

                  <PostReportActions reportId={report.id} postId={report.postId} />
                </Surface>
              );
            })}
          </div>
        )}
      </section>

      <section className="mt-8">
        <Text as="h2" variant="cardTitle" className="mb-3">
          User, generation, comment & template reports ({queue.subjectReports.length})
        </Text>

        {queue.subjectReports.length === 0 ? (
          <EmptyState message="No open subject reports." />
        ) : (
          <div className="flex flex-col gap-3">
            {queue.subjectReports.map((report) => (
              <Surface key={report.id} variant="card" padding="md">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={report.targetType} tone="neutral" />
                  <StatusBadge status={report.reason} tone="warning" />
                  <StatusBadge status={report.status} />
                  <Text as="span" variant="caption">{formatRelative(report.createdAt)}</Text>
                </div>

                {report.details ? (
                  <blockquote className="mt-3 rounded-xl border-l-2 border-[var(--ui-border-default)] bg-[var(--ui-surface-inset)] px-3 py-2">
                    <Text variant="bodySm">{report.details}</Text>
                  </blockquote>
                ) : null}

                {/*
                  The queue already hydrates the comment body, so showing only an
                  id forced the operator to go find the evidence elsewhere before
                  they could decide. Render it inline.
                */}
                {report.comment ? (
                  <div className="mt-3 rounded-xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-inset)] px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Text as="span" variant="caption" className="uppercase tracking-[0.08em]">
                        Reported comment
                      </Text>
                      <StatusBadge status={report.comment.status} />
                      {adminPublicPostHref({
                        id: report.comment.postId,
                        visibility: report.comment.postVisibility,
                        reviewStatus: report.comment.postReviewStatus,
                      }) ? (
                        <Link
                          href={adminPostHref(report.comment.postId)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs underline"
                        >
                          Open post
                        </Link>
                      ) : (
                        <Link href={`/admin/posts?q=${report.comment.postId}`} title={NO_PUBLIC_POST_PAGE} className="text-xs underline">
                          Find the post
                        </Link>
                      )}
                    </div>
                    <Text variant="bodySm" className="mt-1.5 whitespace-pre-wrap text-[var(--ui-text-secondary)]">
                      {report.comment.body}
                    </Text>
                    {report.comment.parentId ? (
                      <Text variant="caption" className="mt-1">Reply to {shortId(report.comment.parentId)}</Text>
                    ) : null}
                  </div>
                ) : null}

                {/*
                  A report about a generation holds an id and the reporter's
                  words. What it shows is the whole question, so the creation is
                  here to open, with its maker and the way to remove it.
                */}
                {report.targetType === 'generation' ? (
                  <ReportedGeneration
                    generation={report.generationId ? queue.generations.get(report.generationId) : undefined}
                    people={queue.people}
                  />
                ) : null}

                {/*
                  A template's offence is in what its creator wrote and showed,
                  so its name and description sit inline and its page (the demo)
                  is one click away, as a comment's body is.
                */}
                {report.template ? (
                  <div className="mt-3 rounded-xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-inset)] px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Text as="span" variant="caption" className="uppercase tracking-[0.08em]">
                        Reported template
                      </Text>
                      <StatusBadge status={report.template.status} />
                      <Link
                        href={`/templates/${report.template.slug || report.template.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs underline"
                      >
                        Open template
                      </Link>
                    </div>
                    <Text as="p" variant="label" className="mt-1.5">{report.template.name}</Text>
                    {report.template.description ? (
                      <Text variant="bodySm" className="mt-1 whitespace-pre-wrap text-[var(--ui-text-secondary)]">
                        {report.template.description}
                      </Text>
                    ) : null}
                    <Text variant="caption" className="mt-1">
                      Created by{' '}
                      {report.template.creatorUserId ? (
                        <PersonLink
                          userId={report.template.creatorUserId}
                          person={queue.people.get(report.template.creatorUserId)}
                        />
                      ) : 'a deleted account'}
                    </Text>
                  </div>
                ) : null}

                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="Report id"><span className="font-mono text-xs">{shortId(report.id)}</span></Field>
                  <Field label="Surface">{report.sourceSurface}</Field>
                  {report.reportedUserId ? (
                    <Field label="Reported user">
                      <PersonLink userId={report.reportedUserId} person={queue.people.get(report.reportedUserId)} />
                    </Field>
                  ) : null}
                  {report.comment?.authorUserId ? (
                    <Field label="Comment author">
                      <PersonLink userId={report.comment.authorUserId} person={queue.people.get(report.comment.authorUserId)} />
                    </Field>
                  ) : null}
                  <Field label="Reported at">{formatTimestamp(report.createdAt)}</Field>
                </div>

                <SubjectReportActions reportId={report.id} targetType={report.targetType} />
              </Surface>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

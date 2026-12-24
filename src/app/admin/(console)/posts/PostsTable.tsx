import Link from 'next/link';

import type { AdminPerson } from '@/lib/admin-people';
import type { AdminPostRow } from '@/lib/admin-posts-service';

import {
  DataTable,
  NO_PUBLIC_POST_PAGE,
  PersonLink,
  StatusBadge,
  Td,
  adminPublicPostHref,
  formatTimestamp,
} from '../AdminUi';
import { MediaThumb } from '../MediaThumb';
import { PostModerationControls } from './PostModerationControls';

const VISIBILITY_LABELS: Record<string, string> = { public: 'public', unlisted: 'link only', private: 'private' };

/** Posts as rows, on the Posts page and on a person's own. */
export function PostsTable({
  posts,
  people,
}: {
  posts: AdminPostRow[];
  /** Who posted each; left out where every row is the same person's. */
  people?: Map<string, AdminPerson>;
}) {
  return (
    <DataTable columns={['', 'Title', 'Posted', 'State', 'Views', 'Saves', 'Comments', 'Reports', ...(people ? ['By'] : []), 'Moderation']}>
      {posts.map((post) => {
        const href = post.archivedAt ? null : adminPublicPostHref(post);
        return (
          <tr key={post.id} className="hover:bg-[var(--ui-surface-2)]">
            <Td>
              <MediaThumb subject="post" id={post.id} thumb={post.thumb} label={post.title || 'Untitled post'} />
            </Td>
            <Td truncateWidth={260}>
              {href ? (
                <Link href={href} target="_blank" rel="noreferrer" className="text-[var(--ui-text-primary)] underline">
                  {post.title || 'Untitled'}
                </Link>
              ) : (
                <span title={post.archivedAt ? 'Its creator took it down.' : NO_PUBLIC_POST_PAGE}>{post.title || 'Untitled'}</span>
              )}
            </Td>
            <Td className="whitespace-nowrap">{formatTimestamp(post.createdAt)}</Td>
            <Td>
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge status={VISIBILITY_LABELS[post.visibility] ?? post.visibility} />
                {post.reviewStatus !== 'visible' ? (
                  <StatusBadge status={post.reviewStatus === 'flagged' ? 'needs review' : post.reviewStatus} tone="danger" />
                ) : null}
                {post.archivedAt ? <StatusBadge status="archived" tone="neutral" /> : null}
                {post.isNsfw ? <StatusBadge status="18+" tone="warning" /> : null}
              </div>
            </Td>
            <Td>{post.viewCount.toLocaleString()}</Td>
            <Td>{post.saveCount.toLocaleString()}</Td>
            <Td>{post.commentCount.toLocaleString()}</Td>
            <Td className={post.reportCount > 0 ? 'font-bold text-[var(--ui-accent-danger)]' : undefined}>
              {post.reportCount}
            </Td>
            {people ? <Td><PersonLink userId={post.userId} person={people.get(post.userId)} /></Td> : null}
            <Td>
              <PostModerationControls postId={post.id} reviewStatus={post.reviewStatus} />
            </Td>
          </tr>
        );
      })}
    </DataTable>
  );
}

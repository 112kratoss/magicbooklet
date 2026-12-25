import Link from 'next/link';

import { Text } from '@/components/DesignSystem';
import type { AdminPerson } from '@/lib/admin-people';
import { adminPostName, type AdminPostRow } from '@/lib/admin-posts-service';

import {
  DataTable,
  DateCell,
  NO_PUBLIC_POST_PAGE,
  PersonLink,
  StatusBadge,
  Td,
  adminPublicPostHref,
} from '../AdminUi';
import { MediaThumb } from '../MediaThumb';
import { PostModerationControls } from './PostModerationControls';

const VISIBILITY_LABELS: Record<string, string> = { public: 'public', unlisted: 'link only', private: 'private' };

const counted = (count: number, noun: string) => `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`;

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
    <DataTable columns={['', 'Title', 'Posted', 'State', 'Views', 'Reports', ...(people ? ['By'] : []), 'Moderation']}>
      {posts.map((post) => {
        const href = adminPublicPostHref(post);
        return (
          <tr key={post.id} className="hover:bg-[var(--ui-surface-2)]">
            <Td>
              <MediaThumb subject="post" id={post.id} thumb={post.thumb} label={adminPostName(post)} />
            </Td>
            <Td truncateWidth={260}>
              {post.titleCovered ? (
                <Text as="span" variant="caption">Open it to read the title.</Text>
              ) : href ? (
                <Link href={href} target="_blank" rel="noreferrer" className="text-[var(--ui-text-primary)] underline">
                  {post.title ?? 'Untitled'}
                </Link>
              ) : (
                <span title={NO_PUBLIC_POST_PAGE}>{post.title ?? 'Untitled'}</span>
              )}
            </Td>
            <Td><DateCell value={post.createdAt} /></Td>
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
            <Td>
              {post.viewCount.toLocaleString()}
              <Text as="span" variant="caption" className="block whitespace-nowrap">
                {counted(post.saveCount, 'save')} · {counted(post.commentCount, 'comment')}
              </Text>
            </Td>
            <Td>
              {post.reportCount > 0 ? <span className="font-bold text-[var(--ui-accent-danger)]">{post.reportCount}</span> : '0'}
            </Td>
            {people ? <Td><PersonLink userId={post.userId} person={people.get(post.userId)} /></Td> : null}
            <Td>
              <PostModerationControls postId={post.id} creationId={post.creationId} reviewStatus={post.reviewStatus} />
            </Td>
          </tr>
        );
      })}
    </DataTable>
  );
}

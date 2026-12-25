import { requireAdminIdentity } from '@/lib/admin-auth';
import { pickParam, presentParams } from '@/lib/admin-filter-params';
import { loadAdminPeople } from '@/lib/admin-people';
import { listAdminPosts } from '@/lib/admin-posts-service';
import { createServiceClient } from '@/lib/server-helpers';

import { EmptyState, PageHeader, Pagination, parseOffset } from '../AdminUi';
import { FilterBar } from '../FilterBar';
import { ADMIN_WHOSE, whoseSelect } from '../whose-filter';
import { PostsTable } from './PostsTable';
import { readPostFilters, type PostFilterParams } from './post-filters';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 40;

export default async function AdminPostsPage({
  searchParams,
}: {
  searchParams: Promise<PostFilterParams & { whose?: string; offset?: string }>;
}) {
  await requireAdminIdentity();
  const params = await searchParams;
  const { filters, selects, search, present } = readPostFilters(params);
  const whose = pickParam(params.whose, ADMIN_WHOSE);
  const client = createServiceClient();
  const list = await listAdminPosts(client, {
    ...filters,
    withoutOwn: whose === 'others',
    limit: PAGE_SIZE,
    offset: parseOffset(params.offset, PAGE_SIZE),
  });
  const people = await loadAdminPeople(client, list.posts.map((post) => post.userId));

  return (
    <>
      <PageHeader title="Posts" description="Everything people have posted. Press a picture to open it." />
      <FilterBar
        action="/admin/posts"
        search={{ value: search, placeholder: 'Title, words in the post, or an ID', label: 'Search posts' }}
        selects={[whoseSelect(whose), ...selects]}
      />
      {list.posts.length === 0
        ? <EmptyState message="No posts match these filters." />
        : <PostsTable posts={list.posts} people={people} />}
      <Pagination
        basePath="/admin/posts"
        offset={list.offset}
        pageSize={PAGE_SIZE}
        total={list.total}
        otherParams={presentParams({ ...present, whose })}
        noun="posts"
      />
    </>
  );
}

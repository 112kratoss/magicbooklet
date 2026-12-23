import { createPostCreationDraftRouteHandlers } from '@/lib/post-creation-draft-route-adapter-service';

export const runtime = 'nodejs';

export const { GET } = createPostCreationDraftRouteHandlers();

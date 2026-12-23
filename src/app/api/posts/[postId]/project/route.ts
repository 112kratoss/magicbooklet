import { createPostProjectRouteHandlers } from '@/lib/post-project-route-adapter-service';

export const runtime = 'nodejs';
// Up to 50 creations are copied before this answers, and their public copies are made after it.
export const maxDuration = 300;

export const { PUT } = createPostProjectRouteHandlers();

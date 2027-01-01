import { createStudioWriteRouteHandlers } from '@/lib/studio-write-route-adapter-service';

export const runtime = 'nodejs';
export const maxDuration = 600; // One part of a write, waited for in after() (studio-write-wake.ts).

export const { GET } = createStudioWriteRouteHandlers();

import { createAdminOpenMediaRouteHandlers } from '@/lib/admin-console-read-route-adapter-service';

export const runtime = 'nodejs';

export const { POST } = createAdminOpenMediaRouteHandlers();

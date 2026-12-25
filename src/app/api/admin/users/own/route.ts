import { createAdminOwnAccountRouteHandlers } from '@/lib/admin-own-account-route-adapter-service';

export const runtime = 'nodejs';

export const { POST } = createAdminOwnAccountRouteHandlers();

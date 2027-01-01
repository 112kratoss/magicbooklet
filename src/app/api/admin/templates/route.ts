import { createAdminStudioTemplateRouteHandlers } from '@/lib/admin-studio-template-route-adapter-service';

export const runtime = 'nodejs';

export const { POST } = createAdminStudioTemplateRouteHandlers();

import { createAdminReferralPartnerRouteHandlers } from '@/lib/admin-referral-partner-route-adapter-service';

export const runtime = 'nodejs';

export const { POST } = createAdminReferralPartnerRouteHandlers();

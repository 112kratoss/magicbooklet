import { getWelcomeOfferRouteResponse } from '@/lib/welcome-offer-route-adapter-service';

export async function GET(request: Request) {
  return getWelcomeOfferRouteResponse({ request });
}

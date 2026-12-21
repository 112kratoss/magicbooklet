import { postGenerationRouteResponse } from '@/lib/generation-route-adapter-service';
import { quoteAnimeStudioForRoute } from '@/lib/anime-studio-route-service';

export async function POST(request: Request) {
  return postGenerationRouteResponse({ request, postGenerationForRoute: quoteAnimeStudioForRoute });
}

import { getGenerationRouteResponse, postGenerationRouteResponse } from '@/lib/generation-route-adapter-service';
import { createAnimeStudioRunForRoute, listAnimeStudioRunsForRoute } from '@/lib/anime-studio-route-service';

export const maxDuration = 300; // A new run is written and started in after() (anime-studio-run-service.ts).

export async function GET(request: Request) {
  return getGenerationRouteResponse({ request, getGenerationForRoute: listAnimeStudioRunsForRoute });
}

export async function POST(request: Request) {
  return postGenerationRouteResponse({ request, postGenerationForRoute: createAnimeStudioRunForRoute });
}

import { getGenerationRouteResponse } from '@/lib/generation-route-adapter-service';
import { getAnimeStudioRunForRoute } from '@/lib/anime-studio-route-service';

export const maxDuration = 600; // A read that finds its run due drives it in after().

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return getGenerationRouteResponse({ request, getGenerationForRoute: (input) => getAnimeStudioRunForRoute(input, id) });
}

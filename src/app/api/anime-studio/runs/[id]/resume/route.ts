import { postGenerationRouteResponse } from '@/lib/generation-route-adapter-service';
import { resumeAnimeStudioRunForRoute } from '@/lib/anime-studio-route-service';

export const maxDuration = 300; // A resumed run is driven in after().

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return postGenerationRouteResponse({ request, postGenerationForRoute: (input) => resumeAnimeStudioRunForRoute(input, id) });
}

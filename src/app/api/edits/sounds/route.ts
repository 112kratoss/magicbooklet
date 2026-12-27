import { postGenerationRouteResponse } from '@/lib/generation-route-adapter-service';
import { createVideoEditSoundRouteHandlers } from '@/lib/video-edit-route-adapter-service';
import { postEditSoundForRoute } from '@/lib/video-edit-sound-start-service';

export const maxDuration = 300; // A queued sound is sent after it has answered, like a start.

export const { GET } = createVideoEditSoundRouteHandlers();

/** The one route of an edit that spends credits: started, answered and queued as the creators' runs are. */
export function POST(request: Request) {
  return postGenerationRouteResponse({ request, postGenerationForRoute: postEditSoundForRoute, kieApiKey: process.env.KIE_AI_API_KEY });
}

import { createGenerationItemRouteHandlers } from '@/lib/generation-route-adapter-service';
import { getSeedancePreviewFinishOfferForRoute, postSeedancePreviewFinishForRoute } from '@/lib/seedance-preview-finish-route-service';

export const maxDuration = 300; // A queued finish is sent after it has answered, like a start.

export const { GET, POST } = createGenerationItemRouteHandlers({
  getForRoute: (generationId) => (input) => getSeedancePreviewFinishOfferForRoute({ ...input, generationId }),
  postForRoute: (generationId) => (input) => postSeedancePreviewFinishForRoute({ ...input, generationId }),
});

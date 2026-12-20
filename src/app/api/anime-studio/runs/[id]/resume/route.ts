import { createAnimeStudioRouteHandlers } from '@/lib/anime-studio-route-adapter-service';

export const maxDuration = 300; // A resumed run is driven in after().

export const { POST } = createAnimeStudioRouteHandlers().resume;

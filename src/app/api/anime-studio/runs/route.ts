import { createAnimeStudioRouteHandlers } from '@/lib/anime-studio-route-adapter-service';

export const maxDuration = 300; // A new run is written and started in after() (anime-studio-run-service.ts).

export const { GET, POST } = createAnimeStudioRouteHandlers().runs;

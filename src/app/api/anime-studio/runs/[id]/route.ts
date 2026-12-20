import { createAnimeStudioRouteHandlers } from '@/lib/anime-studio-route-adapter-service';

export const maxDuration = 300; // A read that finds its run due drives it in after().

export const { GET } = createAnimeStudioRouteHandlers().run;

import { createAnimeStudioRouteHandlers } from '@/lib/anime-studio-route-adapter-service';

export const { POST } = createAnimeStudioRouteHandlers().quote;

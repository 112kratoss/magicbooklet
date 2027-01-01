import { createVideoEditFilmRouteHandlers } from '@/lib/video-edit-film-route-adapter-service';

export const runtime = 'nodejs';
export const maxDuration = 300;

export const { GET } = createVideoEditFilmRouteHandlers();

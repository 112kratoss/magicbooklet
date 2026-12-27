import { createVideoEditSoundRouteHandlers } from '@/lib/video-edit-route-adapter-service';

export const maxDuration = 300; // A queued sound is sent after it has answered, like a start.

export const { GET, POST } = createVideoEditSoundRouteHandlers();

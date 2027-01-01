import { createLayoutExportDrawRouteHandlers } from '@/lib/layout-export-draw-route-adapter-service';

export const runtime = 'nodejs';
export const maxDuration = 300;

export const { GET } = createLayoutExportDrawRouteHandlers();

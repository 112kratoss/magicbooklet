import { createLayoutAssistantRouteHandlers } from '@/lib/layout-assistant-route-adapter-service';

// A message may ask a model four times (layout-assistant-service.ts budgets 90 s for all of them).
export const maxDuration = 120;

export const { POST } = createLayoutAssistantRouteHandlers();

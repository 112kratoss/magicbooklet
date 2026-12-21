import { NextRequest } from 'next/server';
import { getApiRequestId } from '@/lib/api-cache';
import { postPromptEnhancementRouteResponse } from '@/lib/prompt-enhancement-route-adapter-service';
import { withProviderFetchRequestId } from '@/lib/provider-fetch';

// A background Enhance is written behind its answer for up to 3 min (PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS).
export const maxDuration = 300;

export async function POST(request: NextRequest) {
    return withProviderFetchRequestId(getApiRequestId(request), async () => postPromptEnhancementRouteResponse({ request }));
}

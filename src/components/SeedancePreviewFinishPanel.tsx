'use client';

import { Loader2, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { isAmbiguousWebFinishFailure } from '@/lib/generation-model-client';
import { readJsonResponse } from '@/lib/read-json-response';
import {
  parseSeedancePreviewFinishOffer,
  SEEDANCE_PREVIEW_MODEL_ID,
  SEEDANCE_PREVIEW_RESOLUTION,
  SEEDANCE_PREVIEW_WORDS,
  seedanceFinishOptionLabel,
  seedancePreviewClosesInLabel,
  seedancePreviewFinishState,
  type SeedancePreviewFinishOffer,
  type SeedanceFinishResolution,
  type SeedancePreviewFinishOption,
} from '../../ugc-mobile/lib/seedance-preview/seedance-preview';

/**
 * "Make final" on a Seedance 2.5 preview in Studio's details: the finish's two resolutions and
 * what each costs, as the server prices them (`GET /api/generations/:id/finish`), and the start
 * (`POST`). One key per chosen resolution is kept until the server answers for certain, so a
 * retry after an unknown outcome can never start, or charge for, a second finish.
 */
export default function SeedancePreviewFinishPanel({
  generationId,
  status,
  createdAt,
  accessToken,
  onStarted,
}: {
  generationId: string;
  status: string;
  createdAt: string;
  accessToken: string | null;
  onStarted: (finishGenerationId: string | null) => void;
}) {
  const [now] = useState(() => Date.now());
  const localState = seedancePreviewFinishState({
    model: SEEDANCE_PREVIEW_MODEL_ID,
    resolution: SEEDANCE_PREVIEW_RESOLUTION,
    status,
    createdAt,
  }, now);
  const [offer, setOffer] = useState<SeedancePreviewFinishOffer | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [pending, setPending] = useState<SeedanceFinishResolution | null>(null);
  // Bumped to read the offer again: after a refusal for a changed price, the next press sends the new one.
  const [offerReads, setOfferReads] = useState(0);
  const keys = useRef(new Map<SeedanceFinishResolution, string>());

  useEffect(() => {
    if (localState !== 'open' || !accessToken) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/generations/${generationId}/finish`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        const data = await readJsonResponse<{ error?: string }>(response);
        if (cancelled) return;
        const read = response.ok ? parseSeedancePreviewFinishOffer(data) : null;
        if (!read) {
          setLoadError(data.error || SEEDANCE_PREVIEW_WORDS.loadFailed);
          return;
        }
        setOffer(read);
      } catch {
        if (!cancelled) setLoadError(SEEDANCE_PREVIEW_WORDS.loadFailed);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accessToken, generationId, localState, offerReads]);

  if (localState === 'not-a-preview' || localState === 'not-ready') return null;

  const closed = localState === 'closed' || offer?.state === 'closed';
  const closesAt = offer?.closesAt ? Date.parse(offer.closesAt) : null;
  const closesIn = closesAt === null ? null : seedancePreviewClosesInLabel(closesAt, now);

  const finish = async (option: SeedancePreviewFinishOption) => {
    if (!accessToken || pending) return;
    const key = keys.current.get(option.resolution) ?? crypto.randomUUID();
    keys.current.set(option.resolution, key);
    setPending(option.resolution);
    setStartError(null);
    try {
      const response = await fetch(`/api/generations/${generationId}/finish`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body: JSON.stringify({ resolution: option.resolution, expectedCostCredits: option.costCredits }),
      });
      const data = await readJsonResponse<{ success?: boolean; generationId?: string | null; error?: string; code?: string }>(response);
      if (response.ok && data.success) {
        keys.current.delete(option.resolution);
        onStarted(typeof data.generationId === 'string' ? data.generationId : null);
        return;
      }
      // Under way, still starting under this key, or a fault that names no refusal: the finish
      // may have begun, so the key is kept and the next press replays it.
      if (isAmbiguousWebFinishFailure({ status: response.status, code: data.code })) {
        setStartError(SEEDANCE_PREVIEW_WORDS.unconfirmed);
        return;
      }
      // A refusal is final for this key: a later press asks again with a new one.
      keys.current.delete(option.resolution);
      if (data.code === 'cost_changed') setOfferReads((reads) => reads + 1);
      setStartError(data.error || SEEDANCE_PREVIEW_WORDS.startFailed);
    } catch {
      setStartError(SEEDANCE_PREVIEW_WORDS.unconfirmed);
    } finally {
      setPending(null);
    }
  };

  return (
    <section aria-labelledby={`finish-${generationId}`} className="w-full rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex items-center gap-2">
        <Sparkles className="h-4 w-4 text-[var(--ui-text-muted)]" aria-hidden />
        <h3 id={`finish-${generationId}`} className="text-sm font-semibold text-[var(--ui-text-primary)]">
          {SEEDANCE_PREVIEW_WORDS.finishHeading}
        </h3>
        {closesIn && !closed ? <span className="ml-auto text-xs text-[var(--ui-text-faint)]">{closesIn}</span> : null}
      </div>
      {closed ? (
        <p className="mt-2 text-sm text-[var(--ui-text-muted)]">{SEEDANCE_PREVIEW_WORDS.closed}</p>
      ) : (
        <>
          <p className="mt-2 text-sm text-[var(--ui-text-muted)]">{SEEDANCE_PREVIEW_WORDS.finishBody}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {offer ? offer.options.map((option) => (
              <button
                key={option.resolution}
                type="button"
                disabled={pending !== null}
                onClick={() => void finish(option)}
                className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-zinc-200 disabled:opacity-60"
              >
                {pending === option.resolution ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                {pending === option.resolution
                  ? SEEDANCE_PREVIEW_WORDS.finishing
                  : seedanceFinishOptionLabel(option)}
              </button>
            )) : loadError ? null : (
              <Loader2 className="h-4 w-4 animate-spin text-[var(--ui-text-muted)]" aria-label="Loading prices" />
            )}
          </div>
          {loadError || startError ? (
            <p role="alert" className="mt-2 text-sm text-red-300">{startError ?? loadError}</p>
          ) : null}
        </>
      )}
    </section>
  );
}

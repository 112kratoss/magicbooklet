import { useQuery } from '@tanstack/react-query';

import { useAuth } from '@/lib/auth';
import { keepWelcomeOffer } from '@/lib/welcome-offer';
import { WELCOME_OFFER_STALE_MS, readWelcomeOffer } from '@/lib/welcome-popup-policy/welcome-offer';
import { useWelcomePromise } from '@/lib/welcome-promise';

/**
 * Asks the server how many credits signing up gives, for the screens that
 * promise them (`lib/welcome-offer.ts`): at launch, and again when the app
 * comes back after five minutes. Only on a phone that still promises them: one
 * an account has signed in on asks nothing. Renders nothing.
 */
export function WelcomeOfferRefresh() {
  const { api, user, isLoading } = useAuth();
  const promised = useWelcomePromise();

  useQuery({
    queryKey: ['welcome-offer'],
    enabled: promised && !isLoading && !user,
    staleTime: WELCOME_OFFER_STALE_MS,
    queryFn: async () => {
      const offer = readWelcomeOffer(await api.getWelcomeOffer());
      if (offer) void keepWelcomeOffer(offer);
      return offer;
    },
  });

  return null;
}

import { ArrowUpRight, Building2, Send, ShieldCheck } from 'lucide-react-native';
import { Linking, Pressable, View } from 'react-native';

import { AppText, Card, PrimaryButton, Screen, SecondaryButton, SectionTitle } from '@/components/ui';
import {
  AI_DATA_RECIPIENTS,
  AI_DATA_SHARED_ITEMS,
  AI_DATA_USE,
  formatAiDataConsentDate,
  grantAiDataConsent,
  useAiDataConsent,
  withdrawAiDataConsent,
} from '@/lib/ai-data-consent';
import { env } from '@/lib/env';
import { haptic } from '@/lib/haptics';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/**
 * Settings → AI data sharing. A creation screen asks when it first opens
 * (`askAiDataConsentOnOpen`) and again before a prompt or media would leave the
 * phone (`ensureAiDataConsent`); this screen says the same things at more
 * length, shows the answer, and changes it.
 *
 * The answer is kept on this phone, not on the account: another phone asks
 * afresh and the website does not ask. So the status line says "from this
 * phone", rather than promising more than a withdrawal here does.
 */
export default function AiDataSharingScreen() {
  const theme = useAppTheme();
  const consent = useAiDataConsent();
  const grantedOn = consent.grantedAt ? formatAiDataConsentDate(consent.grantedAt) : '';
  // Companies allowed on their own that the list above does not name: they joined since this build.
  const alsoAllowed = consent.alsoAllowed.length > 0 ? `You also allowed ${consent.alsoAllowed.join(' and ')}. ` : '';
  // Makers the list above names that joined after this answer, which does not cover them.
  const stillToAsk = consent.stillToAsk.length > 0
    ? `${consent.stillToAsk.join(' and ')} joined later, so you’ll be asked before anything goes there. `
    : '';

  return (
    <Screen>
      <SectionTitle
        eyebrow="Privacy"
        title="Your data, your choice."
        body="What Magic Booklet sends to AI services to make your images and videos."
      />

      <InfoCard
        icon={<Send size={appTheme.icon.feature} color={theme.colors.primary} />}
        title="What is sent"
        body={AI_DATA_SHARED_ITEMS}
      />
      <InfoCard
        icon={<Building2 size={appTheme.icon.feature} color={theme.colors.info} />}
        title="Who receives it"
        body={AI_DATA_RECIPIENTS}
      />
      <InfoCard
        icon={<ShieldCheck size={appTheme.icon.feature} color={theme.colors.success} />}
        title="What it is used for"
        body={AI_DATA_USE}
      />

      <Card style={{ gap: 14 }}>
        <View style={{ gap: 3 }}>
          <AppText variant="cardTitle">{consent.grantedAt ? 'Allowed' : 'Not allowed'}</AppText>
          <AppText variant="bodySm" color="muted">
            {consent.grantedAt
              ? `${grantedOn ? `You allowed this on ${grantedOn}. ` : ''}${alsoAllowed}${stillToAsk}If you withdraw, nothing more is sent from this phone, and you’ll be asked again the next time you create.`
              : 'Nothing is sent from this phone until you allow it. You’ll be asked the first time you create.'}
          </AppText>
        </View>
        {consent.grantedAt ? (
          <SecondaryButton
            label="Withdraw permission"
            onPress={() => {
              haptic.select();
              void withdrawAiDataConsent();
            }}
          />
        ) : (
          <PrimaryButton
            label="Allow"
            disabled={!consent.hydrated}
            onPress={() => {
              haptic.select();
              void grantAiDataConsent();
            }}
          />
        )}
      </Card>

      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Privacy policy. Every model and its maker, and how long data is kept."
        accessibilityHint="Opens in your browser."
        onPress={() => void Linking.openURL(`${env.siteUrl}/privacy#ai-processing`)}
        style={({ pressed }) => ({ opacity: pressed ? appTheme.opacity.pressed : 1 })}
      >
        <Card style={{ minHeight: 92, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <View style={{ flex: 1, gap: 3 }}>
            <AppText variant="cardTitle">Privacy policy</AppText>
            <AppText variant="bodySm" color="muted">Every model and its maker, and how long data is kept.</AppText>
          </View>
          <ArrowUpRight size={appTheme.icon.default} color={theme.colors.faint} />
        </Card>
      </Pressable>
    </Screen>
  );
}

function InfoCard({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) {
  const theme = useAppTheme();
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <View style={{ width: 48, height: 48, borderRadius: appTheme.radii.pill, backgroundColor: theme.colors.surfaceStrong, alignItems: 'center', justifyContent: 'center' }}>
          {icon}
        </View>
        <View style={{ flex: 1, gap: 5 }}>
          <AppText variant="cardTitle">{title}</AppText>
          <AppText variant="bodySm" color="muted">{body}</AppText>
        </View>
      </View>
    </Card>
  );
}

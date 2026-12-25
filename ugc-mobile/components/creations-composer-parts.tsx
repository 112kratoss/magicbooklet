import { LockKeyholeOpen } from 'lucide-react-native';
import { Text, View } from 'react-native';

import { CompactFieldLabel, ComposerFieldShell, ComposerInput, FieldErrorText } from '@/components/composer-fields';
import { AppText, ChoiceChip, ToggleRow } from '@/components/ui';
import { MATURE_POST_DETAIL, MATURE_POST_LABEL } from '@/lib/creation-publish';
import { BODY_MAX_LENGTH, TITLE_MAX_LENGTH } from '@/lib/post-new-view-model';
import {
  countTitleCharacters,
  RECIPE_TITLE_MIN_LENGTH,
  RECIPE_TITLE_TOO_SHORT_HINT,
} from '@/lib/post-publish-policy/post-publish-policy';
import {
  POST_VISIBILITY_CHOICES,
  POST_VISIBILITY_WORDS,
  type PostVisibilityChoice,
} from '@/lib/post-publish-policy/post-visibility';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/**
 * The fields the composers of a post of several creations and of a project share (owner,
 * 2026-12-22 and 2026-12-23), as the web's share `composer-parts.tsx`. They are drawn with the post
 * composer's own primitives, so all three read as one composer.
 */

export function titleIsTooShort(title: string): boolean {
  return countTitleCharacters(title) < RECIPE_TITLE_MIN_LENGTH;
}

export function TitleField({ value, onChange, disabled, placeholder, hint, asksWhenEmpty = true }: {
  value: string;
  onChange: (title: string) => void;
  disabled: boolean;
  placeholder: string;
  hint?: string;
  /** Whether an empty title is asked for under it; off where the form says what is missing elsewhere. */
  asksWhenEmpty?: boolean;
}) {
  const isAsked = titleIsTooShort(value) && (asksWhenEmpty || value.trim() !== '');
  return (
    <ComposerFieldShell>
      <CompactFieldLabel label="Title" required valueLength={countTitleCharacters(value)} maxLength={TITLE_MAX_LENGTH} />
      <ComposerInput
        accessibilityLabel="Title, required"
        accessibilityHint={`Enter a short title for this post. Maximum ${TITLE_MAX_LENGTH} characters.`}
        value={value}
        onChangeText={(text) => onChange(text.slice(0, TITLE_MAX_LENGTH))}
        placeholder={placeholder}
        editable={!disabled}
        returnKeyType="done"
      />
      {hint ? <AppText variant="caption" color="muted">{hint}</AppText> : null}
      <FieldErrorText message={isAsked ? RECIPE_TITLE_TOO_SHORT_HINT : undefined} />
    </ComposerFieldShell>
  );
}

export function StoryField({ value, onChange, disabled, placeholder }: {
  value: string;
  onChange: (story: string) => void;
  disabled: boolean;
  placeholder: string;
}) {
  return (
    <ComposerFieldShell>
      <CompactFieldLabel label="Story" optional valueLength={value.length} maxLength={BODY_MAX_LENGTH} />
      <ComposerInput
        accessibilityLabel="Story, optional"
        accessibilityHint={`Share the idea, process, or story behind this post. Maximum ${BODY_MAX_LENGTH} characters.`}
        value={value}
        onChangeText={(text) => onChange(text.slice(0, BODY_MAX_LENGTH))}
        placeholder={placeholder}
        multiline
        minHeight={120}
        editable={!disabled}
      />
    </ComposerFieldShell>
  );
}

export function VisibilityField({ value, onChange, disabled, note }: {
  value: PostVisibilityChoice;
  onChange: (visibility: PostVisibilityChoice) => void;
  disabled: boolean;
  /** A line of the composer's own under the choice's. */
  note?: string;
}) {
  return (
    <ComposerFieldShell>
      <CompactFieldLabel label="Who can see it" />
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {POST_VISIBILITY_CHOICES.map((choice) => (
          <ChoiceChip
            key={choice}
            label={POST_VISIBILITY_WORDS[choice].label}
            active={value === choice}
            accent="primary"
            disabled={disabled}
            onPress={() => onChange(choice)}
          />
        ))}
      </View>
      <AppText variant="caption" color="muted">{POST_VISIBILITY_WORDS[value].hint}</AppText>
      {note ? <AppText variant="caption" color="muted">{note}</AppText> : null}
    </ComposerFieldShell>
  );
}

/**
 * The post composer's own switch and words. A creation marked mature on its own post marks this
 * one whatever is sent, so the switch then says so and takes no press.
 */
export function MatureField({ value, onChange, disabled, lockedBecause }: {
  value: boolean;
  onChange: (isMature: boolean) => void;
  disabled: boolean;
  lockedBecause: string | null;
}) {
  return (
    <ToggleRow
      label={MATURE_POST_LABEL}
      body={lockedBecause ?? MATURE_POST_DETAIL}
      value={value || lockedBecause !== null}
      onValueChange={onChange}
      accent="primary"
      disabled={disabled || lockedBecause !== null}
    />
  );
}

/** What the recipe of such a post is: free, each creation's exact prompt, with its Remix. */
export function FreeRecipeNote({ children }: { children: string }) {
  const theme = useAppTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 10,
        padding: 12,
        borderRadius: appTheme.radii.md,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.panel,
      }}
    >
      <LockKeyholeOpen size={appTheme.icon.sm} color={theme.colors.commerce} />
      <Text style={{ flex: 1, color: theme.colors.muted, ...appTheme.type.bodySm }}>
        <Text style={{ color: theme.colors.text, fontWeight: '800' }}>Free recipe. </Text>
        {children}
      </Text>
    </View>
  );
}

import {
  Archive,
  ArchiveRestore,
  Ban,
  Bookmark,
  BookmarkMinus,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FilePlus2,
  Flag,
  Info,
  Layers,
  Link2,
  LockKeyhole,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserRoundX,
  Wand2,
  Workflow,
  type LucideIcon,
} from 'lucide-react-native';
import { Modal, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SheetActionGroup, SheetActionRow } from '@/components/sheet-action-group';
import { SheetBackdrop, SheetGrabber, SheetPanel, sheetPanelStyle, useSheetDismissDrag } from '@/components/sheet-chrome';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { useReducedMotion } from '@/lib/motion';
import { ShareGlyph } from '@/lib/platform-glyphs';
import { PLATFORM_REMIX_WORDS } from '@/lib/platform-remix/platform-remix';
import { SHARE_CREATION_LINK_HINT } from '@/lib/post-publish-policy/post-visibility';
import { previewActionHint } from '@/lib/seedance-preview/seedance-preview';
import { resolvedBottomInset } from '@/lib/safe-area';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { useViewerActionHandlers } from '@/lib/use-viewer-action-handlers';
import { getViewerActionGroupLabel, getViewerItemActionLabel, isDestructiveViewerAction } from '@/lib/viewer-actions';

export function ViewerActionSheet({
  item,
  onClose,
  onComments,
  onDetails,
  onHideCreator,
  onNotInterested,
  onRecreate,
  onSave,
  onShare,
  onDeleted,
  onBlocked,
  onReported,
  onUnlockRemix,
  onSourceRefresh,
  onPending,
  authReturnTo,
  visible,
}: {
  item: ImmersivePreviewItem;
  onClose: () => void;
  onComments?: () => void;
  onDetails: () => void;
  onHideCreator?: () => void;
  onNotInterested?: () => void;
  onRecreate: () => void;
  onSave?: (item: ImmersivePreviewItem) => void;
  onShare: () => void;
  onDeleted?: (postId: string) => void;
  onBlocked?: (userId: string) => void;
  onReported?: (item: ImmersivePreviewItem) => void;
  onUnlockRemix?: () => void;
  onSourceRefresh: () => void;
  /** The wait of an action the server answers later (`ViewerActionCallbacks.onPending`). */
  onPending?: (action: string | null) => void;
  /** Where sign-in comes back to from Report and Block: the screen showing this item. */
  authReturnTo?: string;
  visible: boolean;
}) {
  const theme = useAppTheme();
  const reducedMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  const bottomInset = resolvedBottomInset(insets.bottom);
  const drag = useSheetDismissDrag({ onDismiss: onClose, visible });
  const { actions, handleAction } = useViewerActionHandlers({
    item,
    onClose,
    onComments,
    onDetails,
    onHideCreator,
    onNotInterested,
    onRecreate,
    onSave,
    onShare,
    onDeleted,
    onBlocked,
    onReported,
    onUnlockRemix,
    onSourceRefresh,
    onPending,
    authReturnTo,
  });

  return (
    <Modal animationType={reducedMotion ? 'none' : 'slide'} onRequestClose={onClose} transparent visible={visible}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <SheetBackdrop drag={drag} label="Close media actions" onPress={onClose} />
        <SheetPanel
          {...drag.contentPanHandlers}
          style={[
            sheetPanelStyle(theme.colors),
            { maxHeight: '84%', paddingBottom: Math.max(bottomInset, appTheme.spacing.panel) },
            drag.dragStyle,
          ]}
        >
          <SheetGrabber drag={drag} />
          <ScrollView
            {...drag.scrollProps}
            keyboardShouldPersistTaps="never"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: appTheme.spacing.panel, gap: appTheme.spacing.gap }}
          >
            <View style={{ gap: 4, paddingBottom: 4 }}>
              <Text accessibilityRole="header" numberOfLines={1} style={{ color: theme.colors.text, ...appTheme.type.cardTitle }}>
                More options
              </Text>
              <Text numberOfLines={2} style={{ color: theme.colors.muted, ...appTheme.type.bodySm }}>
                {item.sourceType === 'showcase'
                  ? `Choose what you want to do with “${item.title}” or ${item.creatorLabel}.`
                  : `Choose what you want to do with “${item.title}”.`}
              </Text>
            </View>
            {groupViewerActions(Array.from(new Set(actions))).map((group) => (
              <View key={group.label} style={{ gap: 4 }}>
                <Text
                  accessibilityRole="header"
                  style={{
                    color: theme.colors.faint,
                    ...appTheme.type.caption,
                    textTransform: 'uppercase',
                    fontWeight: '800',
                    letterSpacing: 0.8,
                    paddingHorizontal: 4,
                    paddingTop: appTheme.spacing.compact,
                  }}
                >
                  {group.label}
                </Text>
                <SheetActionGroup testID={`viewer-action-group-${group.label}`}>
                  {group.actions.map((action) => {
                    const disabledReason = item.disabledActions[action];
                    return (
                      <SheetActionRow
                        key={action}
                        body={disabledReason ?? getViewerActionDescription(action, item)}
                        disabled={Boolean(disabledReason)}
                        icon={getViewerActionIcon(action)}
                        label={getViewerItemActionLabel(action, item)}
                        onPress={() => handleAction(action)}
                        tone={isDestructiveViewerAction(action) ? 'danger' : 'default'}
                      />
                    );
                  })}
                </SheetActionGroup>
              </View>
            ))}
          </ScrollView>
        </SheetPanel>
      </View>
    </Modal>
  );
}

const VIEWER_ACTION_ICONS: Record<string, LucideIcon> = {
  save: Bookmark,
  unsave: BookmarkMinus,
  comment: MessageCircle,
  share: ShareGlyph,
  recreate: Wand2,
  'unlock-remix': LockKeyhole,
  'platform-remix': ExternalLink,
  publish: FilePlus2,
  'share-link': Link2,
  archive: Archive,
  restore: ArchiveRestore,
  'delete-post': Trash2,
  'edit-post': Pencil,
  'change-visibility': Eye,
  'view-linked': ExternalLink,
  'edit-linked-resources': SlidersHorizontal,
  'change-linked-visibility': Eye,
  'view-details': Info,
  'view-shots': Layers,
  download: Download,
  'not-interested': EyeOff,
  'hide-creator': UserRoundX,
  'report-content': Flag,
  'report-user': ShieldAlert,
  'block-user': Ban,
  'report-ai-output': ShieldAlert,
  'delete-creation': Trash2,
  'open-run': Workflow,
  'make-final': Sparkles,
};

function getViewerActionIcon(action: string) {
  return VIEWER_ACTION_ICONS[action] ?? MoreHorizontal;
}

function getViewerActionDescription(action: string, item: ImmersivePreviewItem) {
  switch (action) {
    case 'save':
      return 'Keep this post in your saved collection.';
    case 'unsave':
      return 'Remove this post from your saved collection.';
    case 'comment':
      return 'Open the conversation on this post.';
    case 'share':
      return 'Send this post or copy its link.';
    case 'recreate':
      return item.sourceType === 'showcase'
        ? 'Use this post as a starting point for your own creation.'
        : 'Create another result from the same setup.';
    case 'unlock-remix':
      return 'Unlock the creator’s recipe and make your own version.';
    case 'platform-remix':
      return `${PLATFORM_REMIX_WORDS.withRecipeHint}.`;
    case 'publish':
      return 'Turn this creation into a post for your profile.';
    case 'share-link':
      return SHARE_CREATION_LINK_HINT;
    case 'archive':
      return 'Move this item out of your active library.';
    case 'restore':
      return 'Return this item to your active library.';
    case 'delete-post':
      return 'Permanently remove this post and its media.';
    case 'edit-post':
      return 'Change the caption, media, or post settings.';
    case 'change-visibility':
    case 'change-linked-visibility':
      return 'Choose who can see this post.';
    case 'view-linked':
      return 'Open the post created from this media.';
    case 'edit-linked-resources':
      return 'Choose what people receive when they unlock this post.';
    case 'view-details':
      return 'See the prompt, model, and creation information.';
    case 'view-shots':
      return 'See every shot of this project, and how each was made.';
    case 'download':
      return 'Open the original media file.';
    case 'not-interested':
      return 'Remove this post and show fewer recommendations like it.';
    case 'hide-creator':
      return `Remove posts from ${item.creatorLabel} from your recommendations.`;
    case 'report-content':
      return 'Send this post to the moderation team for review.';
    case 'report-user':
      return `Report ${item.creatorLabel} for unsafe or abusive behavior.`;
    case 'block-user':
      return `Hide ${item.creatorLabel}’s content and prevent future follows between you.`;
    case 'report-ai-output':
      return 'Send this generated result to the safety team for review.';
    case 'delete-creation':
      return 'Permanently remove this creation and its media.';
    case 'open-run':
      return 'Open the template run that made this.';
    case 'make-final':
      return previewActionHint(item.details?.model);
    default:
      return 'Choose this action for the current media.';
  }
}

function groupViewerActions(actions: string[]) {
  const groups: Array<{ label: string; actions: string[] }> = [];

  for (const action of actions) {
    const label = getViewerActionGroupLabel(action);
    const existing = groups.find((group) => group.label === label);
    if (existing) {
      existing.actions.push(action);
    } else {
      groups.push({ label, actions: [action] });
    }
  }

  return groups;
}

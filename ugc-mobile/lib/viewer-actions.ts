import { hexWithAlpha } from './eased-fade';
import { canHideFeedCreator, isOwnFeedPost } from './feed-feedback-menu';
import { hideCreatorLabelFromCardLabel } from './hide-creator-label';
import type { ImmersivePreviewItem, PreviewViewerSource } from './immersive-preview-view-model';
import { currentInviteShareCode } from './invite-share-code-state';
import { withInviteShareCode } from './invite-share-link/invite-share-link';
import { SEEDANCE_PREVIEW_WORDS } from './seedance-preview/seedance-preview';
import { postName } from './placeholder-title';
import { PLATFORM_REMIX_WORDS } from './platform-remix/platform-remix';
import { PROJECT_WORDS, projectOfMedia, shotCountLabel } from './post-project-policy/post-project-policy';
import { POST_VISIBILITY_WORDS, SHARE_CREATION_LINK_LABEL } from './post-publish-policy/post-visibility';
import type { ShareLink } from './share-sheet-content';
import { getShowcaseMediaPreviewUrl } from './showcase-media';
import { appTheme, type ThemeColors } from './theme';
import type { CreatorToolId, GenerationShareSourceSurface } from './types';

/**
 * Shown when a remix has nowhere to land in the app. The web create tools can
 * still take it, but leaving the app should be the viewer's choice rather than
 * a silent hand-off to a browser.
 */
export const REMIX_NEEDS_WEB_TITLE = 'Opens on the web';
export const REMIX_NEEDS_WEB_BODY =
  'This creation type is not in the app’s creator tools yet. You can keep going on the web.';

export const SAVE_HEART_COLOR = '#ff3b64';
const ENABLED_HEART_COLOR = '#ffffff';
const DISABLED_HEART_COLOR = 'rgba(255,255,255,0.5)';
const SAVE_HEART_HALO_COLOR = 'rgba(255,59,100,0.18)';

const DOUBLE_TAP_SAVE_HEART_PALETTES = [
  {
    startColor: '#ff2d8d',
    endColor: '#ff2d8d',
  },
  {
    startColor: '#ff5a24',
    endColor: '#ffb000',
  },
] as const;

const WEB_CREATE_PATH_TO_NATIVE_TOOL: Record<string, CreatorToolId> = {
  '/create-image': 'image',
  '/create-video': 'video',
  '/create-motion': 'motion',
  '/create/image': 'image',
  '/create/video': 'video',
  '/create/motion': 'motion',
};

function createPromptHref(tool: CreatorToolId, prompt?: string | null) {
  const trimmedPrompt = prompt?.trim();
  if (!trimmedPrompt) return null;
  return `/create/${tool}?prompt=${encodeURIComponent(trimmedPrompt)}`;
}

/**
 * The row a remix's creator draws above its prompt: the source's poster, title
 * and creator (`getRemixSourceContext`).
 */
export interface RemixSourceContext {
  postId?: string | null;
  title: string;
  creatorLabel: string;
  thumbnailUrl?: string | null;
}

export function getNativeRemixCreateHref({
  redirectTo,
  generationId,
  recreateTool,
  prompt,
  context,
}: {
  redirectTo?: string | null;
  /** Owner creations already have an ID; no showcase remix redirect is needed. */
  generationId?: string | null;
  recreateTool: CreatorToolId;
  prompt?: string | null;
  /**
   * Asked of every caller: a Home card's Remix left it out, and its creator
   * opened on "Source creation" with no poster, title or creator (2026-11-01).
   */
  context: RemixSourceContext | null;
}) {
  const withContext = (href: string | null) => {
    if (!href || !context) return href;
    const url = new URL(href, 'https://magicbooklet.local');
    if (context.postId) url.searchParams.set('remixPost', context.postId);
    url.searchParams.set('sourceTitle', context.title);
    url.searchParams.set('sourceCreator', context.creatorLabel);
    if (context.thumbnailUrl) url.searchParams.set('sourceThumbnail', context.thumbnailUrl);
    return `${url.pathname}${url.search}`;
  };
  if (redirectTo) {
    try {
      const url = new URL(redirectTo, 'https://magicbooklet.local');
      const remixId = url.searchParams.get('remix');
      const nativeTool = WEB_CREATE_PATH_TO_NATIVE_TOOL[url.pathname];
      if (remixId && nativeTool) {
        const params = new URLSearchParams({ remix: remixId });
        const remixPost = url.searchParams.get('remixPost');
        if (remixPost) params.set('remixPost', remixPost);
        return withContext(`/create/${nativeTool}?${params.toString()}`);
      }
    } catch {
      return withContext(createPromptHref(recreateTool, prompt));
    }
  }

  if (generationId?.trim()) {
    const params = new URLSearchParams({ remix: generationId.trim() });
    if (prompt?.trim()) params.set('prompt', prompt.trim());
    return withContext(`/create/${recreateTool}?${params}`);
  }
  return withContext(createPromptHref(recreateTool, prompt));
}

/**
 * Which share surface a viewer source reports.
 *
 * Every mobile share used to be recorded as 'detail-page' no matter where it
 * came from, so the reel, the home feed and the post page were indistinguishable
 * from each other and from genuine web detail-page shares. The values are the
 * web app's closed enum — an unlisted one is a 400 and a lost event.
 */
export function getViewerShareSourceSurface(
  source: PreviewViewerSource
): GenerationShareSourceSurface {
  switch (source) {
    case 'showcase-feed':
      return 'showcase-reel';
    case 'home-community':
      return 'feed';
    case 'creator-profile':
      return 'creator-profile';
    default:
      return 'my-creations';
  }
}

/**
 * What the Share control should actually do for an item.
 *
 * Sharing used to be three near-identical copies of the same body, one of which
 * recorded nothing, and all of which fell back to sending a title and some body
 * text with no link at all when the item had no public URL. That linkless
 * message is gone: an item without a public URL isn't shareable yet, it's
 * publishable, and the intent says so.
 */
export type ViewerShareIntent =
  | { kind: 'share'; content: ShareLink }
  | { kind: 'publish'; generationId: string }
  | { kind: 'make-public'; postId: string }
  | { kind: 'unavailable' };

export function getViewerShareIntent(
  item: ImmersivePreviewItem,
  siteUrl: string,
  /**
   * The surface the share is made from, when it is not the item's source: the
   * post page names itself, so the link says what the click it records says.
   */
  surface?: GenerationShareSourceSurface
): ViewerShareIntent {
  if (!item.canShare) {
    return { kind: 'unavailable' };
  }

  if (item.sharePath) {
    const url = buildShareUrl(siteUrl, item.sharePath, surface ?? getViewerShareSourceSurface(item.source));
    return {
      kind: 'share',
      content: { title: item.title, url },
    };
  }

  // No link yet. A creation has never been posted; an owned post exists but is
  // private (a public or link-only one has its link). Either way the honest next
  // step is the composer, not sending a link that does not exist.
  if (item.sourceType === 'generation' && item.generationId) {
    return { kind: 'publish', generationId: item.generationId };
  }

  if (item.sourceType === 'owner-post' && item.ownerPostId) {
    return { kind: 'make-public', postId: item.ownerPostId };
  }

  return { kind: 'unavailable' };
}

/**
 * The one place a shareable magicbooklet URL is assembled.
 *
 * `?s=<surface>` is what lets an arriving visit be told apart from a bookmark or
 * a search result, and attributes it back to the surface that produced it. The
 * trailing-slash normalisation lives here too — call sites used to disagree
 * about whether `siteUrl` needed trimming.
 *
 * `&r=<code>` is the sharer's invite (`lib/invite-share-link/`, shared with the
 * web): the signed-in account's by default, so every link the app sends out
 * carries it without each call site asking, and none for a guest. A visitor it
 * brings who then signs up counts as that account's referral.
 */
export function buildShareUrl(
  siteUrl: string,
  path: string,
  sourceSurface: GenerationShareSourceSurface,
  inviteCode: string | null = currentInviteShareCode()
): string {
  return withInviteShareCode(
    // A shot of a project is named in the path's own query (`?shot=3`).
    `${siteUrl.replace(/\/$/, '')}${path}${path.includes('?') ? '&' : '?'}s=${encodeURIComponent(sourceSurface)}`,
    inviteCode
  );
}

/**
 * The reel's save heart: white over video in both schemes. The rail's
 * pre-drawn icons are keyed by these exact colours (`reel-icon-assets.ts`).
 */
export function getSaveHeartIconProps({
  isSaved,
  enabled = true,
}: {
  isSaved: boolean;
  enabled?: boolean;
}) {
  const activeColor = isSaved ? SAVE_HEART_COLOR : enabled ? ENABLED_HEART_COLOR : DISABLED_HEART_COLOR;

  return {
    color: activeColor,
    fill: isSaved ? SAVE_HEART_COLOR : 'transparent',
  };
}

/**
 * The save heart on app UI — a feed card, the post page — which follows the
 * scheme. Unsaved, it is outlined in the scheme's ink: black on a light card,
 * where the reel's white vanished, and ivory on a dark one. Saved, it fills
 * with the reel's red.
 */
export function getThemedSaveHeartIconProps({
  isSaved,
  enabled = true,
  colors,
}: {
  isSaved: boolean;
  enabled?: boolean;
  colors: ThemeColors;
}) {
  if (isSaved) return { color: SAVE_HEART_COLOR, fill: SAVE_HEART_COLOR };

  return {
    color: enabled ? colors.text : hexWithAlpha(colors.text, appTheme.opacity.disabled),
    fill: 'transparent',
  };
}

export function getSaveHeartTapAnimationSpec({
  willSave,
}: {
  willSave: boolean;
  enabled?: boolean;
}) {
  return {
    pressInScale: willSave ? 0.88 : 0.94,
    peakScale: willSave ? 1.1 : 0.98,
    haloPeakScale: 1,
    haloPeakOpacity: 0,
    pressInDurationMs: 65,
    settleDurationMs: 230,
    haloColor: SAVE_HEART_HALO_COLOR,
  };
}

export type SaveHeartTapAnimationSpec = ReturnType<typeof getSaveHeartTapAnimationSpec>;

export function canSaveViewerItemOnDoubleTap({
  canSave,
  isSaved,
  saveLoading,
}: {
  canSave: boolean;
  isSaved: boolean;
  saveLoading: boolean;
}) {
  return canSave && !isSaved && !saveLoading;
}

export function getDoubleTapSaveHeartAnimationSpec(reducedMotion: boolean) {
  return reducedMotion
    ? {
        startScale: 1,
        peakScale: 1,
        settleScale: 1,
        restingScale: 1,
        exitScale: 1,
        entryDurationMs: 0,
        settleDurationMs: 0,
        reboundDurationMs: 0,
        holdDurationMs: 320,
        exitDurationMs: 180,
      }
    : {
        startScale: 0.22,
        peakScale: 1.08,
        settleScale: 0.86,
        restingScale: 0.92,
        exitScale: 0.16,
        entryDurationMs: 120,
        settleDurationMs: 90,
        reboundDurationMs: 60,
        holdDurationMs: 650,
        exitDurationMs: 170,
      };
}

export function getDoubleTapSaveHeartPalette(playCount: number) {
  const normalizedPlayCount = Number.isFinite(playCount)
    ? Math.max(0, Math.floor(playCount))
    : 0;
  return DOUBLE_TAP_SAVE_HEART_PALETTES[
    normalizedPlayCount % DOUBLE_TAP_SAVE_HEART_PALETTES.length
  ];
}

export function getDoubleTapSaveHeartPosition({
  x,
  y,
  width,
  height,
  heartSize,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  heartSize: number;
}) {
  const halfHeart = Math.max(0, heartSize / 2);
  const maxX = Math.max(halfHeart, width - halfHeart);
  const maxY = Math.max(halfHeart, height - halfHeart);

  return {
    x: Math.min(maxX, Math.max(halfHeart, x)),
    y: Math.min(maxY, Math.max(halfHeart, y)),
  };
}

export function getRailActionOpacity({
  disabled,
  pressed,
  showAsActive,
}: {
  disabled?: boolean;
  pressed?: boolean;
  showAsActive?: boolean;
}) {
  if (disabled && !showAsActive) {
    return 0.42;
  }

  return pressed ? 0.72 : 1;
}

/**
 * One word for "make your own from this": someone else's post is remixed,
 * your own creation is recreated. Pass the item's source type so the sheet,
 * the rail and the details page all say the same thing for the same action.
 */
export function getViewerActionLabel(action: string, sourceType?: ImmersivePreviewItem['sourceType']) {
  switch (action) {
    case 'save':
      return 'Save';
    case 'unsave':
      return 'Unsave';
    case 'comment':
      return 'Comments';
    case 'share':
      return 'Share';
    case 'recreate':
      return sourceType === 'showcase' ? 'Remix' : 'Recreate';
    case 'unlock-remix':
      return 'Remix';
    case 'platform-remix':
      return PLATFORM_REMIX_WORDS.link;
    case 'view-shots':
      return PROJECT_WORDS.seeShots;
    case 'publish':
      return 'Post this creation';
    case 'share-link':
      return SHARE_CREATION_LINK_LABEL;
    case 'archive':
      return 'Archive';
    case 'restore':
      return 'Restore';
    case 'delete-post':
      return 'Delete permanently';
    case 'delete-creation':
      return 'Delete creation';
    case 'open-run':
      return 'Open run';
    case 'make-final':
      return SEEDANCE_PREVIEW_WORDS.finishHeading;
    case 'edit-post':
      return 'Edit post';
    case 'change-visibility':
      return 'Change visibility';
    case 'view-linked':
      return 'View linked post';
    case 'edit-linked-resources':
      return 'Manage recipe';
    case 'change-linked-visibility':
      return 'Change visibility';
    case 'view-details':
      return 'View details';
    case 'download':
      return 'Download media';
    case 'not-interested':
      return 'Not interested';
    case 'hide-creator':
      return 'Hide this creator';
    case 'report-content':
      return 'Report content';
    case 'report-user':
      return 'Report user';
    case 'block-user':
      return 'Block user';
    case 'report-ai-output':
      return 'Report offensive AI output';
    default:
      return action.charAt(0).toUpperCase() + action.slice(1).replaceAll('-', ' ');
  }
}

/**
 * A row's wording for one item. Every row but two reads the same for any item:
 * Hide names the creator it hides, as a feed card's Hide row does
 * (`lib/hide-creator-label.ts`), and a failed run's Recreate is "Try again",
 * as the web's Failed card calls it.
 */
export function getViewerItemActionLabel(
  action: string,
  item: Pick<ImmersivePreviewItem, 'sourceType' | 'creatorLabel'> & Partial<Pick<ImmersivePreviewItem, 'runStatus'>>,
) {
  if (action === 'hide-creator') return hideCreatorLabelFromCardLabel(item.creatorLabel);
  if (action === 'recreate' && item.sourceType === 'generation' && item.runStatus === 'failed') return 'Try again';
  return getViewerActionLabel(action, item.sourceType);
}

/**
 * The confirmation Delete creation asks for. The server deletes the creation
 * outright (`generation-delete-service.ts`); a post made from it stays, and so
 * do the files it shows, but it loses the creation its remixes are made from.
 */
export function getDeleteCreationConfirmation(item: Pick<ImmersivePreviewItem, 'linkedPostId'>) {
  return {
    title: 'Delete this creation?',
    message: item.linkedPostId
      ? 'This can’t be undone. Its post stays up, but remixes based on this creation may stop working.'
      : 'This can’t be undone.',
    confirmLabel: 'Delete',
  };
}

/**
 * The picture a remix's creator shows of its source, 40pt across: the media's
 * poster, or none. Never the full-size original, which a picture without a
 * poster once sent (1.2 MB on average, up to about 8 MB): a creation with no
 * preview yet names its own output as one (`getGenerationMediaItemsList`), as
 * the server does for a legacy creation-backed post. Never a video file.
 */
export function getRemixSourceThumbnailUrl(item: Pick<ImmersivePreviewItem, 'mediaItems'>) {
  const cover = item.mediaItems?.[0];
  const poster = cover ? getShowcaseMediaPreviewUrl(cover) : null;
  return poster && poster !== cover?.url ? poster : null;
}

/**
 * The row's title, through the ladder a Home card names its post with
 * (`postName`): the post's own title, its prompt in place of a name nobody
 * gave it ("Untitled Creation"), or the kind of creation.
 */
function getRemixSourceTitle(item: Pick<ImmersivePreviewItem, 'title' | 'recreatePrompt' | 'recreateTool' | 'mediaKind' | 'previewKind'>) {
  return postName(
    [item.title, item.recreatePrompt],
    item.recreateTool === 'motion' ? 'motion'
      : item.recreateTool === 'video' || item.mediaKind === 'video' ? 'video'
      : item.previewKind === 'text' ? 'text'
      : 'image',
  );
}

/**
 * The source row for an item, as the reel reads it. A surface that holds a
 * feed post rather than a viewer item reads it through
 * `buildImmersiveShowcaseItems` first, so the creator says the same thing
 * whichever Remix opened it.
 */
export function getRemixSourceContext(
  item: Pick<ImmersivePreviewItem, 'showcasePostId' | 'title' | 'recreatePrompt' | 'recreateTool' | 'mediaKind' | 'previewKind' | 'creatorLabel' | 'mediaItems'>,
): RemixSourceContext {
  return {
    postId: item.showcasePostId,
    title: getRemixSourceTitle(item),
    creatorLabel: item.creatorLabel,
    thumbnailUrl: getRemixSourceThumbnailUrl(item),
  };
}

/**
 * Action sheets: "Use the destructive style for buttons that perform destructive
 * actions." `unsave` is not one — it is a one-tap toggle whose own row re-reads
 * "Save" the moment it is used, and nothing is destroyed by it. Dressing it in
 * the danger colour spends the app's loudest signal on its cheapest action, so
 * the sheet's remaining red rows (delete, block, report) stop meaning anything.
 *
 * Hiding a creator is not one either. It is a feed preference, the creator's
 * half of "Not interested": it removes nothing and reports no one. A feed
 * card's menu (`lib/feed-feedback-menu.ts`) and the web's draw it plain, and
 * the reel's drew it red until 2026-10-09.
 */
export function isDestructiveViewerAction(action: string) {
  return action === 'archive'
    || action === 'delete-post'
    || action === 'delete-creation'
    || action === 'report-content'
    || action === 'report-user'
    || action === 'block-user'
    || action === 'report-ai-output';
}

/**
 * The Safety rows a viewer item offers whoever is looking at it, in order.
 *
 * A post is anyone's to report but its creator's, and its creator is anyone's
 * to report or block but their own: the two rules a feed card's menu applies
 * (`lib/feed-feedback-menu.ts`), so a post's ⋮ and its ••• in the reel offer
 * the same rows. Report content stayed on your own post here until 2026-10-09.
 * A creation is its maker's to report: that is the report on what a model
 * made, not on a person. `viewerId` is the identity, a guest's included.
 */
export function getViewerSafetyActions(
  item: Pick<ImmersivePreviewItem, 'sourceType' | 'creatorId' | 'generationId'>,
  viewerId: string | null | undefined,
): string[] {
  const isPost = item.sourceType === 'showcase';
  return [
    ...(isPost && !isOwnFeedPost(item.creatorId, viewerId) ? ['report-content'] : []),
    ...(isPost && canHideFeedCreator(item.creatorId, viewerId) ? ['report-user', 'block-user'] : []),
    ...(isViewerOwnGeneration(item, viewerId) ? ['report-ai-output'] : []),
  ];
}

/**
 * Whether an item is a creation of the viewer's own: one from the viewer's
 * library, whose item names no other creator. It is the one thing a guest may
 * report (the server takes no other report from a guest), so the ••• offers a
 * guest Report AI output on these, and only these skip the sign-in.
 */
export function isViewerOwnGeneration(
  item: Pick<ImmersivePreviewItem, 'sourceType' | 'creatorId' | 'generationId'>,
  viewerId: string | null | undefined,
): boolean {
  return item.sourceType === 'generation'
    && Boolean(item.generationId)
    && Boolean(viewerId)
    && (!item.creatorId || item.creatorId === viewerId);
}

export function getViewerActionGroupLabel(action: string) {
  if (action === 'report-content' || action === 'report-user' || action === 'block-user' || action === 'report-ai-output') {
    return 'Safety';
  }
  if (action === 'not-interested' || action === 'hide-creator') {
    return 'Explore preferences';
  }
  if (
    action === 'publish'
    || action === 'share-link'
    || action === 'view-linked'
    || action === 'edit-linked-resources'
    || action === 'change-linked-visibility'
  ) {
    return 'Creation to post';
  }
  if (action === 'edit-post' || action === 'change-visibility') {
    return 'Your post';
  }

  if (
    action === 'archive'
    || action === 'restore'
    || action === 'unsave'
    || action === 'delete-post'
    || action === 'delete-creation'
  ) {
    return 'Library';
  }

  return 'Media actions';
}

/**
 * Which actions a viewer surface offers for an item. The reel renders these as a
 * right rail and the profile card feed renders them as an action row, but the
 * policy is one function so the two surfaces can never disagree about what a
 * creation or post can do.
 *
 * The contextual positions vary by what the item actually is:
 * contextual ones depends on what the item actually is. Saved showcase media leads
 * with save/comment; owned media leads with the ownership action that matters for
 * its current state, so publishing or flipping visibility stays one tap away
 * instead of being buried in the More sheet.
 *
 * A slot is only emitted when its action is genuinely available, so the rail never
 * renders a dead button — an absent slot collapses and the rail closes up.
 */
export type ViewerActionSlotId =
  | 'save'
  | 'comment'
  | 'share'
  | 'details'
  | 'create'
  | 'publish'
  | 'visibility'
  | 'unlock'
  | 'restore';

export interface ViewerActionSlot {
  id: ViewerActionSlotId;
  /** The `ViewerActionSheet` action this slot delegates to, when it maps to one. */
  action?: string;
  /**
   * Rail labels sit in a ~64pt column, so they stay to a single short word and let
   * the icon and the state chip carry the rest. `a11yLabel` keeps the full phrasing
   * for screen readers, where nothing is truncated.
   */
  label: string;
  a11yLabel?: string;
  tone?: 'default' | 'primary' | 'success' | 'warning';
}

export function getViewerActionSlots(item: ImmersivePreviewItem): ViewerActionSlot[] {
  const available = new Set(item.availableActions);
  const slots: ViewerActionSlot[] = [];

  if (item.sourceType === 'generation') {
    // A creation's headline question is "is this published, and where?".
    if (available.has('publish')) {
      slots.push({
        id: 'publish',
        action: 'publish',
        label: 'Publish',
        a11yLabel: 'Publish this creation',
        tone: 'primary',
      });
    }
    if (available.has('change-linked-visibility')) {
      // The rail shows where the linked post sits; the action opens the
      // three-state picker.
      const current = item.linkedPostVisibility === 'public'
        ? 'Public'
        : item.linkedPostVisibility === 'unlisted'
          ? POST_VISIBILITY_WORDS.unlisted.shortLabel
          : 'Private';
      slots.push({
        id: 'visibility',
        action: 'change-linked-visibility',
        label: current,
        a11yLabel: `Change linked post visibility, currently ${current.toLowerCase()}`,
        tone: item.linkedPostVisibility === 'public' ? 'success' : 'warning',
      });
    }
    if (available.has('edit-linked-resources')) {
      slots.push({
        id: 'unlock',
        action: 'edit-linked-resources',
        label: 'Recipe',
        a11yLabel: item.linkedPostBundle ? 'Manage recipe' : 'Add a recipe',
        tone: 'success',
      });
    }
  } else if (item.sourceType === 'owner-post') {
    // An owned post is already published, so visibility is the lead control. The state
    // chip reports where it currently sits, so the button names the action instead.
    if (available.has('change-visibility')) {
      slots.push({
        id: 'visibility',
        action: 'change-visibility',
        label: 'Visibility',
        a11yLabel: 'Change who can see this post',
        tone: item.visibility === 'public' ? 'success' : 'warning',
      });
    }
  } else if (item.canSave) {
    slots.push({ id: 'save', action: item.isSaved ? 'unsave' : 'save', label: item.isSaved ? 'Saved' : item.saveLabel });
  }

  if (item.canComment) {
    slots.push({
      id: 'comment',
      action: 'comment',
      label: item.commentCount > 0 ? item.commentLabel : 'Comment',
    });
  }
  if (item.canShare) {
    slots.push({ id: 'share', action: 'share', label: 'Share' });
  }

  const project = available.has('view-shots') ? projectOfMedia(item.mediaItems) : null;
  if (!project) slots.push({ id: 'details', action: 'view-details', label: 'Details' });
  if (project) {
    // A project leads to its shots, each with a Remix of its own (owner, 2026-12-23). They stand
    // on the details page, which this one button opens.
    const shots = shotCountLabel(project.shotCount);
    slots.push({
      id: 'create', action: 'view-shots', label: shots, a11yLabel: `${PROJECT_WORDS.seeShots}, ${shots}`, tone: 'primary',
    });
  } else if (available.has('unlock-remix')) {
    slots.push({ id: 'create', action: 'unlock-remix', label: 'Remix', tone: 'primary' });
  } else if (available.has('recreate')) {
    slots.push({ id: 'create', action: 'recreate', label: getViewerItemActionLabel('recreate', item), tone: 'primary' });
  } else if (available.has('platform-remix')) {
    slots.push({ id: 'create', action: 'platform-remix', label: PLATFORM_REMIX_WORDS.link, tone: 'primary' });
  }

  return slots;
}

/**
 * The action row a profile card draws: the rail's slots less Details, which a
 * tap on the card already opens (five labelled actions wrap onto a second
 * row). An archived creation keeps none of the rail's slots (it is shared and
 * posted only once it is back), so its row offers the way back instead. The
 * reel leaves Restore in its •••.
 */
export function getProfileFeedCardSlots(item: ImmersivePreviewItem): ViewerActionSlot[] {
  const slots = getViewerActionSlots(item).filter((slot) => slot.id !== 'details');
  if (item.sourceType === 'generation' && item.archivedAt && item.availableActions.includes('restore')) {
    slots.push({ id: 'restore', action: 'restore', label: 'Restore', a11yLabel: 'Restore this creation', tone: 'success' });
  }
  return slots;
}

export type ViewerStateTone = 'neutral' | 'success' | 'warning' | 'danger';

/**
 * The publish/visibility state of owned media, surfaced next to the badge pill.
 * Showcase items return null — their badge already says everything the viewer
 * needs, and a second pill would just be noise.
 */
export function getViewerStateChip(
  item: ImmersivePreviewItem
): { label: string; tone: ViewerStateTone } | null {
  // Moderation archives what it removes; "Archived" would promise a Restore.
  if (item.moderationRemoved) {
    return { label: 'Removed by moderation', tone: 'danger' };
  }

  if (item.archivedAt) {
    return { label: 'Archived', tone: 'danger' };
  }

  if (item.sourceType === 'generation') {
    // A finished step of a run that did not succeed can never be posted, so
    // "Not posted" would report a state it cannot leave.
    if (item.templateRun?.endedAs) {
      return { label: `From template · run ${item.templateRun.endedAs}`, tone: 'warning' };
    }
    // Audio cannot be posted either.
    if (item.creationKind === 'audio') return null;
    if (!item.linkedPostId) return { label: 'Not posted', tone: 'neutral' };
    if (item.linkedPostVisibility === 'public') return { label: 'Public post', tone: 'success' };
    if (item.linkedPostVisibility === 'private') return { label: 'Private post', tone: 'warning' };
    if (item.linkedPostVisibility === 'unlisted') return { label: 'Link-only post', tone: 'warning' };
    return { label: 'Linked post', tone: 'neutral' };
  }

  if (item.sourceType === 'owner-post') {
    if (item.visibility === 'public') return { label: 'Public post', tone: 'success' };
    if (item.visibility === 'private') return { label: 'Private post', tone: 'warning' };
    if (item.visibility === 'unlisted') return { label: 'Link-only post', tone: 'warning' };
    return { label: 'Published post', tone: 'neutral' };
  }

  return null;
}

import { BACKEND_JOB_REGISTRY, type BackendJobName } from '@/lib/backend-jobs';

/** The background jobs by what they do, for whoever reads the console rather than the code. */
const JOB_WORDS: Record<BackendJobName, string> = {
  'account-deletion-resweeps': 'Finish deleting accounts',
  'backend-alert-delivery': 'Send alerts',
  'feed-embeddings': 'Read new posts for the feed',
  'feed-maintenance': 'Tidy the feed’s records',
  'generation-completions': 'Collect finished generations',
  'generation-model-verification': 'Check the models at the provider',
  'kie-account-balance': 'Read the Kie balance',
  'media-preview-repair': 'Make previews and feed copies',
  'media-upload-reclaim': 'Clear unused uploads',
  'mobile-push-receipts': 'Check that push alerts arrived',
  'operational-data-retention': 'Delete old logs',
  'post-view-counts': 'Count post views',
  'recipe-copy-sweep': 'Clear unused recipe files',
  'referral-reward-reconciliation': 'Pay invite rewards',
  'search-dictionary': 'Learn words from posts, for search',
  'search-embeddings': 'Read new posts for search',
  'showcase-media-revocations': 'Take hidden media offline',
  'workflow-run-steps': 'Move workflows along',
};

/** A name the registry no longer has is an old run's, and stays as it was written. */
export function adminJobTitle(name: string): string {
  return (JOB_WORDS as Record<string, string>)[name] ?? name;
}

/** What a run says it skipped for when there was nothing for it to do. */
export const ADMIN_IDLE_SKIP_REASONS: string[] = [...new Set(BACKEND_JOB_REGISTRY.map((job) => job.noWorkSkipReason))];

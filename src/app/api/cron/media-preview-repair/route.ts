import { runMediaPreviewRepairBackendJob } from '@/lib/backend-job-executions';
import { MEDIA_PREVIEW_REPAIR_WAKE_TRIGGER } from '@/lib/backend-jobs';
import { createBackendJobTriggerRouteHandlers } from '@/lib/backend-job-trigger-route-adapter-service';

export const runtime = 'nodejs';
export const maxDuration = 300;

export const { GET } = createBackendJobTriggerRouteHandlers({
  failureMessage: 'Failed to repair media previews.',
  runJob: runMediaPreviewRepairBackendJob,
  wakeTriggers: [MEDIA_PREVIEW_REPAIR_WAKE_TRIGGER],
});

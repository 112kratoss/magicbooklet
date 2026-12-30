import { adminJobTitle } from '@/lib/admin-job-words';
import type { BackendAlert } from '@/lib/backend-alerts';
import type { BackendJobName } from '@/lib/backend-jobs';

/**
 * The backend's alerts for whoever reads the console rather than the code: what
 * is wrong, the one next step, and whose it is.
 *
 * The words have to be true for the condition that raises the code, so read that
 * condition again when it changes. Something is said to pass by itself only
 * where the code makes it pass.
 */

export type AdminAlertWords = {
  title: string;
  next: string;
  /** The operator, whoever works on the code, or nobody: it passes by itself, or is meant to be so. */
  who: 'you' | 'developer' | 'nobody';
  href?: string;
};

type WordableAlert = Pick<BackendAlert, 'code' | 'message' | 'severity'>;

const SYSTEM = '/admin/system';
const RUNNING = '/admin/generations?status=running';
const FAILED_24H = '/admin/generations?status=failed&when=24h';
const ALL_ORDERS = '/admin/revenue?show=all';
const MODERATION = '/admin/moderation';

const forYou = (title: string, next: string, href?: string): AdminAlertWords => ({ title, next, who: 'you', href });
const forDeveloper = (title: string, next: string, href?: string): AdminAlertWords => ({ title, next, who: 'developer', href });
const forNobody = (title: string, next: string): AdminAlertWords => ({ title, next, who: 'nobody' });

/** A job's and a queue's alerts start their message with its name in the code. */
const nameIn = (alert: WordableAlert) => alert.message.split(' ', 1)[0];

/** Where to look, by the title System lists the job under. */
const jobUnderSystem = (name: BackendJobName) => `“${adminJobTitle(name)}” under System`;

const forJob = (problem: string, next: string, opens: 'its failures' | 'System' = 'System') => (alert: WordableAlert) => {
  const name = nameIn(alert);
  // By itself: a job that fails at every run fills the list, and another's error would be past its end.
  const href = opens === 'its failures' ? `${SYSTEM}?${new URLSearchParams({ runs: 'failed', job: name })}#runs` : SYSTEM;
  return forDeveloper(`“${adminJobTitle(name)}” ${problem}`, next, href);
};

/** The queues of `backend-queue-age.ts`, by what waits in them. */
const QUEUE_WORDS: Record<string, string> = {
  generation_completion_jobs: 'Collecting finished generations',
  generation_output_import_jobs: 'Saving finished files',
  workflow_run_step_jobs: 'Moving workflows along',
  template_run_jobs: 'Moving templates along',
  post_media_renditions: 'Making lighter copies of videos',
};

const forQueue = (problem: string, next: string) => (alert: WordableAlert) => (
  forDeveloper(`${QUEUE_WORDS[nameIn(alert)] ?? nameIn(alert)} ${problem}`, next, SYSTEM)
);

const COLLECTING = jobUnderSystem('generation-completions');
const REFUNDED = 'People were refunded. Open the list to see why they failed.';
const SPENDING = 'Check that the Kie balance can carry it, and whether one account made most of them.';
/** Where the name is in the alert's own message. A phone, which has no console beside it, says that message instead. */
export const ALERT_NAMES_IT = 'The alert itself names it.';
const NAMED_LOOK = `${ALERT_NAMES_IT} If this lasts, a developer should look.`;
const NAMED_MODEL = `${ALERT_NAMES_IT} A generation that fails is refunded; if this lasts, a developer should look.`;
const PEOPLE_OR_A_SCRIPT = 'It is either more people or a script. A developer can tell which.';
const HELPERS_USED = 'Many people used them, or one account did over and over. A developer can tell which.';
const UNREFUNDED_HELPER = 'A developer should check that these people got their credits back.';

const WORDS: Record<string, AdminAlertWords | ((alert: WordableAlert) => AdminAlertWords)> = {
  // Background jobs.
  JOB_NO_RECENT_RUN: forJob('has not run for two days', 'It should run on a schedule of its own. A developer should look at why it stopped.'),
  JOB_LATEST_RUN_FAILED: forJob('failed the last time it ran', 'It runs again on its schedule. If it fails again, a developer needs the error, which System shows.', 'its failures'),
  JOB_NO_RECENT_SUCCESS: forJob('has not finished well for two days', 'It runs, but no run ended well. A developer should look at its runs under System.'),
  JOB_STALE_SUCCESS: forJob('is overdue', 'It has gone too long without a good run. A developer should look at its runs under System.'),
  JOB_RECENT_FAILURES: forJob('keeps failing', 'It failed three times or more in two days and has not worked since. A developer needs the error, which System shows.', 'its failures'),
  ACCOUNT_DELETION_CLEANUP_RETRY_PENDING: forDeveloper(
    'Clearing up after a deleted account failed',
    `It is tried again by itself. If this is still here tomorrow, a developer should look at ${jobUnderSystem('account-deletion-resweeps')}.`,
    SYSTEM,
  ),
  SCHEDULER_DAILY_INVOCATION_BUDGET_EXCEEDED: forDeveloper(
    'The background jobs are set to run more often than planned',
    'Nothing is broken, but it uses more of the hosting plan. A developer can change it in the code.',
  ),
  SCHEDULER_UNCOVERED_JOB_CADENCE: forDeveloper(
    'A background job is set to times it cannot run at',
    'It may run late or not at all. A developer has to change its schedule in the code.',
  ),

  // Generations on their way.
  GENERATION_STALLED_ACTIVE: forDeveloper(
    'Some generations have been running for over an hour',
    'Each is checked again and again, and refunded if it is still not done after about a day. If this lasts, a developer should look.',
    RUNNING,
  ),
  GENERATION_PENDING_WITHOUT_PROVIDER_TASK: forDeveloper(
    'Some generations never reached the provider',
    'Each is refunded by itself after 45 minutes. If this is still here in an hour, a developer should look.',
    RUNNING,
  ),
  GENERATION_COMPLETION_QUEUE_FAILED: forDeveloper(
    'Some generations could not be collected from the provider',
    'After five tries each was ended and refunded, unless it had arrived after all. A developer should look at why; this stays for up to two weeks.',
    '/admin/generations?status=failed',
  ),
  GENERATION_COMPLETION_QUEUE_STALE_PENDING: forDeveloper(
    'Finished generations are waiting too long to be collected',
    `People may still see them as running. A developer should look at ${COLLECTING}.`,
    SYSTEM,
  ),
  GENERATION_COMPLETION_QUEUE_STALE_LOCK: forDeveloper(
    'Collecting a finished generation stopped half way',
    `The next run picks it up again. If this lasts, a developer should look at ${COLLECTING}.`,
    SYSTEM,
  ),
  GENERATION_COMPLETION_QUEUE_OVER_ATTEMPT_CAP: forDeveloper(
    'Some generations are collected over and over',
    `They are picked up again without ever being closed. If this is still here in an hour, a developer has to look at ${COLLECTING}.`,
    SYSTEM,
  ),
  GENERATION_OUTPUT_IMPORT_FAILING: forDeveloper(
    'Finished generations could not be saved',
    'Each is tried again about once an hour, and refunded 24 hours after it finished. A developer should look at why.',
    RUNNING,
  ),
  QUEUE_AGE_SLO_BREACH: forQueue('is running late', 'Work has waited longer than it should. If this lasts, a developer should look at the background jobs under System.'),
  QUEUE_AGE_NOT_DRAINING: forQueue('is stuck or far behind', 'Work has waited much longer than it should. A developer should look at the background jobs under System.'),
  QUEUE_AGE_UNREADABLE: forQueue('could not be checked', 'Whether work is waiting there is not known. A developer should look at why.'),

  // Pictures, videos and posts.
  MEDIA_RENDITION_ATTEMPTS_EXHAUSTED: forDeveloper(
    'Some videos have no lighter copy and will not get one',
    'Three tries failed, so the feed plays the full-size file, which is slower. A developer has to look at them.',
  ),
  MEDIA_PREVIEW_ATTEMPTS_EXHAUSTED: forDeveloper(
    'Some posts have no preview picture and will not get one',
    'Three tries failed. A developer has to look at them.',
  ),
  MEDIA_RENDITION_FAILURES: forNobody(
    'Making a lighter copy of some videos failed',
    'Nothing to do: each is tried again, three times in all.',
  ),
  MEDIA_RENDITION_BACKLOG_STALE: forDeveloper(
    'A video has waited over six hours for its lighter copy',
    `Until it has one, the feed plays the full-size file, which is slower. A developer should look at ${jobUnderSystem('media-preview-repair')}.`,
    SYSTEM,
  ),
  SHELL_POST_PROBE_FAILED: forDeveloper(
    'The check for empty posts could not run',
    'It looks for posts that lost their picture or video while being published. A developer should look at why it failed.',
  ),
  ORPHANED_MEDIA_SHELL_POSTS: forDeveloper(
    'Some posts were left behind empty',
    'Publishing them failed half way. Nobody can see them; a developer can delete them.',
  ),
  DATA_ACCESS_REMIX_PROJECTION_UNREADABLE: forDeveloper(
    'Remix may be broken',
    'What a remix starts from could not be read. A developer should look as soon as possible.',
  ),
  DATA_ACCESS_REMIX_SOURCE_UNRESOLVABLE: forDeveloper(
    'Remix is broken for everyone',
    'None of the latest posts could be remixed. A developer has to fix this as soon as possible.',
  ),
  DATA_ACCESS_REMIX_SOURCE_MISSING: forDeveloper(
    'Some posts cannot be remixed',
    'What they were made from can no longer be read. A developer should look.',
  ),

  // Enhance and the assistants. A `failed` row is one the ledger did not mark refunded.
  AI_USAGE_FAILED: forDeveloper('Enhance or an assistant failed, perhaps without a refund', UNREFUNDED_HELPER),
  AI_USAGE_FAILURES: forDeveloper('Enhance or an assistant failed, perhaps without a refund', UNREFUNDED_HELPER),
  AI_USAGE_STALE_PENDING: forDeveloper(
    'Credits taken for Enhance or an assistant are still held',
    `It never finished, and the refund that should follow by itself has not come. A developer should look at ${COLLECTING}.`,
    SYSTEM,
  ),

  // Payments and the services we call. Only failed and slow calls are recorded, so no word here is of a share of all calls.
  PAYMENT_WEBHOOK_PROCESSING_FAILURE: forDeveloper(
    'A notice about a payment could not be handled',
    'Razorpay or the app stores’ service normally sends it again. If this is still here in an hour, a developer should check that the payment arrived.',
    ALL_ORDERS,
  ),
  PAYMENT_CAPTURE_UNMATCHED: forYou(
    'A payment was taken and gave nothing',
    `${ALERT_NAMES_IT} Find it in Razorpay, then credit or refund the person.`,
    ALL_ORDERS,
  ),
  PROVIDER_DEPENDENCY_FAILURE_SPIKE: forDeveloper(
    'An outside service failed several times',
    'It may be Kie, a payment service or another one the site calls. If this lasts, a developer should look at which.',
  ),
  PROVIDER_DEPENDENCY_FAILURES: forNobody(
    'An outside service failed a few times',
    'Nothing to do: this goes away within a day if no more follow.',
  ),
  PROVIDER_DEPENDENCY_SLOW_SPIKE: forDeveloper(
    'An outside service is answering slowly',
    'Generations and Enhance can take longer until it recovers. If this lasts, a developer should look at which it is.',
  ),
  PROVIDER_DEPENDENCY_SLOW_CALLS: forNobody(
    'An outside service was slow a few times',
    'Nothing to do: this goes away within the hour if no more follow.',
  ),
  PROVIDER_ERROR_RATE_DEGRADED: forDeveloper(
    'An outside service is failing a lot',
    `${ALERT_NAMES_IT} What people start may be failing with it, so a developer should look.`,
  ),
  PROVIDER_ERROR_RATE_ELEVATED: forDeveloper('An outside service fails more than it should', NAMED_LOOK),
  PROVIDER_TIMEOUT_RATE_DEGRADED: forDeveloper('An outside service often does not answer in time', NAMED_LOOK),
  PROVIDER_TIMEOUT_RATE_ELEVATED: forDeveloper('An outside service sometimes does not answer in time', NAMED_LOOK),
  PROVIDER_MODEL_ERROR_RATE_DEGRADED: forDeveloper('A model is failing a lot', NAMED_MODEL, FAILED_24H),
  PROVIDER_MODEL_ERROR_RATE_ELEVATED: forDeveloper('A model fails more than it should', NAMED_MODEL, FAILED_24H),
  PROVIDER_MODEL_TIMEOUT_RATE_DEGRADED: forDeveloper('A model often does not answer in time', NAMED_MODEL, FAILED_24H),
  PROVIDER_MODEL_TIMEOUT_RATE_ELEVATED: forDeveloper('A model sometimes does not answer in time', NAMED_MODEL, FAILED_24H),
  KIE_BALANCE_LOW: forYou('The Kie balance is low', 'Top up the Kie account: every generation is paid from it.'),
  KIE_BALANCE_EXHAUSTED: forYou(
    'The Kie balance is used up',
    'New generations are refused and refunded until you top up the Kie account.',
  ),
  KIE_BALANCE_CHECK_FAILING: forDeveloper(
    'The check of the Kie balance keeps failing',
    'A low balance could go unnoticed, so look at it on Kie’s own site. A developer should look at why the check fails.',
  ),

  // What a day cost.
  GENERATION_SPEND_SPIKE: forYou('Generations cost far more credits than planned in a day', SPENDING, '/admin/generations?when=24h'),
  GENERATION_SPEND_ELEVATED: forYou('Generations cost more credits than planned in a day', SPENDING, '/admin/generations?when=24h'),
  FAILED_PAID_GENERATION_SPIKE: forYou('Several paid generations failed in a day', REFUNDED, FAILED_24H),
  FAILED_PAID_GENERATIONS: forYou('Paid generations failed in the last day', REFUNDED, FAILED_24H),
  PROVIDER_REFUSED_GENERATIONS: forYou(
    'Models refused some creations in the last day',
    'People were refunded. If one model refuses most of its runs, offer another in its place.',
    FAILED_24H,
  ),
  AI_USAGE_SPEND_SPIKE: forDeveloper('Enhance and the assistants cost far more credits than planned in a day', HELPERS_USED),
  AI_USAGE_SPEND_ELEVATED: forDeveloper('Enhance and the assistants cost more credits than planned in a day', HELPERS_USED),
  QUOTE_PRESSURE_SPIKE: forDeveloper('Prices were asked for far more often than planned in a day', PEOPLE_OR_A_SCRIPT),
  QUOTE_PRESSURE_ELEVATED: forDeveloper('Prices were asked for more often than planned in a day', PEOPLE_OR_A_SCRIPT),
  MEDIA_READ_PRESSURE_SPIKE: forDeveloper('Pictures and videos were opened far more often than planned in a day', PEOPLE_OR_A_SCRIPT),
  MEDIA_READ_PRESSURE_ELEVATED: forDeveloper('Pictures and videos were opened more often than planned in a day', PEOPLE_OR_A_SCRIPT),
  STORAGE_GROWTH_SPIKE: forDeveloper('Far more was stored in a day than planned', 'Storage is paid for by size. A developer can tell what was stored.'),
  STORAGE_GROWTH_ELEVATED: forDeveloper('More was stored in a day than planned', 'Storage is paid for by size. A developer can tell what was stored.'),

  // Uploads and old records.
  // The retention job clears these. `media-upload-reclaim` sounds like it, and sweeps another table.
  UPLOAD_RECLAIM_BACKLOG: ({ severity }) => (severity === 'degraded'
    ? forDeveloper(
      'Unused uploads are piling up',
      `The daily clear-up is not keeping up. A developer should look at ${jobUnderSystem('operational-data-retention')}, which clears them too.`,
      SYSTEM,
    )
    : forNobody('Unused uploads are waiting to be cleared', 'Nothing to do: the daily clear-up takes them.')),
  UPLOAD_RECLAIM_WITHHELD: forNobody(
    'Some uploads are kept on purpose',
    'Nothing to do: they belong to drafts people still have, or clearing them is held back for now.',
  ),
  UPLOAD_ADMISSION_COUNTER_DRIFT: forDeveloper(
    'The totals of people’s uploads do not add up',
    'Someone may be refused an upload they have room for. A developer has to correct the totals.',
  ),
  FEED_RETENTION_LAG: ({ message }) => (message.includes('could not be measured')
    ? forDeveloper('Whether old feed records are cleared could not be checked', 'A developer should look at why.')
    : forDeveloper(
      'Old feed records are not cleared fast enough',
      `They take up room in the database. A developer should look at ${jobUnderSystem('feed-maintenance')}.`,
      SYSTEM,
    )),
  FEED_RETENTION_POLICY_SKEW: forDeveloper(
    'Some feed records are kept longer than planned',
    'Nothing is broken: two settings in the code disagree, and a developer can correct them.',
  ),
  OPERATIONAL_TABLE_GROWTH_SPIKE: forDeveloper(
    'A kind of record in the database has grown very large',
    `${ALERT_NAMES_IT} A developer should look at whether old ones can go.`,
  ),
  OPERATIONAL_TABLE_GROWTH_ELEVATED: forDeveloper(
    'A kind of record in the database is getting large',
    `${ALERT_NAMES_IT} Nothing is broken; a developer should plan for it.`,
  ),

  // The settings, and the checks themselves.
  ENVIRONMENT_MISSING_REQUIRED: forDeveloper('A setting the server needs is missing', `${ALERT_NAMES_IT} A developer has to add it.`),
  ENVIRONMENT_INVALID_PRODUCTION_SETTING: forDeveloper('A server setting is not safe for the live site', `${ALERT_NAMES_IT} A developer has to change it.`),
  HEALTH_SAMPLE_TRUNCATED: forDeveloper(
    'These checks could read only part of the records',
    'There were too many to read, so some alerts and figures here may be off. A developer can raise the limit.',
  ),
  COST_REPORT_TRUNCATED: forDeveloper(
    'The cost figures are too low',
    'There were too many records to read them all. A developer can raise the limit.',
  ),
  STORAGE_GROWTH_UNAVAILABLE: forDeveloper('How much was stored could not be measured', 'A developer should look at why.'),
  OPERATIONAL_TABLE_GROWTH_UNAVAILABLE: forDeveloper('The size of the database’s records could not be measured', 'A developer should look at why.'),
  UPLOAD_CAPACITY_HEALTH_UNAVAILABLE: forDeveloper('The state of people’s uploads could not be checked', 'A developer should look at why.'),

  // Reports.
  MODERATION_QUEUE_AGE_SLO_BREACH: forYou('A report has waited for more than a day', 'Decide it in the moderation queue.', MODERATION),
  MODERATION_QUEUE_AGE_WARNING: forYou('A report has waited for more than four hours', 'Decide it in the moderation queue.', MODERATION),
  MODERATION_QUEUE_VOLUME_OVERLOAD: forYou('Too many reports are open', 'Decide the oldest ones first.', MODERATION),
  MODERATION_QUEUE_VOLUME_WARNING: forYou('Reports are adding up', 'Decide the oldest ones first.', MODERATION),
};

export function adminAlertWords(alert: WordableAlert): AdminAlertWords {
  const words = WORDS[alert.code];
  if (words) return typeof words === 'function' ? words(alert) : words;

  const said = alert.code.toLowerCase().replaceAll('_', ' ');
  return forDeveloper(said.charAt(0).toUpperCase() + said.slice(1), alert.message);
}

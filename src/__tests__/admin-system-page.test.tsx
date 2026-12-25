import { cleanup, render, screen, within } from '@testing-library/react';
import type { ComponentPropsWithoutRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Answer = { data?: unknown; error?: unknown; count?: number | null };
/** One read of the database: the table or function, and everything asked of it as "method(arguments)". */
type Read = { source: string; asked: string[] };

const { database } = vi.hoisted(() => ({
  database: { reads: [] as Read[], answers: {} as Record<string, (read: Read) => Answer> },
}));

/** Stands in for PostgREST: writes down each read, and answers it from `database.answers`, else with nothing found. */
function read(source: string, asked: string[] = []) {
  const entry: Read = { source, asked };
  database.reads.push(entry);
  const builder: object = new Proxy({}, {
    get: (_target, method: string) => {
      if (method === 'then') {
        return (resolve: (answer: Answer) => unknown) => resolve({
          data: null, error: null, count: 0, ...database.answers[source]?.(entry),
        });
      }
      return (...args: unknown[]) => {
        asked.push(`${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`);
        return builder;
      };
    },
  });
  return builder;
}

vi.mock('@/lib/admin-auth', () => ({ requireAdminIdentity: async () => ({ username: 'admin' }) }));
vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: () => ({ from: read, rpc: (name: string, args: unknown) => read(name, [JSON.stringify(args)]) }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  redirect: (href: string) => { throw new Error(`redirected to ${href}`); },
}));
vi.mock('next/link', () => ({ default: (props: ComponentPropsWithoutRef<'a'>) => <a {...props} /> }));

import AdminSystemPage from '@/app/admin/(console)/system/page';
import { ADMIN_IDLE_SKIP_REASONS } from '@/lib/admin-job-words';

const page = (params: Record<string, string> = {}) => AdminSystemPage({ searchParams: Promise.resolve(params) });
const section = (heading: string) => within(screen.getByRole('heading', { name: heading }).closest('section')!);
const rowOf = (heading: string, text: string) => section(heading).getByText(text).closest('tr')!;
const cellsOf = (row: HTMLElement) => within(row).getAllByRole('cell').map((cell) => cell.textContent);
const cardOf = (label: string) => screen.getByText(label).parentElement!.parentElement!;
const asked = (source: string) => database.reads.filter((entry) => entry.source === source).map((entry) => entry.asked);

function run(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    job_name: 'media-preview-repair',
    status: 'succeeded',
    started_at: '2026-12-25T04:30:00.000Z',
    finished_at: '2026-12-25T04:30:12.000Z',
    duration_ms: 12_000,
    skip_reason: null,
    error_message: null,
    ...overrides,
  };
}

function appError(overrides: Record<string, unknown> = {}) {
  return {
    message: 'Cannot read property [n] of undefined',
    reports: 5,
    people: 3,
    crashed: false,
    platforms: ['android', 'ios'],
    last_version: '0.2.3',
    last_route: '/create/video',
    last_message: 'Cannot read property 7 of undefined',
    last_stack: 'TypeError: Cannot read property 7 of undefined\n    at VideoCreator',
    last_seen_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    total_groups: 1,
    ...overrides,
  };
}

/** The reports a week holds, and how many of them were crashes. */
const reported = (reports: number, crashes: number) => (entry: Read) => ({
  count: entry.asked.includes('eq("fatal",true)') ? crashes : reports,
});

beforeEach(() => {
  database.reads = [];
  database.answers = {};
});

describe('an old bookmark of the contact messages, which were on System', () => {
  it.each([
    [{ queue: 'handled' }, '/admin/support?queue=handled#contact'],
    [{ contact: '50' }, '/admin/support?contact=50#contact'],
    [{ queue: 'all', contact: '25' }, '/admin/support?queue=all&contact=25#contact'],
    [{ queue: 'open' }, '/admin/support#contact'],
    [{ queue: 'nonsense', contact: '-3' }, '/admin/support#contact'],
  ])('%j opens the same view on Support, and nothing is read for it here', async (params, href) => {
    await expect(page(params)).rejects.toThrow(`redirected to ${href}`);
    expect(database.reads).toEqual([]);
  });
});

describe('the errors the app reported', () => {
  it('counts every report of the week on its card, though the list stops at twenty errors', async () => {
    database.answers.mobile_client_errors = reported(1204, 2);
    database.answers.admin_app_error_groups = () => ({ data: [appError({ crashed: true, total_groups: 34 }), appError({ message: 'Aborted', total_groups: 34 })] });
    render(await page());

    expect(cardOf('App errors 7 days')).toHaveTextContent('App errors 7 days1,2042 of them crashes');
    expect(screen.getByText('Showing 2 of 34 different errors: crashes first, then the most reported.')).toBeInTheDocument();
    expect(asked('admin_app_error_groups')[0][0]).toMatch(/"p_limit":20/);
  });

  it('says one crash as one, and says nothing of crashes when there was none', async () => {
    database.answers.mobile_client_errors = reported(1, 1);
    const { rerender } = render(await page());
    expect(cardOf('App errors 7 days')).toHaveTextContent('App errors 7 days11 of them a crash');

    database.answers.mobile_client_errors = reported(9, 0);
    rerender(await page());
    expect(cardOf('App errors 7 days').textContent).toBe('App errors 7 days9');
  });

  it('says of an error who it happened to, on which phones, and when it was last seen', async () => {
    database.answers.admin_app_error_groups = () => ({
      data: [appError({ crashed: true }), appError({ message: 'Aborted', people: 0, platforms: ['visionos'], last_version: null })],
    });
    render(await page());

    const first = rowOf('Errors in the app', 'Cannot read property … of undefined');
    expect(within(first).getByText('Crash')).toBeInTheDocument();
    expect(cellsOf(first).slice(1)).toEqual(['5', '3', 'Android, iPhone', '0.2.3', '2h ago']);
    // A report that came without an account is somebody's all the same.
    const second = rowOf('Errors in the app', 'Aborted');
    expect(within(second).queryByText('Crash')).toBeNull();
    expect(cellsOf(second).slice(1)).toEqual(['5', 'Unknown', 'visionos', '—', '2h ago']);
    expect(screen.queryByText(/different errors/)).toBeNull();
  });

  // The card counts the crashes themselves, and an error is marked for one crash among its reports.
  it('says what the mark on an error means, when one is marked', async () => {
    database.answers.admin_app_error_groups = () => ({ data: [appError({ crashed: true, reports: 21 })] });
    const { rerender } = render(await page());
    expect(section('Errors in the app').getByText(/the screen it was on\. Marked Crash if the app closed even once\.$/)).toBeInTheDocument();

    database.answers.admin_app_error_groups = () => ({ data: [appError()] });
    rerender(await page());
    expect(screen.queryByText(/Marked Crash/)).toBeNull();
  });

  it('keeps the latest report behind a press, whole: its words, the screen and the stack', async () => {
    database.answers.admin_app_error_groups = () => ({
      data: [appError(), appError({ message: 'Aborted', last_message: 'Aborted', last_route: null, last_stack: null })],
    });
    render(await page());

    const report = within(rowOf('Errors in the app', 'Cannot read property … of undefined')).getByText('The latest report').closest('details')!;
    expect(report.open).toBe(false);
    expect(report.querySelector('pre')!.textContent).toBe(
      'Cannot read property 7 of undefined\n\nScreen: /create/video\n\nTypeError: Cannot read property 7 of undefined\n    at VideoCreator',
    );
    expect(rowOf('Errors in the app', 'Aborted').querySelector('pre')!.textContent).toBe('Aborted\n\nScreen: not recorded');
  });

  it('draws what a phone sent as text, whatever it sent', async () => {
    const markup = '<img src="x" onerror="alert(1)"><script>alert(2)</script>';
    database.answers.admin_app_error_groups = () => ({
      data: [appError({ message: markup, last_message: markup, last_stack: markup, last_route: '/<b>bold</b>', last_version: '<i>1</i>' })],
    });
    const { container } = render(await page());

    expect(container.querySelector('table img, table script, table b, table i')).toBeNull();
    expect(container.querySelector('pre')!.textContent).toBe(`${markup}\n\nScreen: /<b>bold</b>\n\n${markup}`);
  });

  it('says that a week without a report had none', async () => {
    render(await page());
    expect(section('Errors in the app').getByText('No errors reported in the last 7 days.')).toBeInTheDocument();
    expect(section('Errors in the app').getByText('What broke in the app in the last 7 days, with the screen it was on.')).toBeInTheDocument();
  });
});

describe('the background jobs', () => {
  const views = () => section('Recent runs').getAllByRole('link')
    .map((link) => [link.textContent, link.getAttribute('href'), link.getAttribute('aria-current')]);

  it('leaves out the runs that had nothing to do in the read itself, and brings them back on a press', async () => {
    render(await page());
    const filter = asked('backend_job_runs')[0].find((call) => call.startsWith('or('))!;
    const conditions = JSON.parse(filter.slice('or('.length, -1)) as string;
    // A skip that gave no reason is kept by name: `not.in` alone is never true of a null.
    expect(conditions).toMatch(/^skip_reason\.is\.null,skip_reason\.not\.in\.\(.*\)$/);
    for (const reason of ADMIN_IDLE_SKIP_REASONS) expect(conditions).toContain(`"${reason}"`);
    expect(conditions).not.toContain('already_running');
    expect(views()).toEqual([
      ['With work', '/admin/system#runs', 'true'],
      ['Failed', '/admin/system?runs=failed#runs', null],
      ['All', '/admin/system?runs=all#runs', null],
    ]);
    expect(section('Recent runs').getByText('No run on record had anything to do.')).toBeInTheDocument();
    cleanup();

    database.reads = [];
    render(await page({ runs: 'all' }));
    expect(asked('backend_job_runs')[0].filter((call) => /^(or|eq)\(/.test(call))).toEqual([]);
    expect(views()[2]).toEqual(['All', '/admin/system?runs=all#runs', 'true']);
  });

  // An alert looks at two days of failures; sixty runs with work can reach back less than one.
  it('lists the failed runs by themselves, each with the whole of its error', async () => {
    const error = `The provider answered 500. ${'It said why at length. '.repeat(20)}`.trim();
    database.answers.backend_job_runs = () => ({
      data: [run('a', { status: 'failed', error_message: error }), run('b', { job_name: 'post-view-counts', status: 'failed' })],
    });
    render(await page({ runs: 'failed' }));

    const [read] = asked('backend_job_runs');
    expect(read).toContain('eq("status","failed")');
    expect(read.filter((call) => call.startsWith('or('))).toEqual([]);
    const cell = within(rowOf('Recent runs', 'Make previews and feed copies')).getByText(error);
    expect(cell).not.toHaveClass('truncate');
    expect(cellsOf(rowOf('Recent runs', 'Count post views'))[4]).toBe('No error was recorded');
  });

  describe('one job’s runs', () => {
    // A job that fails at every run fills sixty rows in half a day, and another's one failure is under them.
    const JOB = 'post-view-counts';
    const read = () => asked('backend_job_runs')[0];
    const line = () => screen.queryByText(/^Only/)?.textContent;

    it('are listed by themselves, and lead back to every job', async () => {
      render(await page({ runs: 'failed', job: JOB }));
      expect(read()).toEqual(expect.arrayContaining(['eq("status","failed")', `eq("job_name","${JOB}")`]));
      expect(read().filter((call) => call.startsWith('gte('))).toEqual([]);
      expect(line()).toBe('Only “Count post views”. Show every job');
      expect(views()).toEqual([
        ['With work', `/admin/system?job=${JOB}#runs`, null],
        ['Failed', `/admin/system?runs=failed&job=${JOB}#runs`, 'true'],
        ['All', `/admin/system?runs=all&job=${JOB}#runs`, null],
        ['Show every job', '/admin/system?runs=failed#runs', null],
      ]);
    });

    it('are the day’s when its count opened them, and the older ones are a press away', async () => {
      render(await page({ runs: 'failed', job: JOB, when: '24h' }));
      const { p_since: since } = JSON.parse(asked('admin_job_run_summary')[0][0]);
      expect(read()).toContain(`gte("started_at",${JSON.stringify(since)})`);
      expect(line()).toBe('Only “Count post views”, in the last 24 hours. Show older runs too · Show every job');
      expect(views().map(([, href]) => href)).toEqual([
        `/admin/system?job=${JOB}&when=24h#runs`,
        `/admin/system?runs=failed&job=${JOB}&when=24h#runs`,
        `/admin/system?runs=all&job=${JOB}&when=24h#runs`,
        `/admin/system?runs=failed&job=${JOB}#runs`,
        '/admin/system?runs=failed#runs',
      ]);
    });

    it('are not mixed up with a list of every job, which says no day', async () => {
      render(await page({ runs: 'failed', when: '24h' }));
      expect(read().filter((call) => /^(eq\("job_name"|gte\()/.test(call))).toEqual([]);
      expect(line()).toBeUndefined();
    });
  });

  it('says that older runs may be missing once the list is full', async () => {
    const runs = (count: number) => ({ data: Array.from({ length: count }, (_, index) => run(`run-${index}`)) });
    database.answers.backend_job_runs = () => runs(59);
    const { rerender } = render(await page());
    expect(asked('backend_job_runs')[0]).toContain('limit(60)');
    expect(screen.queryByText(/There may be older ones/)).toBeNull();

    database.answers.backend_job_runs = () => runs(60);
    rerender(await page());
    expect(section('Recent runs').getByText('The latest 60. There may be older ones.')).toBeInTheDocument();
  });

  it('says what each run came to, how long it took and why it was skipped, in words', async () => {
    database.answers.backend_job_runs = () => ({
      data: [
        run('a'),
        run('b', { job_name: 'backend-alert-delivery', status: 'failed', duration_ms: 240, error_message: 'The alert could not be sent.' }),
        run('c', { job_name: 'generation-completions', status: 'skipped', skip_reason: 'already_running', duration_ms: 1100 }),
        run('d', { job_name: 'post-view-counts', status: 'skipped', skip_reason: null }),
        run('e', { job_name: 'search-embeddings', status: 'skipped', skip_reason: 'no_posts_pending_search_embedding' }),
        run('f', { job_name: 'retired-nightly-job', status: 'skipped', skip_reason: 'paused_by_hand' }),
        run('g', { job_name: 'workflow-run-steps', status: 'started', finished_at: null, duration_ms: null }),
      ],
    });
    render(await page({ runs: 'all' }));

    const cells = (title: string) => cellsOf(rowOf('Recent runs', title));
    expect(cells('Make previews and feed copies')).toEqual(['25 Dec 202610:00 IST', 'Make previews and feed copies', 'Succeeded', '12 s', '—']);
    expect(cells('Send alerts').slice(2)).toEqual(['Failed', 'Under 1 s', 'The alert could not be sent.']);
    expect(cells('Collect finished generations').slice(2)).toEqual(['SkippedThe last run was still going', '1 s', '—']);
    expect(cells('Count post views')[2]).toBe('SkippedNo reason was recorded');
    expect(cells('Read new posts for search')[2]).toBe('Nothing to do');
    expect(cells('retired-nightly-job')[2]).toBe('Skippedpaused by hand');
    expect(cells('Move workflows along').slice(2)).toEqual(['Started', '—', '—']);
  });

  it('sums up the day by job, in the order of the words, and does not call an idle job a warning', async () => {
    const day = (job_name: string, last_status: string, last_skip_reason: string | null, run_count: number, failure_count = 0) => ({
      job_name, last_status, last_skip_reason, last_run_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(), run_count, failure_count,
    });
    database.answers.admin_job_run_summary = () => ({
      data: [
        day('backend-alert-delivery', 'skipped', 'alert_delivery_not_configured', 48),
        day('feed-embeddings', 'skipped', 'no_posts_pending_embedding', 144),
        day('kie-account-balance', 'failed', null, 24, 3),
        day('media-upload-reclaim', 'succeeded', null, 1),
        day('workflow-run-steps', 'skipped', 'already_running', 140),
      ],
    });
    render(await page());

    const rows = section('Background jobs, 24 hours').getAllByRole('row').slice(1).map(cellsOf);
    expect(rows).toEqual([
      ['Clear unused uploadsmedia-upload-reclaim', 'Succeeded', '5m ago', '1', '0'],
      // Not idle: it never got its turn.
      ['Move workflows alongworkflow-run-steps', 'SkippedThe last run was still going', '5m ago', '140', '0'],
      ['Read new posts for the feedfeed-embeddings', 'Nothing to do', '5m ago', '144', '0'],
      ['Read the Kie balancekie-account-balance', 'Failed', '5m ago', '24', '3'],
      // It is skipped only while nobody has said where alerts go: calling that idle would read as "no alerts".
      ['Send alertsbackend-alert-delivery', 'Not set up', '5m ago', '48', '0'],
    ]);
    expect(cardOf('Jobs run 24h')).toHaveTextContent('Jobs run 24h357');
    expect(cardOf('Jobs failing')).toHaveTextContent('Jobs failing1');
    // The card opens the jobs it counts, and a job's count that job's own failures.
    expect(screen.getByRole('link', { name: /Jobs failing/ })).toHaveAttribute('href', '/admin/system#jobs');
    expect(screen.getByRole('heading', { name: 'Background jobs, 24 hours' }).closest('#jobs')).not.toBeNull();
    expect(section('Background jobs, 24 hours').getByRole('link', { name: '3' }))
      .toHaveAttribute('href', '/admin/system?runs=failed&job=kie-account-balance&when=24h#runs');
  });

  it('shows the jobs at work now, and no section when none is', async () => {
    const { rerender } = render(await page());
    expect(screen.queryByText('Running now')).toBeNull();

    database.answers.backend_job_locks = () => ({
      data: [{ name: 'generation-completions', updated_at: '2026-12-25T04:30:00.000Z', locked_until: '2026-12-25T04:44:00.000Z' }],
    });
    rerender(await page());
    expect(cellsOf(rowOf('Running now', 'Collect finished generations')))
      .toEqual(['Collect finished generations', '25 Dec 2026, 10:00 IST', '25 Dec 2026, 10:14 IST']);

    // The table holds a lock for each generation being checked too, and keeps a job's after it has run out.
    const [names, held] = asked('backend_job_locks')[0].slice(1);
    expect(names).toMatch(/^in\("name",\["account-deletion-resweeps",.*"workflow-run-steps"\]\)$/);
    expect(held).toMatch(/^gt\("locked_until",/);
  });
});

describe('a read of the System page that fails', () => {
  it.each([
    'backend_job_runs', 'admin_job_run_summary', 'backend_job_locks', 'admin_app_error_groups', 'mobile_client_errors',
    'generation_model_catalog_releases',
  ])('is an error page and not a quiet day: %s', async (source) => {
    database.answers[source] = () => ({ error: new Error(`${source} is down`), count: null });
    await expect(page()).rejects.toThrow(`${source} is down`);
  });

  it('is one too when the count of errors is missing without an error, as a missing table answers', async () => {
    database.answers.mobile_client_errors = () => ({ count: null });
    await expect(page()).rejects.toThrow('could not be counted');
  });
});

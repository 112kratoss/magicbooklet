/**
 * The prompt enhancer's scorecard: a fixed prompt set, every playbook in it, scored by code.
 *
 *   npm run eval:enhancer:scorecard -- --dry                    # what a run would ask and cost; calls nothing
 *   npm run eval:enhancer:scorecard                             # every case once, written by the enhancer's own writer
 *   npm run eval:enhancer:scorecard -- --only seedance          # the cases whose id or model holds the text
 *   npm run eval:enhancer:scorecard -- --writer gemini-3.6-flash,gpt-6.1-terra --repeat 3
 *   npm run eval:enhancer:scorecard -- --out /path/to/folder    # rows.jsonl and summary.md
 *
 * `scripts/ops/enhancer-eval.ts` is the small set a change is read by eye on. This is the wide
 * one: the same cases on every run, so two branches, two writers or two days can be compared,
 * and a failure of the provider is counted, not skipped.
 *
 * Each ask goes straight to Kie, once, with no second ask: the scorecard measures the writer's
 * endpoint itself, where the app hedges a slow or failed ask. It needs KIE_AI_API_KEY and
 * spends Kie balance on language-model calls only (`--dry` prints how many tokens a run would
 * send, and a run prints the credits Kie's answers report). It reaches Kie
 * and nothing else: no call goes through the app's provider wrapper, so nothing is recorded in
 * any database, and the Supabase config is dropped from the process before the first call.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  applyPromptEnhancementSafeguardsWithMetadata,
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  getPlannerResponseSchema,
} from '../../src/lib/prompt-enhancer';
import { getEnhancerPlaybookById } from '../../src/lib/prompt-enhancer-playbooks';
import { ENHANCER_PLAYBOOKS } from '../../src/lib/prompt-enhancer-playbooks';
import { SCORECARD_CASES } from './enhancer-scorecard-cases';
import { casesForEveryPlaybook, scoreAnswer, summarize, type ScorecardCase, type ScorecardRow } from './enhancer-scorecard-checks';

/** How long one ask may take: the enhancer's own longest budget. */
const ASK_TIMEOUT_MS = 45_000;

interface WriterAnswer {
  /** "ok", or how the ask failed. */
  status: string;
  text: string;
  /** Kie's own figure for the ask, where its answer carries one. */
  credits: number | null;
}

interface Writer {
  /** Kie's page for the model, the source of the request shape. */
  source: string;
  ask: (apiKey: string, systemPrompt: string, userPrompt: string, schema: Record<string, unknown> | null) => Promise<WriterAnswer>;
}

async function post(url: string, apiKey: string, body: unknown): Promise<{ status: string; data: unknown }> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
    });
  } catch (error) {
    return { status: (error as { name?: string } | null)?.name === 'TimeoutError' ? 'timeout' : 'error', data: null };
  }
  if (!response.ok) return { status: `http_${response.status}`, data: null };
  try {
    const data: unknown = await response.json();
    // Kie wraps some failures in an HTTP 200 whose body carries the real status.
    const code = (data as { code?: unknown } | null)?.code;
    return typeof code === 'number' && code !== 200 ? { status: `body_${code}`, data } : { status: 'ok', data };
  } catch {
    return { status: 'error', data: null };
  }
}

function creditsOf(data: unknown): number | null {
  const credits = (data as { credits_consumed?: unknown } | null)?.credits_consumed;
  return typeof credits === 'number' ? credits : null;
}

const WRITERS: Record<string, Writer> = {
  // The enhancer's own writer and request (src/lib/prompt-enhancer.ts, buildEnhancerRequestBody).
  'gemini-3.6-flash': {
    source: 'docs/model-api-references/gemini-3-flash.md',
    ask: async (apiKey, systemPrompt, userPrompt, schema) => {
      const { status, data } = await post('https://api.kie.ai/gemini-3-6-flash-openai/v1/chat/completions', apiKey, {
        messages: [
          { role: 'system', content: [{ type: 'text', text: systemPrompt }] },
          { role: 'user', content: [{ type: 'text', text: userPrompt }] },
        ],
        stream: false,
        include_thoughts: false,
        reasoning_effort: 'low',
        ...(schema ? { response_format: { type: 'json_schema', json_schema: { name: 'prompt_plan', schema } } } : {}),
      });
      const content = (data as { choices?: Array<{ message?: { content?: unknown } }> } | null)?.choices?.[0]?.message?.content;
      const text = typeof content === 'string' ? content.trim() : '';
      return { status: status === 'ok' && !text ? 'empty' : status, text, credits: creditsOf(data) };
    },
  },
  // Kie's Responses endpoint (docs.kie.ai/market/chat/gpt-6-1-terra, read 2026-12-14).
  'gpt-6.1-terra': {
    source: 'docs.kie.ai/market/chat/gpt-6-1-terra',
    ask: async (apiKey, systemPrompt, userPrompt, schema) => {
      const { status, data } = await post('https://api.kie.ai/codex/v1/responses', apiKey, {
        model: 'gpt-6-1-terra',
        stream: false,
        input: [
          { role: 'system', content: [{ type: 'input_text', text: systemPrompt }] },
          { role: 'user', content: [{ type: 'input_text', text: userPrompt }] },
        ],
        reasoning: { effort: 'none' },
        ...(schema ? { text: { format: { type: 'json_schema', name: 'prompt_plan', strict: true, schema } } } : {}),
      });
      // Read as the app reads this writer (readFallbackAnswer, on the branch that adds it): a
      // message's parts are one text, two messages are two lines, and an error object beside a
      // text is a failure. Once that reader is on main, this should call it.
      const output = (data as { output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }> } | null)?.output ?? [];
      const text = output
        .filter((item) => item.type === 'message')
        .map((item) => (item.content ?? []).map((part) => (part.type === 'output_text' ? part.text ?? '' : '')).join(''))
        .filter((message) => message.trim().length > 0)
        .join('\n')
        .trim();
      const answerStatus = (data as { status?: unknown } | null)?.status;
      const cutShort = typeof answerStatus === 'string' && answerStatus !== 'completed';
      const failed = typeof (data as { error?: unknown } | null)?.error === 'object' && (data as { error?: unknown }).error !== null;
      if (status === 'ok' && failed) return { status: 'error', text: '', credits: creditsOf(data) };
      return { status: status === 'ok' && (!text || cutShort) ? (cutShort ? 'incomplete' : 'empty') : status, text, credits: creditsOf(data) };
    },
  },
};

const DEFAULT_WRITER = 'gemini-3.6-flash';

function argument(name: string): string | null {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? '' : null;
}

/** Drops the Supabase config from this process, so nothing the scorecard imports can write a row anywhere. */
function runWithoutADatabase() {
  for (const name of ['SUPABASE_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']) {
    delete process.env[name];
  }
}

function profileOf(evalCase: ScorecardCase): string {
  const playbook = getEnhancerPlaybookById(evalCase.model);
  return playbook?.compilerProfile ?? `${evalCase.medium} (plain rewrite)`;
}

/** About four characters to a token, and a plan of some 350 tokens: what a dry run estimates with. */
const CHARACTERS_PER_TOKEN = 4;
const ESTIMATED_PLAN_TOKENS = 350;

function printDryRun(cases: ScorecardCase[], writers: string[], repeat: number) {
  const byProfile = new Map<string, number>();
  let inputTokens = 0;
  for (const evalCase of cases) {
    byProfile.set(profileOf(evalCase), (byProfile.get(profileOf(evalCase)) ?? 0) + 1);
    const system = buildEnhancerSystemPrompt(evalCase.medium, evalCase.model, evalCase.context, evalCase.prompt);
    inputTokens += Math.ceil((system.length + evalCase.prompt.length) / CHARACTERS_PER_TOKEN);
  }

  console.log(`${cases.length} cases, ${writers.length} writer(s), ${repeat} run(s) each: ${cases.length * writers.length * repeat} asks.`);
  for (const [profile, count] of [...byProfile].sort()) console.log(`  ${profile}: ${count}`);
  for (const name of writers) {
    console.log(`  ${name}: about ${Math.round(inputTokens * repeat / 1000)}k tokens in and ${Math.round(cases.length * ESTIMATED_PLAN_TOKENS * repeat / 1000)}k out, an estimate. Its price is on Kie's page for the model (${WRITERS[name].source}); a run prints the credits Kie reports.`);
  }
  console.log('Nothing was asked.');
}

async function main() {
  runWithoutADatabase();
  const only = (argument('--only') ?? '').toLowerCase();
  const repeat = Math.max(1, Number.parseInt(argument('--repeat') ?? '1', 10) || 1);
  const writers = (argument('--writer') ?? DEFAULT_WRITER).split(',').map((name) => name.trim()).filter(Boolean);
  const unknown = writers.filter((name) => !Object.hasOwn(WRITERS, name));
  if (unknown.length > 0) {
    throw new Error(`Unknown writer ${unknown.join(', ')}. Known: ${Object.keys(WRITERS).join(', ')}.`);
  }
  const everyCase = casesForEveryPlaybook(SCORECARD_CASES, ENHANCER_PLAYBOOKS, (model) => getEnhancerPlaybookById(model)?.modelId);
  const cases = only
    ? everyCase.filter((evalCase) => `${evalCase.id} ${evalCase.model}`.toLowerCase().includes(only))
    : everyCase;
  if (cases.length === 0) {
    throw new Error(`No case's id or model holds "${only}".`);
  }

  if (process.argv.includes('--dry')) {
    printDryRun(cases, writers, repeat);
    return;
  }

  const apiKey = process.env.KIE_AI_API_KEY;
  if (!apiKey) throw new Error('KIE_AI_API_KEY is not configured');

  const rows: ScorecardRow[] = [];
  const records: string[] = [];
  let credits = 0;
  for (const evalCase of cases) {
    const playbook = getEnhancerPlaybookById(evalCase.model);
    if (!playbook) throw new Error(`No playbook for ${evalCase.model} (case ${evalCase.id}).`);
    const systemPrompt = buildEnhancerSystemPrompt(evalCase.medium, evalCase.model, evalCase.context, evalCase.prompt);
    const schema = getPlannerResponseSchema(evalCase.model);
    const requiredPlanFields = (schema?.required as string[] | undefined) ?? [];

    for (const writer of writers) {
      for (let run = 1; run <= repeat; run += 1) {
        const startedAt = Date.now();
        const answer = await WRITERS[writer].ask(apiKey, systemPrompt, evalCase.prompt, schema);
        const latencyMs = Date.now() - startedAt;
        credits += answer.credits ?? 0;

        let prompt = '';
        let results: ScorecardRow['results'] = [];
        if (answer.status === 'ok') {
          const artifacts = buildPromptEnhancementArtifacts(evalCase.medium, evalCase.model, answer.text, evalCase.context, evalCase.prompt);
          // As the service does: the safeguards run on the compiled prompt before a creator sees
          // it. What the writer kept is read before them (`compiledPrompt`), since they put back
          // what it lost.
          prompt = applyPromptEnhancementSafeguardsWithMetadata(evalCase.prompt, artifacts.compiledPrompt, evalCase.context).enhancedPrompt;
          results = scoreAnswer(evalCase, playbook, { rawPlan: answer.text, prompt, compiledPrompt: artifacts.compiledPrompt }, requiredPlanFields);
        }
        const row: ScorecardRow = { caseId: evalCase.id, profile: profileOf(evalCase), writer, repeat: run, status: answer.status, latencyMs, results };
        rows.push(row);
        records.push(JSON.stringify({ ...row, model: evalCase.model, plan: answer.text, prompt }));

        const failed = results.filter((result) => !result.passed);
        console.log(`${answer.status === 'ok' && failed.length === 0 ? 'pass' : 'FAIL'}  ${evalCase.id}  ${writer}  ${(latencyMs / 1000).toFixed(1)}s${answer.status === 'ok' ? '' : `  ${answer.status}`}${failed.map((result) => `  ${result.check}${result.detail ? ` (${result.detail})` : ''}`).join('')}`);
      }
    }
  }

  const summary = summarize(rows);
  console.log(`\n${summary}`);
  if (credits > 0) console.log(`\nKie credits consumed, as its answers reported them: ${credits.toFixed(2)}.`);

  const out = argument('--out');
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, 'rows.jsonl'), `${records.join('\n')}\n`);
    writeFileSync(path.join(out, 'summary.md'), `${summary}\n`);
    console.log(`\nWritten to ${out}: rows.jsonl (every plan and prompt) and summary.md.`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

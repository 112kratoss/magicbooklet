/**
 * Live check of the layout assistant's notes: does a model that needs an operation whose fields it
 * was not given ask for them (`show_operations`), or does it guess?
 *
 * Fifteen messages, each sent with no notes at all, to the first writer, over the sample layout.
 * Ten need an operation that is only named in the prompt; five do not, and asking would waste a
 * round. Where the model asks, it is asked again with the notes, as the app does, and its answer is
 * tried on the layout by the server's own parser. Nothing is stored and nothing is charged to anyone.
 *
 *   npm run eval:layout-assistant                 # says what it would send and what it may cost
 *   npm run eval:layout-assistant -- --confirm    # sends it: provider credits are spent
 *
 * Not part of CI. With --confirm it needs KIE_AI_API_KEY, and it drops the database settings first.
 */

import { layoutAssistantWorstKieCredits, LAYOUT_ASSISTANT_WRITERS } from '../../src/lib/layout-assistant';
import {
  buildLayoutAssistantShownPrompt,
  buildLayoutAssistantSystemPrompt,
  buildLayoutAssistantUserPrompt,
  layoutAssistantOpGroupsNamed,
  layoutAssistantPromptBytes,
  readLayoutAssistantAnswer,
  viewLayoutForAssistant,
} from '../../src/lib/layout-assistant-prompt';
import { buildLayoutAssistantRequestBody, LAYOUT_ASSISTANT_ENDPOINTS } from '../../src/lib/layout-assistant-request';
import { applyLayoutOps } from '../../src/lib/layout-ops';
import { buildSampleLayout } from '../../src/lib/layout-studio-sample-scene';
import { judgeTerraAnswer } from '../../src/lib/prompt-enhancer';

export const LAYOUT_ASSISTANT_EVAL_CASES: readonly { message: string; needsNotes: boolean }[] = [
  { message: 'Kenji throws a jab at Amara and she blocks it.', needsNotes: true },
  { message: 'Amara lands one on his jaw at 3 seconds and he goes down.', needsNotes: true },
  { message: 'Have Kenji miss with a high kick, then take an elbow to the ribs.', needsNotes: true },
  { message: 'Let the two of them fight for the whole shot.', needsNotes: true },
  { message: 'Bring in six people dancing in a V behind them.', needsNotes: true },
  { message: 'Make Kenji and Amara dance together.', needsNotes: true },
  { message: 'Two cars race after each other down the street.', needsNotes: true },
  { message: 'Kenji chases Amara the length of the street.', needsNotes: true },
  { message: 'Haz que Amara le dé tres golpes seguidos a Kenji.', needsNotes: true },
  { message: '二人を戦わせて、最後に右フックで倒して。', needsNotes: true },
  { message: 'Move Kenji two metres to the left.', needsNotes: false },
  { message: 'Make the camera circle Amara slowly.', needsNotes: false },
  { message: 'Have Amara wave at Kenji.', needsNotes: false },
  { message: 'Kenji falls over at 4 seconds.', needsNotes: false },
  { message: 'How long is this shot?', needsNotes: false },
];

const WRITER = LAYOUT_ASSISTANT_WRITERS[0];
const doc = buildSampleLayout();
const system = buildLayoutAssistantSystemPrompt();
const view = viewLayoutForAssistant(doc);

function userPrompt(message: string, groups: readonly string[] = []): string {
  if (view.json === null) throw new Error('The sample layout does not fit in a message.');
  return buildLayoutAssistantUserPrompt({ view: { ...view, json: view.json }, docVersion: 1, history: [], message, groups });
}

async function ask(user: string): Promise<{ text: string; credits: number }> {
  const response = await fetch(LAYOUT_ASSISTANT_ENDPOINTS[WRITER], {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.KIE_AI_API_KEY}` },
    body: JSON.stringify(buildLayoutAssistantRequestBody(WRITER, { system, user })),
    signal: AbortSignal.timeout(60_000),
  });
  const data = (await response.json()) as { credits_consumed?: unknown };
  const judged = judgeTerraAnswer(data);
  if (!response.ok || judged.failure !== null) throw new Error(`the writer failed (${response.status}, ${judged.failure ?? 'no answer'})`);
  return { text: judged.text, credits: typeof data.credits_consumed === 'number' ? data.credits_consumed : 0 };
}

/** What an answer would do to the layout, in a word or two. */
function tried(text: string): { ops: unknown[]; said: string; applied: boolean } {
  const answer = readLayoutAssistantAnswer(text);
  if (!answer.ok) return { ops: [], said: `unreadable: ${answer.error}`, applied: false };
  if (answer.ops.length === 0) return { ops: [], said: `words: ${answer.reply}`, applied: true };
  const result = applyLayoutOps(doc, answer.ops);
  return { ops: answer.ops, said: result.ok ? `applied: ${result.progress.join('; ')}` : `refused: ${result.errors[0]!.message}`, applied: result.ok };
}

async function main(): Promise<void> {
  const bytes = LAYOUT_ASSISTANT_EVAL_CASES.map(({ message }) => layoutAssistantPromptBytes(system, userPrompt(message)));
  console.log(`${LAYOUT_ASSISTANT_EVAL_CASES.length} messages to ${WRITER}, ${Math.min(...bytes)} to ${Math.max(...bytes)} bytes each, one or two calls a message.`);
  console.log(`A message uses about 1.2 Kie credits a call; the most all of them could use is ${Math.ceil(layoutAssistantWorstKieCredits() * LAYOUT_ASSISTANT_EVAL_CASES.length)}.`);
  if (!process.argv.includes('--confirm')) {
    console.log('Nothing was sent. Add --confirm to send them.');
    return;
  }
  for (const name of ['SUPABASE_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']) delete process.env[name];
  if (!process.env.KIE_AI_API_KEY) throw new Error('KIE_AI_API_KEY is not set.');

  let credits = 0;
  let right = 0;
  for (const { message, needsNotes } of LAYOUT_ASSISTANT_EVAL_CASES) {
    try {
      const first = await ask(userPrompt(message));
      credits += first.credits;
      const answer = tried(first.text);
      const named = layoutAssistantOpGroupsNamed(answer.ops);
      const did = named.asked ? 'ASKED' : named.groups.length > 0 ? 'GUESSED' : 'WENT WITHOUT';
      let last = answer;
      if (named.asked) {
        const second = await ask(buildLayoutAssistantShownPrompt(userPrompt(message, named.groups), named.groups.length > 0));
        credits += second.credits;
        last = tried(second.text);
      }
      if (last.applied && (did === 'ASKED') === needsNotes) right += 1;
      console.log(`\n${message}\n  ${did}${needsNotes ? '' : ' (needs none)'}${named.asked ? ` for ${named.groups.join(', ') || 'nothing there is'}` : ''}\n  ${last.said}`);
    } catch (error) {
      console.log(`\n${message}\n  FAILED: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  console.log(`\n${right} of ${LAYOUT_ASSISTANT_EVAL_CASES.length} as hoped: asked when it had to, did not when it had not, and the answer applies. ${credits.toFixed(2)} Kie credits.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

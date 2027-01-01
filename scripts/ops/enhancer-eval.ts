/**
 * Live constraint-obedience eval for the prompt enhancer.
 *
 * Runs a small fixture set through the real provider (costs a few cents) and
 * checks each model's hard rules — verbatim preservation, budgets, dialect
 * markers, banned phrasing. Not part of CI: needs KIE_AI_API_KEY and spends
 * provider credits.
 *
 *   npm run eval:enhancer            # live run
 *   npm run eval:enhancer -- --dry   # print system prompts only, no provider calls
 *   npm run eval:enhancer -- --only seedance   # only the cases whose name or model contains the text
 *   npm run eval:enhancer -- --with-second-writer   # let a failed ask be answered by the second writer
 *
 * A case is judged as its playbook's result, so the plan has to come from one writer: the
 * enhancer's first, Terra since 2026-12-17. Its second writer is switched off here unless it is
 * asked for, and a case Terra does not answer is skipped, not answered by another model.
 *
 * It reaches Kie and nothing else. The enhancer's provider wrapper records each slow or failed
 * call in `provider_dependency_events` wherever a Supabase service config is in the environment,
 * and the `.env.local` this script is run with is often production's: on 2026-12-14 this eval's
 * slow calls turned production's backend health to "warning" and failed a release. So the
 * database config is dropped before the first call (`runWithoutADatabase`).
 */

import {
  applyPromptEnhancementSafeguardsWithMetadata,
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  callPromptEnhancer,
  getPlannerResponseSchema,
  PROMPT_ENHANCER_DEFAULT_DEADLINE_MS,
  PROMPT_ENHANCER_MAX_DEADLINE_MS,
  type EnhancerContext,
  type Medium,
} from '../../src/lib/prompt-enhancer';
import { getEnhancerPlaybookById } from '../../src/lib/prompt-enhancer-playbooks';

interface EvalCase {
  name: string;
  medium: Medium;
  selectedModel: string;
  prompt: string;
  context?: EnhancerContext;
  checks: Array<{
    label: string;
    severity: 'fail' | 'warn';
    test: (compiledPrompt: string) => boolean;
  }>;
}

/** A sectioned brief's shot windows ("0-1.5s:", "1.5-4s:"), in order. */
function briefWindows(prompt: string): Array<[number, number]> {
  return [...prompt.matchAll(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)s: /gm)].map((match) => [Number(match[1]), Number(match[2])]);
}

/** A sectioned brief's SHOTS section alone, so a check reads the shots and not the rules around them. */
function shotsOf(prompt: string): string {
  return prompt.split(/^SHOTS:$/m)[1]?.split(/\n\n[A-Z][A-Z ]+:\n/)[0] ?? '';
}

/** Windows that start at 0, each where the last ended, and end on the clip's length. */
function briefWindowsCover(prompt: string, seconds: number): boolean {
  const windows = briefWindows(prompt);
  return windows.length > 0
    && windows[0][0] === 0
    && windows.every(([start, end], index) => end > start && (index === 0 || start === windows[index - 1][1]))
    && windows[windows.length - 1][1] === seconds;
}

const CASES: EvalCase[] = [
  {
    name: 'veo dialogue without quotes',
    medium: 'video',
    selectedModel: 'veo-3.1',
    prompt: 'creator says "this serum changed my skin" while holding the bottle',
    context: { duration: 8, sound: true },
    checks: [
      {
        label: 'no straight-quoted dialogue in output',
        severity: 'fail',
        test: (prompt) => !/"[^"]{4,}"/.test(prompt),
      },
      {
        label: 'audio scripted (SFX/Ambient/no music)',
        severity: 'warn',
        test: (prompt) => /ambient|sfx|no music|audio/i.test(prompt),
      },
      {
        label: 'spoken line preserved',
        severity: 'fail',
        test: (prompt) => /serum changed my skin/i.test(prompt),
      },
    ],
  },
  {
    name: 'hailuo bracket camera, no frame re-description',
    medium: 'video',
    selectedModel: 'hailuo-2.3',
    prompt: 'she slowly turns her head and smiles, camera pushes in',
    context: { duration: 6, hasStartImage: true },
    checks: [
      {
        label: 'uses a MiniMax bracket command',
        severity: 'warn',
        test: (prompt) => /\[(push in|pull out|pan |tilt |truck |zoom |static shot|tracking shot|pedestal )/i.test(prompt),
      },
      {
        label: 'no speech lines (silent route)',
        severity: 'fail',
        test: (prompt) => !/says?:|"[^"]{4,}"/i.test(prompt),
      },
    ],
  },
  {
    name: 'z-image hard character cap',
    medium: 'image',
    selectedModel: 'z-image',
    prompt: 'an elaborate renaissance banquet hall filled with musicians, dancers, candles, tapestries, golden goblets, hunting dogs, a roaring fireplace and a king toasting his court',
    checks: [
      {
        label: 'stays under 1,000 characters',
        severity: 'fail',
        test: (prompt) => prompt.length <= 1000,
      },
      {
        label: 'names the medium up front',
        severity: 'warn',
        test: (prompt) => /^(a |an )?(photo|photorealistic|film still|illustration|painting|render)/i.test(prompt),
      },
    ],
  },
  {
    name: 'gpt-image-2 labeled brief with constraints',
    medium: 'image',
    selectedModel: 'gpt-image-2',
    prompt: 'poster of our serum with the headline "GLOW FASTER"',
    context: { creativeIntent: 'ugc-ad' },
    checks: [
      {
        label: 'exact headline preserved verbatim',
        severity: 'fail',
        test: (prompt) => prompt.includes('GLOW FASTER'),
      },
      {
        label: 'labeled sections present',
        severity: 'warn',
        test: (prompt) => /subject:/i.test(prompt) && /constraints:/i.test(prompt),
      },
    ],
  },
  {
    name: 'kling element handles preserved',
    medium: 'video',
    selectedModel: 'kling-3.0-video',
    prompt: '@hero lifts @serum and smiles at the camera',
    context: {
      duration: 5,
      sound: false,
      elementReferences: [
        { handle: '@hero', displayName: 'Creator' },
        { handle: '@serum', displayName: 'Serum bottle' },
      ],
    },
    checks: [
      {
        label: '@handles survive enhancement',
        severity: 'fail',
        test: (prompt) => prompt.includes('@hero') && prompt.includes('@serum'),
      },
    ],
  },
  {
    name: 'motion transfer strips choreography',
    medium: 'motion',
    selectedModel: 'kling-3.0',
    prompt: 'make her dance energetically on a rooftop at sunset',
    context: { hasReferenceVideo: true, characterOrientation: 'video' },
    checks: [
      {
        label: 'no dance/choreography direction in output',
        severity: 'fail',
        test: (prompt) => !/\bdanc\w*/i.test(prompt),
      },
      {
        label: 'keeps the rooftop sunset environment',
        severity: 'warn',
        test: (prompt) => /rooftop|sunset/i.test(prompt),
      },
    ],
  },
  {
    name: 'tts normalization expands symbols',
    medium: 'audio',
    selectedModel: 'text-to-speech-turbo-2-5',
    prompt: 'Our serum is $4.99 this week. Visit glow.com/deal before Dec. 5!',
    checks: [
      {
        label: 'no raw currency/domain symbols left',
        severity: 'fail',
        test: (prompt) => !/\$\d|\.com\//.test(prompt),
      },
      {
        label: 'no stage directions added',
        severity: 'fail',
        test: (prompt) => !/\b(she|he|they) (said|says)\b|excitedly|angrily/i.test(prompt),
      },
    ],
  },
  // An edit of an attached picture: name the change, keep the rest, and do not write a new scene.
  {
    name: 'image edit: one change on nano banana',
    medium: 'image',
    selectedModel: 'nano-banana-2',
    prompt: 'make her jacket red',
    context: { referenceImageCount: 1 },
    checks: [
      { label: 'names the change', severity: 'fail', test: (prompt) => /jacket/i.test(prompt) && /\bred\b/i.test(prompt) },
      { label: 'ends on what stays the same', severity: 'fail', test: (prompt) => /keep|unchanged|same|preserve/i.test(prompt) },
      { label: 'an edit, not a new scene (70 words at most)', severity: 'fail', test: (prompt) => prompt.split(/\s+/).length <= 70 },
      { label: 'names the provided image', severity: 'warn', test: (prompt) => /provided image|image 1|the image|the photo/i.test(prompt) },
    ],
  },
  {
    name: 'image edit: removal on gpt image',
    medium: 'image',
    selectedModel: 'gpt-image-2',
    prompt: 'remove the people in the background',
    context: { referenceImageCount: 1 },
    checks: [
      { label: 'names the change', severity: 'fail', test: (prompt) => /remov/i.test(prompt) && /people|background/i.test(prompt) },
      { label: 'says what stays the same', severity: 'fail', test: (prompt) => /keep|unchanged|same|preserve/i.test(prompt) },
      { label: 'an edit, not a new scene (90 words at most)', severity: 'fail', test: (prompt) => prompt.split(/\s+/).length <= 90 },
    ],
  },
  {
    name: 'image edit: combine two named pictures',
    medium: 'image',
    selectedModel: 'nano-banana-2',
    prompt: 'put @dress on @model, same pose',
    context: {
      referenceImageCount: 2,
      elementReferences: [
        { handle: '@model', displayName: 'Model photo' },
        { handle: '@dress', displayName: 'Dress photo' },
      ],
    },
    checks: [
      { label: '@handles survive', severity: 'fail', test: (prompt) => prompt.includes('@dress') && prompt.includes('@model') },
      { label: 'keeps the pose', severity: 'fail', test: (prompt) => /pose/i.test(prompt) },
      { label: 'not a new scene (90 words at most)', severity: 'warn', test: (prompt) => prompt.split(/\s+/).length <= 90 },
    ],
  },
  {
    name: 'image edit: a new scene around a reference is still a full prompt',
    medium: 'image',
    selectedModel: 'nano-banana-2',
    prompt: 'this bottle on a beach at sunset, product ad',
    context: { referenceImageCount: 1 },
    checks: [
      { label: 'describes the scene', severity: 'fail', test: (prompt) => /beach/i.test(prompt) && /sunset/i.test(prompt) },
      { label: 'holds the bottle to the reference', severity: 'warn', test: (prompt) => /bottle/i.test(prompt) && /preserve|keep|same|exact/i.test(prompt) },
    ],
  },
  {
    name: 'image create: a scene reads as sentences, each label once',
    medium: 'image',
    selectedModel: 'nano-banana-2',
    prompt: 'a cozy reading nook by a rainy window, warm lamp light',
    checks: [
      { label: 'no label written twice', severity: 'fail', test: (prompt) => !/Preserve Preserve|Keep Keep|Keep (Do not|No )|\bin (A|An|The) /.test(prompt) },
      { label: 'no made-up file name', severity: 'fail', test: (prompt) => !/input_file|image_\d|\.png/i.test(prompt) },
      { label: 'no sentence spliced to the next with a comma', severity: 'warn', test: (prompt) => !/, (A|An|The) [a-z]+ [a-z]+ [a-z]+ [a-z]+ [a-z]+/.test(prompt) },
    ],
  },
  // What Enhance writes about sound follows what the run does with sound (2026-12-14):
  // Kling 3.0 Turbo always returns an audio track, and Seedance 2's sound is a switch.
  {
    name: 'kling turbo keeps the spoken line',
    medium: 'video',
    selectedModel: 'kling-3.0-turbo',
    prompt: 'a barista hands over a coffee and says "here you go, enjoy" with a smile',
    context: { duration: 5 },
    checks: [
      {
        label: 'spoken line preserved',
        severity: 'fail',
        test: (prompt) => /here you go, enjoy/i.test(prompt),
      },
      {
        label: 'speech is not turned into mouthing or silence',
        severity: 'fail',
        test: (prompt) => !/mouths? the words|silent(ly)?\b|without sound/i.test(prompt),
      },
      {
        label: 'sound is written (ambience, effect or no music)',
        severity: 'warn',
        test: (prompt) => /audio|ambien|sound|no music/i.test(prompt),
      },
    ],
  },
  {
    name: 'seedance sound off writes nothing about sound',
    medium: 'video',
    selectedModel: 'seedance-2',
    prompt: 'a barista hands a coffee across the counter in a busy morning cafe',
    context: { duration: 5, sound: false },
    checks: [
      {
        label: 'no audio, music or dialogue line in a silent run',
        severity: 'fail',
        test: (prompt) => !/\baudio\b|\bBGM\b|\bmusic\b|room tone|sound effect|\bsays?\b/i.test(prompt),
      },
      {
        label: 'keeps the action',
        severity: 'fail',
        test: (prompt) => /barista/i.test(prompt) && /coffee|cup/i.test(prompt),
      },
    ],
  },
  {
    name: 'seedance sound on scripts the sound',
    medium: 'video',
    selectedModel: 'seedance-2',
    prompt: 'a barista hands a coffee across the counter and says "here you go"',
    context: { duration: 5, sound: true },
    checks: [
      {
        label: 'spoken line preserved',
        severity: 'fail',
        test: (prompt) => /here you go/i.test(prompt),
      },
      {
        label: 'audio cues written',
        severity: 'fail',
        test: (prompt) => /audio cues:/i.test(prompt),
      },
    ],
  },
  {
    name: 'seedance 2.5 sound off has no audio line',
    medium: 'video',
    selectedModel: 'seedance-2-5',
    prompt: 'a product reveal: a hand lifts a perfume bottle out of silk fabric, then turns it to the light',
    context: { duration: 10, sound: false },
    checks: [
      {
        label: 'no audio line in a silent run',
        severity: 'fail',
        test: (prompt) => !/^audio:/im.test(prompt) && !/\bBGM\b|\bmusic\b/i.test(prompt),
      },
      {
        // ByteDance's shot list since 2026-12-16 ("Shot 1 (0-5s):"); a clip of one beat has none.
        label: 'shot list written',
        severity: 'warn',
        test: (prompt) => /^Shot \d+ \(\d+-\d+s\):/m.test(prompt),
      },
    ],
  },
  // Kling 4.5 Preview's sectioned brief (kling-4-5-preview.md "Prompting"): headed sections, shots
  // that each run their own seconds, the creator's spoken line quoted once, a closing line of what
  // to leave out, and with a frame pair only what moves.
  {
    name: 'kling 4.5 preview: sectioned brief, quoted line, leave-out line',
    medium: 'video',
    selectedModel: 'kling-4.5-preview',
    prompt: 'a street noodle chef at night pulls fresh noodles, tosses them into a bowl and tells the camera "best in the city", no background music',
    context: { duration: 15 },
    checks: [
      {
        label: 'brief sections written',
        severity: 'fail',
        test: (prompt) => /^SCENE:$/m.test(prompt) && /^SHOTS:$/m.test(prompt),
      },
      {
        label: 'shot windows start at 0 and end on the clip',
        severity: 'fail',
        test: (prompt) => briefWindowsCover(prompt, 15),
      },
      {
        label: 'the spoken line once, in quotes',
        severity: 'fail',
        test: (prompt) => (prompt.match(/best in the city/gi) ?? []).length === 1,
      },
      {
        label: 'no music kept as the creator asked',
        severity: 'fail',
        test: (prompt) => /no (?:background )?music/i.test(prompt),
      },
      {
        label: 'no length, shape or resolution written into the text',
        severity: 'warn',
        test: (prompt) => !/\b(?:15[- ]second|1080p|480p|9:16|16:9|vertical video)\b/i.test(prompt),
      },
    ],
  },
  {
    name: 'kling 4.5 preview: frame pair writes only the path between',
    medium: 'video',
    selectedModel: 'kling-4.5-preview',
    prompt: 'the chef lowers the noodles into the bowl and the scene turns into the poster',
    context: { duration: 5, hasStartImage: true, hasEndImage: true },
    checks: [
      {
        label: 'shot windows start at 0 and end on the clip',
        severity: 'fail',
        test: (prompt) => briefWindowsCover(prompt, 5),
      },
      {
        // Neither frame is attached here, so nothing says what they show.
        label: 'no place or light made up for frames the writer cannot see',
        severity: 'warn',
        test: (prompt) => !/^(?:LOCATION|LIGHTING):$/m.test(prompt),
      },
      {
        label: 'stays short for a 5-second frame pair',
        severity: 'warn',
        test: (prompt) => prompt.split(/\s+/).length <= 360,
      },
    ],
  },
  {
    // A long clip from a short prompt: the brief fills its sections, and the shots run as long as
    // the story needs, not one beat per 3 to 5 seconds of equal length.
    name: 'kling 4.5 preview: long anime short fills the brief with uneven shots',
    medium: 'video',
    selectedModel: 'kling-4.5-preview',
    prompt: 'a 35 second 2D anime short: a small robot gardener on a rooftop greenhouse saves a seedling from a sudden hailstorm by dragging a tarp over it, a crow pulls the other corner, the storm passes and the seedling opens one leaf. No dialogue, a gentle piano score',
    context: { duration: 35 },
    checks: [
      {
        label: 'characters, shots and constraints written',
        severity: 'fail',
        test: (prompt) => /^CHARACTERS:$/m.test(prompt) && /^SHOTS:$/m.test(prompt) && /^CONSTRAINTS:$/m.test(prompt),
      },
      {
        label: 'shot windows start at 0 and end on the clip',
        severity: 'fail',
        test: (prompt) => briefWindowsCover(prompt, 35),
      },
      {
        label: 'six shots or more, not all of one length',
        severity: 'warn',
        test: (prompt) => {
          const lengths = briefWindows(prompt).map(([start, end]) => end - start);
          return lengths.length >= 6 && new Set(lengths).size > 1;
        },
      },
      {
        // A line anywhere in the brief, under AUDIO too, after a speaker's colon or a verb of
        // speech; words drawn on the picture ('a sign reading "OPEN"') are not speech.
        label: 'nobody speaks',
        severity: 'fail',
        test: (prompt) => !/(?:\b(?:says?|said|shouts?|yells?|whispers?|calls?|asks?|replies|murmurs?|sings?)\b[^".\n]{0,40}|:\s*)"[^"]{3,}"/i.test(prompt),
      },
      {
        label: 'a long brief for a long clip',
        severity: 'warn',
        test: (prompt) => prompt.split(/\s+/).length >= 450,
      },
    ],
  },
  // An action brief by the craft of the anime fights the owner pointed at (2026-12-17; archive/
  // kling-4-5-action-craft-2026-12-17): a story whose upper hand changes, hits that land and are
  // felt, quiet beats between bursts, close-ups and overhead views among the moving shots, and the
  // techniques called in the language asked for.
  {
    name: 'kling 4.5 preview: long anime duel is choreographed like a fight scene',
    medium: 'video',
    selectedModel: 'kling-4.5-preview',
    prompt: 'a 45 second 2D anime sword duel at night in a rain-soaked bamboo forest between a one-eyed old ronin with a huge cleaver blade and a young kunoichi with twin chain sickles and wind powers. Both call out their attack names in Japanese. Make it action packed with fluid camera work',
    context: { duration: 45 },
    checks: [
      {
        label: 'characters, shots and constraints written',
        severity: 'fail',
        test: (prompt) => /^CHARACTERS:$/m.test(prompt) && /^SHOTS:$/m.test(prompt) && /^CONSTRAINTS:$/m.test(prompt),
      },
      {
        label: 'shot windows start at 0 and end on the clip',
        severity: 'fail',
        test: (prompt) => briefWindowsCover(prompt, 45),
      },
      {
        label: 'sixteen shots or more, flashes and held shots both',
        severity: 'warn',
        test: (prompt) => {
          const lengths = briefWindows(prompt).map(([start, end]) => end - start);
          return lengths.length >= 16 && lengths.some((seconds) => seconds <= 0.6) && lengths.some((seconds) => seconds >= 3);
        },
      },
      {
        label: 'close-ups between the moving shots',
        severity: 'warn',
        test: (prompt) => (shotsOf(prompt).match(/close-up/gi) ?? []).length >= 2,
      },
      {
        label: 'a view from straight above',
        severity: 'warn',
        test: (prompt) => /\b(?:overhead|top-down|straight down|bird['’]s-eye)\b/i.test(shotsOf(prompt)),
      },
      {
        label: 'a hit lands and is felt',
        severity: 'warn',
        test: (prompt) => /\b(?:thrown|throws|knock(?:s|ed)?|hurl(?:s|ed)?|slam(?:s|med)?|crash(?:es|ed|ing)?(?!-zoom)|skid(?:s|ded|ding)?|tumbl(?:es|ed|ing)|stagger(?:s|ed|ing)?|launch(?:es|ed))\b/i.test(shotsOf(prompt)),
      },
      {
        label: 'a quiet beat among the action',
        severity: 'warn',
        // Not "still" or "holds", which the camera rules ask of the camera itself (review of #1110).
        test: (prompt) => /\b(?:silence|silent|stillness|motionless|frozen|quiet|pauses?)\b/i.test(shotsOf(prompt)),
      },
      {
        // Kanji in a name or a technique is misread aloud.
        label: 'techniques called in Japanese, in kana',
        severity: 'warn',
        test: (prompt) => /"[^"\n]*[぀-ヿ][^"\n]*"/.test(shotsOf(prompt)) && !/"[^"\n]*[一-龯][^"\n]*"/.test(shotsOf(prompt)),
      },
    ],
  },
  // Seedance 2 Mini (the default video model until 2026-12-30) and Kling 3.0 Video by their vendors' guides and
  // Kie's limits (2026-12-14): no label of the planner's own, the creator's exclusions kept, a
  // start frame not described back, a shot inside the 500 characters Kie takes for one.
  {
    name: 'seedance mini: one clip, no shot label, closed on the guide\'s exclusions',
    medium: 'video',
    selectedModel: 'seedance-2-mini',
    prompt: 'a barista hands a coffee across the counter and says "here you go"',
    context: { duration: 5, sound: true },
    checks: [
      { label: 'no "Shot N" label in a single clip', severity: 'fail', test: (prompt) => !/\bShot \d/.test(prompt) },
      { label: 'closes on no subtitles, no watermark', severity: 'fail', test: (prompt) => /No subtitles, no watermark\.$/.test(prompt) },
      { label: 'spoken line preserved, once', severity: 'fail', test: (prompt) => (prompt.match(/here you go/gi) ?? []).length === 1 },
    ],
  },
  {
    name: 'seedance mini: a start frame is not described back',
    medium: 'video',
    selectedModel: 'seedance-2-mini',
    prompt: 'make it move, she turns to the camera and waves',
    context: { duration: 5, sound: false, hasStartImage: true },
    checks: [
      { label: 'the action is written', severity: 'fail', test: (prompt) => /wave/i.test(prompt) },
      { label: 'nothing is "as pictured"', severity: 'warn', test: (prompt) => !/as pictured|(?:starting|initial|start) frame|in the frame/i.test(prompt) },
    ],
  },
  {
    name: 'kling 3: the creator\'s exclusions stay',
    medium: 'video',
    selectedModel: 'kling-3.0-video',
    prompt: 'a runner ties her shoes on a track at sunrise, no text on screen, no logos',
    context: { duration: 5, sound: false },
    checks: [
      { label: 'no text on screen is said', severity: 'fail', test: (prompt) => /\bno (?:on-screen )?text\b/i.test(prompt) },
      { label: 'no logos is said', severity: 'fail', test: (prompt) => /\bno logos?\b/i.test(prompt) },
    ],
  },
  {
    name: 'kling 3: a shot of a multi-shot run fits the 500 characters Kie takes',
    medium: 'video',
    selectedModel: 'kling-3.0-video',
    prompt: 'a waiter in a black vest carries the pasta bowl out of the kitchen and says "table four"',
    context: { duration: 5, sound: true, isMultiShot: true, shotCount: 3, shotIndex: 1 },
    checks: [
      { label: '500 characters at most', severity: 'fail', test: (prompt) => prompt.length <= 500 },
      { label: 'spoken line preserved', severity: 'fail', test: (prompt) => /table four/i.test(prompt) },
      { label: 'does not cut to a shot it is not sent with', severity: 'fail', test: (prompt) => !/cut to shot/i.test(prompt) },
    ],
  },
  {
    name: 'kling 3: sound on writes the sound of the scene',
    medium: 'video',
    selectedModel: 'kling-3.0-video',
    prompt: 'a barista in a cafe steams milk and says "almost ready"',
    context: { duration: 5, sound: true },
    checks: [
      { label: 'spoken line preserved, once', severity: 'fail', test: (prompt) => (prompt.match(/almost ready/gi) ?? []).length === 1 },
      { label: 'the scene\'s sound is written', severity: 'warn', test: (prompt) => /hiss|steam(?:ing)? sound|hum|murmur|chatter|clink|sound/i.test(prompt) },
    ],
  },
  // HappyWan, Wan 3.0 and MiniMax H3 in the grammar of their own guides (2026-12-14).
  {
    name: 'happywan: a 10 s clip is numbered shots, speech in corner brackets',
    medium: 'video',
    selectedModel: 'happywan',
    prompt: 'a baker opens her shop at dawn and says "morning, everyone", warm, no subtitles',
    context: { duration: 10, sound: true },
    checks: [
      { label: 'numbered shots with their seconds', severity: 'fail', test: (prompt) => /^Shot 1 \(0-\d+s\):/m.test(prompt) && /^Shot 2 \(\d+-\d+s\):/m.test(prompt) },
      { label: 'the line once, in corner brackets', severity: 'fail', test: (prompt) => (prompt.match(/morning, everyone/gi) ?? []).length === 1 && /「morning, everyone\.?」/i.test(prompt) },
      { label: 'the creator\'s exclusion closes the prompt', severity: 'fail', test: (prompt) => /No subtitles[^\n]*\.$/.test(prompt) },
      { label: 'effects in braces', severity: 'warn', test: (prompt) => /\{[^}]+\}/.test(prompt) },
    ],
  },
  {
    name: 'happywan: a 5 s clip is one paragraph',
    medium: 'video',
    selectedModel: 'happywan',
    prompt: 'a knight on a cliff at sunset, epic',
    context: { duration: 5, sound: false },
    checks: [
      { label: 'no shot label and one paragraph', severity: 'fail', test: (prompt) => !/Shot \d/.test(prompt) && !prompt.includes('\n') },
      { label: 'nothing about sound in a silent run', severity: 'fail', test: (prompt) => !/\{[^}]+\}|\bmusic\b|\baudio\b/i.test(prompt) },
    ],
  },
  {
    name: 'wan 3.0: two speakers, each line in its shot',
    medium: 'video',
    selectedModel: 'wan-3.0',
    prompt: 'a chat in a cafe: she laughs and says "I almost missed the train", he grins and replies "you always do"',
    context: { duration: 8, sound: true },
    checks: [
      { label: 'shots labelled Shot N [a-bs]', severity: 'fail', test: (prompt) => /^Shot 1 \[0-\d+s\]/m.test(prompt) },
      { label: 'each line once', severity: 'fail', test: (prompt) => (prompt.match(/almost missed the train/gi) ?? []).length === 1 && (prompt.match(/you always do/gi) ?? []).length === 1 },
      { label: 'lip sync asked for', severity: 'warn', test: (prompt) => /Lip sync\./.test(prompt) },
    ],
  },
  {
    name: 'wan 3.0: one take with sound, the creator wants no speech',
    medium: 'video',
    selectedModel: 'wan-3.0',
    prompt: 'a lone knight stands on a windswept cliff at sunset, one continuous shot, no dialogue',
    context: { duration: 5, sound: true },
    checks: [
      { label: 'opens on Generate single shot', severity: 'fail', test: (prompt) => prompt.startsWith('Generate single shot.') },
      { label: 'rules dialogue out, once', severity: 'fail', test: (prompt) => (prompt.match(/no dialogue/gi) ?? []).length === 1 },
    ],
  },
  {
    name: 'minimax h3: the three fields, the line in its dialogue mark',
    medium: 'video',
    selectedModel: 'minimax-h3',
    prompt: 'a baker opens her shop at sunrise and says "first batch of the day"',
    context: { duration: 6 },
    checks: [
      { label: 'the three fields in order', severity: 'fail', test: (prompt) => /^integrated_multimodal_description: \[Shot 1\] [\s\S]+\n\noverall_soundscape: [\s\S]+\n\nnon_diegetic_music: /.test(prompt) },
      { label: 'the line once, in the dialogue mark with its language', severity: 'fail', test: (prompt) => (prompt.match(/first batch of the day/gi) ?? []).length === 1 && /<d>\[English\] first batch of the day\.?<\/d>/i.test(prompt) },
      { label: 'a speaker id', severity: 'warn', test: (prompt) => /\(S1\)/.test(prompt) },
      { label: 'no time ranges and no Audio: line', severity: 'fail', test: (prompt) => !/\d+-\d+s:|^Audio:/m.test(prompt) },
    ],
  },
];

/** Drops the Supabase config from this process, so no call of the eval can write a row anywhere. */
function runWithoutADatabase() {
  for (const name of ['SUPABASE_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']) {
    delete process.env[name];
  }
}

async function main() {
  runWithoutADatabase();
  if (!process.argv.includes('--with-second-writer')) {
    process.env.PROMPT_ENHANCER_FALLBACK_DISABLED = '1';
  }
  const dryRun = process.argv.includes('--dry');
  const onlyIndex = process.argv.indexOf('--only');
  const only = onlyIndex >= 0 ? (process.argv[onlyIndex + 1] ?? '').toLowerCase() : '';
  const cases = only
    ? CASES.filter((evalCase) => `${evalCase.name} ${evalCase.selectedModel}`.toLowerCase().includes(only))
    : CASES;
  let hardFailures = 0;
  let warnings = 0;

  for (const evalCase of cases) {
    const systemPrompt = buildEnhancerSystemPrompt(
      evalCase.medium,
      evalCase.selectedModel,
      evalCase.context,
      evalCase.prompt
    );

    console.log(`\n=== ${evalCase.name} (${evalCase.selectedModel}) ===`);

    if (dryRun) {
      console.log(`[dry] system prompt: ${systemPrompt.length} chars`);
      continue;
    }

    const responseSchema = getPlannerResponseSchema(evalCase.selectedModel);
    // How long the writer took, against the default deadline a creator's Enhance is given.
    const askedAtMs = Date.now();
    let result;
    // No caller is waiting on an eval run, so Kie gets the whole budget.
    try {
      result = await callPromptEnhancer(systemPrompt, evalCase.prompt, {
        ...(responseSchema ? { responseSchema } : {}),
        deadlineMs: PROMPT_ENHANCER_MAX_DEADLINE_MS,
      });
    } catch {
      // One retry — Kie intermittently 524s; a second attempt usually lands.
      try {
        result = await callPromptEnhancer(systemPrompt, evalCase.prompt, {
          ...(responseSchema ? { responseSchema } : {}),
          deadlineMs: PROMPT_ENHANCER_MAX_DEADLINE_MS,
        });
      } catch (secondError) {
        warnings += 1;
        console.log(`⚠ provider error, case skipped: ${String(secondError)}`);
        continue;
      }
    }
    const artifacts = buildPromptEnhancementArtifacts(
      evalCase.medium,
      evalCase.selectedModel,
      result.enhancedPrompt,
      evalCase.context,
      evalCase.prompt
    );
    // Mirror the service: safeguards run on the compiled prompt before it is
    // returned to the user, so the checks must see the post-safeguard text.
    const safeguarded = applyPromptEnhancementSafeguardsWithMetadata(
      evalCase.prompt,
      artifacts.compiledPrompt,
      evalCase.context,
      evalCase.selectedModel
    );
    const finalPrompt = safeguarded.enhancedPrompt;

    const playbook = getEnhancerPlaybookById(evalCase.selectedModel);
    const words = finalPrompt.split(/\s+/).length;
    const safeguardNote = safeguarded.appliedSafeguards.length > 0
      ? `, safeguards: ${safeguarded.appliedSafeguards.map((safeguard) => safeguard.code).join('+')}`
      : '';
    const answeredInS = (Date.now() - askedAtMs) / 1000;
    console.log(`compiled (${words} words, ${finalPrompt.length} chars, agent ${artifacts.agentId}${safeguardNote}, answered in ${answeredInS.toFixed(1)}s):`);
    // The web and the app state a 70 s wait, which gives Kie the whole budget; a caller that states
    // none (an app from before the header) is given the default.
    if (answeredInS * 1000 > PROMPT_ENHANCER_MAX_DEADLINE_MS) {
      warnings += 1;
      console.log(`⚠ slower than the ${PROMPT_ENHANCER_MAX_DEADLINE_MS / 1000}s budget the web and the app are given`);
    } else if (answeredInS * 1000 > PROMPT_ENHANCER_DEFAULT_DEADLINE_MS) {
      console.log(`(longer than the ${PROMPT_ENHANCER_DEFAULT_DEADLINE_MS / 1000}s a caller that states no wait is given)`);
    }
    console.log(finalPrompt);

    // The planner's target for this clip's length where the playbook has one, as it was told it.
    const duration = evalCase.context?.duration;
    const maxWords = (typeof duration === 'number'
      ? playbook?.budget.wordsBySeconds?.find(([seconds]) => duration <= seconds)?.[2]
      : undefined) ?? playbook?.budget.targetWords[1];
    if (maxWords !== undefined && words > maxWords * 1.6) {
      warnings += 1;
      console.log(`⚠ over word budget target (${words} > ${maxWords})`);
    }

    for (const check of evalCase.checks) {
      const passed = check.test(finalPrompt);
      if (passed) {
        console.log(`✓ ${check.label}`);
      } else if (check.severity === 'fail') {
        hardFailures += 1;
        console.log(`✗ FAIL ${check.label}`);
      } else {
        warnings += 1;
        console.log(`⚠ ${check.label}`);
      }
    }
  }

  if (!dryRun) {
    console.log(`\n${hardFailures} hard failure(s), ${warnings} warning(s) across ${cases.length} cases.`);
    if (hardFailures > 0) {
      process.exitCode = 1;
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

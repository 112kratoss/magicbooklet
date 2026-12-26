/**
 * Per-model prompt-enhancement playbooks.
 *
 * One entry per prompt grammar. Content is sourced from the 2026-08-24 deep
 * research pass (official prompting guides first, Kie endpoint specs second,
 * labeled community consensus third) — see
 * docs/research/prompt-enhancer-playbooks-2026-08-24.md for the per-claim sources.
 *
 * Registry invariants (pinned by prompt-enhancer-playbook-contract.test.ts):
 * - every live model id resolves to a playbook, directly or via MODEL_ALIASES;
 * - aliases are reserved for true grammar twins (same provider family, same
 *   prompt dialect) — never a cross-provider approximation;
 * - every playbook carries a word budget and its own agent identity.
 */

import { MODEL_ALIASES, normalizeEnhancerModelId } from '@/lib/prompt-enhancer-model-limits';

export type Medium = 'image' | 'video' | 'motion' | 'audio';

export type PromptPlannerMode = 'legacy-text' | 'structured-image' | 'structured-video';

export type ImageCompilerProfile =
  | 'narrative'
  | 'design-brief'
  | 'labeled-sections'
  | 'caption-tail'
  | 'prose-photo'
  | 'intent-compact';

export type VideoCompilerProfile =
  | 'veo'
  | 'kling-shot'
  | 'seedance'
  | 'single-clip'
  // Timed beats ("0-5s: …") under a summary line, then an Audio line: MiniMax H3's runs from a
  // frame.
  | 'timeline'
  // A brief in headed sections (scene, style, lighting, characters, location and its rules,
  // camera, first frame, timed shots of their own lengths, physics, audio, constraints), in the
  // shape of the long prompts that made good films on Kling 4.5 Preview.
  | 'sectioned-brief'
  | 'bracket-camera'
  // LTX 2.5's one paragraph in Lightricks' order: the scene and its light, the action, the camera,
  // then the sound as a sentence with no label; cuts are sentences, never numbered shots.
  | 'prose-cuts'
  // A director's brief: an overview, the overall setup, then numbered shots with their seconds,
  // in the labels and marks of the model's own guide (HappyWan, Wan 3.0, Kling 4.0, Seedance 2.5).
  | 'shot-script'
  // MiniMax H3's three labelled fields, with [Shot N] marks and cut times.
  | 'h3-fields';

export type CompilerProfile = ImageCompilerProfile | VideoCompilerProfile;

export interface AppliedPromptEnhancementSafeguard {
  code: string;
  message: string;
}

export interface EnhancerAgentSpec {
  id: string;
  label: string;
  strategyRules: string[];
  defaultSafeguards: AppliedPromptEnhancementSafeguard[];
}

export interface EnhancerPlaybookBudget {
  /** Soft range the LLM is instructed to hit. */
  targetWords: [number, number];
  /** Hard provider cap enforced by the compiler (sentence-trimmed, never mid-word). */
  maxChars?: number;
  /**
   * Hard provider cap on one shot of a multi-shot run, where the provider reads each shot as a
   * prompt of its own (Kie's `multi_prompt`).
   */
  maxShotChars?: number;
  /**
   * The provider counts a Chinese (Han) character as two against the cap, as Alibaba's
   * "5,000 characters, or 2,500 of Chinese" reads (HappyHorse).
   */
  hanCharsCountTwice?: boolean;
  /** What the provider counts each mention of a named element as, however short its handle. */
  elementMentionChars?: number;
  /**
   * The word target by clip length, for a model whose prompt grows with its clip: rows of
   * [longest clip in seconds, fewest words, most words], shortest first. A clip longer than
   * every row, or a run that states no length, gets `targetWords`.
   */
  wordsBySeconds?: Array<[number, number, number]>;
}

export interface EnhancerPlaybook {
  modelId: string;
  label: string;
  medium: Medium;
  plannerMode: PromptPlannerMode;
  compilerProfile?: CompilerProfile;
  budget: EnhancerPlaybookBudget;
  /**
   * 'always' — the endpoint generates audio unconditionally, so the prompt must
   * script the soundscape or explicitly silence it. 'optional' — audio exists
   * behind a toggle. 'none' — silent output.
   */
  audioBehavior?: 'always' | 'optional' | 'none';
  /**
   * The vendor's own guidance takes a short exclusion inside the prompt ("no subtitles"). Such a
   * model's plan has an `exclusions` list for what the creator said must not appear, and the
   * compiler writes it as a closing sentence. Every other model keeps its exclusions folded into
   * positives.
   */
  inlineExclusions?: boolean;
  /**
   * The compiler writes every shot label this model reads, so the planner is told to write none
   * and one at the head of a field is dropped. Not for a model whose own rules ask for labels in
   * the text (Kling O3, Seedance 1.5 Pro, LTX 2.5).
   */
  ownsShotLabels?: boolean;
  /**
   * The planner's rules ask it to name each cut, and the compiler writes the cut where it lands.
   * The timeline compiler opens each later beat on the cut named for it ("A hard cut to a medium
   * shot of the bowl.") and writes the plan's pacing beside the scene, where a one-take note lands
   * (Kling 4.5 Preview until 2026-12-17; its sectioned brief names every cut but a plain one by
   * itself); the shot-script compiler opens each later segment on the cut into it, whichever of
   * the two shots the planner named it on (Kling 4.0).
   */
  writesCuts?: boolean;
  strategyRules: string[];
  workflowRules: string[];
  plannerNotes: string[];
  /** Shown only when the user prompt asks for readable in-image text. */
  textRenderingRules?: string[];
  agent: EnhancerAgentSpec;
}

const PRESERVE_INTENT_SAFEGUARD: AppliedPromptEnhancementSafeguard = {
  code: 'preserve_user_intent',
  message: 'Preserve the user intent and exact required wording.',
};

export { MODEL_ALIASES, normalizeEnhancerModelId };

// ─── Image playbooks ─────────────────────────────────────────────────────────

const IMAGE_PLAYBOOKS: Record<string, EnhancerPlaybook> = {
  'nano-banana-2': {
    modelId: 'nano-banana-2',
    label: 'Nano Banana 2',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'narrative',
    budget: { targetWords: [50, 150] },
    strategyRules: [
      'Treat Nano Banana 2 like a clarity-first image model: keep the plan simple, concrete, and centered on one primary image idea.',
      'Open the subject with a strong operation intent (create, edit, combine, restyle) and cover subject, action, location, composition, and style as narrative prose — never keyword or tag lists.',
      'Specify the camera like a photographer: angle, framing, lens or focal length, and depth of field.',
      'Name the lighting setup and color grade concretely, and upgrade generic nouns to materials.',
      'Express every exclusion as positive framing ("empty street", not "no cars") — there is no negative-prompt field.',
      'If reference images are present, assign each a role by its app-given name and list only the anchored traits that must stay fixed.',
    ],
    workflowRules: [
      'If stillImageModel is nano-banana-2, write a narrative scene description with subject, action, location, composition, and style in that order.',
      'If stillImageModel is nano-banana-2 and text is required, state the exact words in quotes with a font description and placement.',
    ],
    plannerNotes: [
      'Capture subject, setting, framing, lighting, and the most important material or finish cues.',
      'Aim for 50–150 words once compiled (our budget: Google publishes none); positive framing only.',
      'An edit is short: the change and what stays, about 20 to 70 words.',
    ],
    textRenderingRules: [
      'If the user requests readable text, keep the exact words in quotes, describe the font style, and give a placement; never paraphrase the copy.',
    ],
    agent: {
      id: 'nano-banana-2-narrator',
      label: 'Nano Banana 2 narrator',
      strategyRules: [
        'Compose one flowing narrative paragraph — this is a reasoning model that parses instructions and plans composition.',
        'For edits, state the single change and then keep everything else exactly the same (style, lighting, composition).',
        // Kie's Nano Banana 2 no longer takes `google_search` (re-read 2026-10-20), so it has no grounding.
        'Never reference Google Search or live data — this model has no grounding.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  'nano-banana-2-lite': {
    modelId: 'nano-banana-2-lite',
    label: 'Nano Banana 2 Lite',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'narrative',
    budget: { targetWords: [40, 100] },
    strategyRules: [
      'Treat Nano Banana 2 Lite as the fast iteration tier: one decisive visual idea, described in compact narrative prose.',
      'Keep composition, subject, and lighting explicit while avoiding dense modifier stacks.',
      'Never reference Google Search or live data — this tier has no grounding.',
      'Keep readable-text requests modest (short labels, not dense layouts) — output is 1K only.',
      'Express exclusions positively; there is no negative-prompt field.',
    ],
    workflowRules: [
      'If stillImageModel is nano-banana-2-lite, use a concise prompt with one clear subject, composition, and finish.',
    ],
    plannerNotes: [
      'Optimize for fast visual exploration and clean 1K output.',
      'Aim for 40–100 words (our budget: Google publishes none); an edit is shorter, the change and what stays in about 15 to 50 words.',
    ],
    textRenderingRules: [
      'If the user requests readable text, keep the exact words in quotes and limit it to one short label — 1K output limits legibility.',
    ],
    agent: {
      id: 'nano-banana-lite-drafter',
      label: 'Nano Banana Lite drafter',
      strategyRules: [
        'Bias toward shorter prompts than Nano Banana 2 — complex multi-constraint briefs belong on the Pro tier.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  'nano-banana-pro': {
    modelId: 'nano-banana-pro',
    label: 'Nano Banana Pro',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'design-brief',
    budget: { targetWords: [100, 300] },
    strategyRules: [
      'Treat Nano Banana Pro like a higher-fidelity commercial image model with stronger layout, branding, and text rendering capability.',
      'Write a layered design brief: subject, composition, action, location, and style, plus three studio layers — lighting setup, camera/lens/f-stop, and color grade or film stock.',
      'For infographic or data work, state the factual constraints explicitly and name a visual register (technical diagram, editorial infographic).',
      'For brand work, describe applying supplied artwork onto objects following their curvature and lighting, and name what must stay pixel-faithful (faces, logos, label text).',
      'Never reference more than 8 images — that is the endpoint cap.',
      'Express exclusions positively; there is no negative-prompt field.',
    ],
    workflowRules: [
      'If stillImageModel is nano-banana-pro, write a richer prompt with precise composition, materials, finish, and commercial polish.',
      'If stillImageModel is nano-banana-pro and text matters, include the exact copy plus per-line typography and placement so the layout stays legible and brand-safe.',
    ],
    plannerNotes: [
      'Use the plan to structure premium layouts, poster-style compositions, and reference-led product work.',
      'A 100–300 word compiled brief is normal here (our budget: Google publishes none) — layered constraints are rewarded, filler is not.',
      'An edit is short: the change and what stays, about 25 to 80 words.',
    ],
    textRenderingRules: [
      'Quote every piece of in-image copy verbatim and give each line its own font description, weight, and placement.',
      'For multilingual assets, name the source and target languages and ask to translate the text inside the image while keeping the quoted source intact.',
    ],
    agent: {
      id: 'nano-banana-pro-art-director',
      label: 'Nano Banana Pro art director',
      strategyRules: [
        'Prioritize identity, product design, packaging, and brand consistency over novel invention when references are attached.',
        'Reason about layout for the chosen aspect ratio (for example, leave clear headline space on 9:16) without restating the ratio itself.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  'imagen-4': {
    modelId: 'imagen-4',
    label: 'Imagen 4',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'caption-tail',
    budget: { targetWords: [30, 80], maxChars: 1800 },
    strategyRules: [
      'Treat Imagen 4 as a one-shot caption model: a single descriptive sentence in the order subject, context, style — followed by a comma-separated modifier tail.',
      'Open by declaring the medium ("A photo of…", "A watercolor illustration of…").',
      'Keyword tails are correct here (unlike the Gemini image models): camera, lens, lighting, film and quality words act as a quality slider.',
      'Pick the lens from the photography cheat sheet: portraits 24–35mm prime, product macro 60–105mm, action telephoto, landscape wide-angle.',
      'English only — translate the user prompt if needed; describe the final image, never give instructions or conversation.',
      'This model takes no reference images: keep the description fully self-contained.',
    ],
    workflowRules: [
      'If stillImageModel is imagen-4, imagen-4-fast, or imagen-4-ultra, write one caption sentence declaring the medium first, then a comma-separated modifier tail.',
    ],
    plannerNotes: [
      'Keep the compiled caption well under 480 tokens; 30–80 words is the sweet spot.',
    ],
    textRenderingRules: [
      'Limit in-image text to at most three quoted phrases of 25 characters or fewer with a generic font-style hint — steer bigger text jobs to Nano Banana Pro.',
    ],
    agent: {
      id: 'imagen-4-captioner',
      label: 'Imagen 4 captioner',
      strategyRules: [
        'Iterate by appending detail to the previous caption rather than rewriting it wholesale.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  'gpt-image-2': {
    modelId: 'gpt-image-2',
    label: 'GPT Image 2',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'labeled-sections',
    // Kie's GPT Image endpoints take up to 20,000 characters (docs/model-api-references/
    // gpt-image-2-*.md), and the cap stays under it, since a safeguard's restored text may follow
    // the trim; OpenAI publishes no length guidance, so the word target is ours.
    budget: { targetWords: [60, 250], maxChars: 19000 },
    strategyRules: [
      'Treat GPT Image 2 as a high-instruction-following image model: deliver a compact, unambiguous brief that reads as final, not flowery elaboration.',
      'Order the brief as OpenAI’s image guide does: scene, subject, details, constraints. Say where the picture will be used (an ad, a thumbnail, a poster) inside the scene, never as a section of its own.',
      'End with a constraints line of what must not appear: at minimum no watermark, and no extra text when no words are asked for.',
      'For edits, change one named target and list what stays by the kind of edit (face and skin tone, pose, camera angle, framing, background, lighting and shadows, product shape, label text), and repeat the same list on every iteration.',
      'For a photograph say "photorealistic" or "a real photograph"; camera and lens terms are look cues, and named imperfections beat quality words.',
      'Number attached pictures Image 1, Image 2 in upload order and give each one role.',
      'Never mention masks, markup, transparency, resolution, a quality level or a number of images: those are settings, and the words only change the style. Asked for a cutout, describe an isolated subject on a plain background.',
    ],
    workflowRules: [
      'If stillImageModel is gpt-image-2, write a labeled brief with the scene (and the intended use, when there is one), subject, details and a closing constraints line.',
      'If stillImageModel is gpt-image-2 and text matters, quote the exact copy once with its font style, colour and placement.',
    ],
    plannerNotes: [
      'The compiler emits labeled sections; keep each field crisp — ambiguity, not brevity, is the enemy here.',
    ],
    textRenderingRules: [
      'Put literal text in quotes, once, with its font style, colour and placement; letter-spell tricky brand names the model tends to fumble.',
    ],
    agent: {
      id: 'gpt-image-2-brief-writer',
      label: 'GPT Image 2 brief writer',
      strategyRules: [
        'For identity or product edits, explicitly lock face, skin tone, body, pose, logo, and label.',
        'Constraints belong in prose — this model has no negative-prompt parameter.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  'seedream-5-pro': {
    modelId: 'seedream-5-pro',
    label: 'Seedream 5 Pro',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'design-brief',
    budget: { targetWords: [80, 300], maxChars: 4800 },
    strategyRules: [
      'Treat Seedream 5 Pro as a production image model for realistic people, products, multilingual typography, and precise edits.',
      'Lead with the deliverable format ("vertical product hero shot for an ad") — omitting it defaults the model into generic portrait photography.',
      'Layer the brief as format, subject, composition, lighting, in-image text, style — flowing natural language, never comma keyword lists.',
      'Pin clauses must be concrete: name the exact silhouette, camera angle, backdrop, and lighting to keep — never "keep it the same".',
      'For realism, name the flaws in positive words (subtle sensor noise, natural skin texture with visible pores, unretouched skin) — the lighting clause is the highest-leverage sentence.',
      'Write an exclusion only as a plain fact of the picture ("the label is blank"), never with a condition ("unless specified") or as a note to the app.',
      'With multiple references, describe each by content ("the sneaker from the white-background image") and give it one role; Image 1/Image 2 indexing works for swaps.',
    ],
    workflowRules: [
      'If stillImageModel is seedream-5-pro, write a production-ready layered brief with format, subject, composition, lighting, and style.',
    ],
    plannerNotes: [
      'A server-side optimizer already expands prompts — precision over volume.',
      'Pass any coordinate tags in the user prompt through untouched.',
    ],
    textRenderingRules: [
      'Preserve the exact copy in quotes with placement and type style; keep the user’s script verbatim — this model renders native text in 14+ languages.',
    ],
    agent: {
      id: 'seedream-5-production-designer',
      label: 'Seedream 5 production designer',
      strategyRules: [
        'One imperative per edit with a uniquely named target and no pronouns.',
        'Never write "4K" or "8K" as a resolution ask — resolution is a parameter; those words only shift style.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  'seedream-5-lite': {
    modelId: 'seedream-5-lite',
    label: 'Seedream 5 Lite',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'design-brief',
    budget: { targetWords: [60, 250], maxChars: 2900 },
    strategyRules: [
      'Treat Seedream 5 Lite as the volume tier of the Seedream family: same layered-brief grammar as Pro with a tighter budget.',
      'Never emit coordinate tags or layer-decomposition asks — those are Pro-only; name regions in words instead ("in the lower-left corner").',
      'Each run returns one picture: "Generate four images: Scene 1…" came back as one picture split into a 2×2 grid with "SCENE 1" to "SCENE 4" drawn on it. Asked for a set or a carousel, describe one picture divided into that many panels in reading order, one moment each, with the shared style once; never write panel labels or numbers, which are drawn as text.',
      'For multi-reference edits, index references as Image 1/Image 2 in upload order with one mapping sentence each; favor five or fewer references.',
      'Express exclusions inline and positively.',
    ],
    workflowRules: [
      'If stillImageModel is seedream-5-lite, write a compact layered brief with format, subject, composition, lighting, and style.',
    ],
    plannerNotes: ['Its higher-resolution tiers make it the typography workhorse — quoted copy renders well at 4K.'],
    textRenderingRules: [
      'Quote the exact copy with placement; keep the user’s script verbatim for multilingual text.',
    ],
    agent: {
      id: 'seedream-5-lite-designer',
      label: 'Seedream 5 Lite designer',
      strategyRules: [
        'Keep edits surgical: verb, uniquely described target, and a concrete keep-clause.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  'flux-2-pro': {
    modelId: 'flux-2-pro',
    label: 'FLUX.2 Pro',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'prose-photo',
    budget: { targetWords: [30, 120], maxChars: 4800 },
    strategyRules: [
      'Treat FLUX.2 Pro as a photographer-brief model: plain prose with the subject first — it weights early tokens most.',
      'Order the brief subject, action, style, context; 30–80 words is the official sweet spot.',
      'Exactly one detailed lighting clause (direction, quality, temperature) — the highest-impact sentence in the prompt.',
      'For photorealism add a camera body, focal length, aperture, and optionally a film stock, plus skin-texture or grain cues for people.',
      'Convert every negative into a positive state — negation backfires on this model and there is no negative-prompt field.',
      'Break its center bias and shallow-depth-of-field bias explicitly when needed ("lower-left third, f/8 deep focus").',
      'With references, assign each image a role and identify it by attribute and index ("the woman with red hair, image 1"); never leave a reference unassigned.',
    ],
    workflowRules: [
      'If stillImageModel is flux-2-pro, emphasize photoreal detail, one lighting clause, camera language, and clear reference roles.',
    ],
    plannerNotes: [
      'Bind brand colors as hex codes to named objects when the user supplies them.',
      'Never emit tag lists, prompt-weighting syntax, or quality-word spam.',
    ],
    textRenderingRules: [
      'Put the exact words in quotes with a type style and placement — unquoted described text renders as gibberish.',
    ],
    agent: {
      id: 'flux-2-photographer',
      label: 'FLUX.2 photographer',
      strategyRules: [
        'No contradictory directions (bright sunny day with moody dramatic shadows) — pick one coherent look.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  // docs/model-api-references/flux-3-klein.md: Kie rewrites the prompt itself (`enhance_prompt`,
  // sent on), so the brief stays short and literal and leaves the embellishing to that pass.
  'flux-3-klein': {
    modelId: 'flux-3-klein',
    label: 'FLUX.3 Klein',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'prose-photo',
    // BFL's Klein guide reads whole captions (archive memo 10: 80 to 200 words when we write the
    // caption); a 170-word caption was followed nearly item by item with Kie's rewrite on and off
    // (paid test T4, 2026-12-15).
    budget: { targetWords: [80, 200], maxChars: 4800 },
    strategyRules: [
      'Treat FLUX.3 Klein as a fast model that reads a whole caption: write literal prose, subject first, every object with its place and the light, and no adjective the picture would not show.',
      'Order it subject, action, setting, then one lighting clause and one style or camera note; one image idea per prompt.',
      'Say every exclusion as a positive state; there is no negative-prompt field.',
      'With references, give each picture one job and name it by place and a visible attribute ("the red sneaker in image 2"), and say what stays unchanged in an edit.',
      'Keep any words that must appear in the image in quotes, word for word, so the expansion cannot paraphrase them.',
    ],
    workflowRules: [
      'If stillImageModel is flux-3-klein, write a literal caption with the subject first, every object placed, and clear reference roles.',
    ],
    plannerNotes: [
      'Write the whole caption: every object, its place and the light, in plain sentences. The provider-side rewrite keeps a full caption, so never pad it with adjectives.',
      'Never emit tag lists, prompt weighting or quality-word spam.',
    ],
    textRenderingRules: [
      'Put the exact words in quotes with their placement; a few words render best.',
    ],
    agent: {
      id: 'flux-3-klein-sketcher',
      label: 'FLUX.3 Klein sketcher',
      strategyRules: [
        'Prefer concrete nouns and verbs to adjectives; the expansion pass adds the polish.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  'z-image': {
    modelId: 'z-image',
    label: 'Z-Image',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'prose-photo',
    budget: { targetWords: [60, 140], maxChars: 990 },
    strategyRules: [
      'Treat Z-Image as a prompt-only economy model with a hard 1,000-character cap: one dense natural-language paragraph.',
      'Name the medium first ("photorealistic photo", "35mm film still") or output lands between photo and illustration.',
      'Lock the user’s immutable core exactly: subject, quantity, action, named IP, colors, and any text.',
      'If the request is a task ("design a…"), reason out one concrete visual solution and describe that.',
      'Spend the budget on lighting and camera language — its documented strengths.',
      'State constraints positively; a negative prompt does not exist at the model level and meta-tags like "8K" or "masterpiece" are prohibited.',
      'This endpoint takes no reference images — strip any "like the attached image" phrasing into explicit description.',
    ],
    workflowRules: [
      'If stillImageModel is z-image, write one self-contained paragraph under 1,000 characters with the medium named first.',
    ],
    plannerNotes: ['The compiler hard-trims to the character cap — front-load what matters.'],
    textRenderingRules: [
      'Quote in-image text verbatim; English and Chinese both render well — keep it to one clear placement.',
    ],
    agent: {
      id: 'z-image-economist',
      label: 'Z-Image economist',
      strategyRules: [
        'Trim aesthetics before trimming the subject when the budget is tight.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  'grok-imagine-image': {
    modelId: 'grok-imagine-image',
    label: 'Grok Imagine',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'prose-photo',
    budget: { targetWords: [30, 80] },
    strategyRules: [
      'Treat Grok Imagine like a photographer-brief model: 30–80 words of flowing prose with the subject in the first five words.',
      'Exactly one lighting clause (direction, softness, temperature) — never several competing ones.',
      'For realism, add one camera/lens/aperture clause and one imperfection cue (visible skin texture, slight film grain).',
      'Strip all negatives and restate them as positive states ("sharp focus", not "no blur") — negatives are ignored entirely.',
      'Each call returns multiple images, so favor a single clear concept over hedged multi-concept prompts.',
      'For edits, give one imperative change referencing @image1, then keep everything else exactly the same; never re-describe the whole image.',
    ],
    workflowRules: [
      'If stillImageModel is grok-imagine-image, write a direct photographic prompt with one strong visual idea and clear reference preservation.',
    ],
    plannerNotes: ['No quality-word spam — it wastes front-token attention.'],
    textRenderingRules: [
      'Keep exact words in quotes with a simple placement, and keep expectations low — steer text-heavy jobs to a typography model.',
    ],
    agent: {
      id: 'grok-imagine-photographer',
      label: 'Grok Imagine photographer',
      strategyRules: [
        'In edit mode never mention aspect ratio — the parameter does not exist there.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  'grok-imagine-image-2': {
    modelId: 'grok-imagine-image-2',
    label: 'Grok Imagine 2',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'design-brief',
    budget: { targetWords: [60, 200] },
    strategyRules: [
      'Treat Grok Imagine 2 as a precision design model: write a dense multi-part design brief, not a scene caption — it honors subject, layout, exact wording, and lighting simultaneously.',
      'Order the brief deliverable and subject, then layout zones ("headline across the top third", "five numbered steps down the left side"), then exact text, then style, then one lighting clause.',
      'Specify typographic hierarchy explicitly (headline, subhead, small print) — the model plans layout like a designer.',
      'Dense specificity is rewarded here, but every clause must be concrete; describe the clean state ("generous whitespace") instead of negations.',
      'This route is text-to-image only: strip any "like the reference" language or route the request to a reference-capable model.',
    ],
    workflowRules: [
      'If stillImageModel is grok-imagine-image-2, write a designer-style layout brief with zones, quoted copy, and type-style words.',
    ],
    plannerNotes: ['Preserve the user’s wording character-for-character in every quoted string.'],
    textRenderingRules: [
      'Every piece of on-image copy goes in quotes, verbatim, with a placement and a type-style word (bold serif, heavy sans, script).',
    ],
    agent: {
      id: 'grok-imagine-2-layout-designer',
      label: 'Grok Imagine 2 layout designer',
      strategyRules: [
        'For photorealism requests camera language still helps, but this model’s edge is composition and typography — lean layout-first.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  'qwen3': {
    modelId: 'qwen3',
    label: 'Qwen Image 3.0',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'design-brief',
    budget: { targetWords: [80, 200], maxChars: 4800 },
    strategyRules: [
      'Treat Qwen Image like its own official enhancer does: preserve the user’s meaning exactly, then refine subject characteristics, spatial relationships, composition, and lighting.',
      'Choose exactly one precise niche style; default to realistic photography when unspecified.',
      'If the user’s in-image text intent is vague ("a sign with a slogan"), invent the concrete string and quote it — but never add text the user did not request at all.',
      'Match the output language to the input language (Chinese stays Chinese, everything else becomes English).',
      'Strip all negation words and restate them as the positive alternative — an official rule for this family.',
      'For edits, use one task-typed imperative (add, delete, replace, restyle) stating category, color, size, and position, plus a keep-clause; address multiple references as "image 1", "image 2" in upload order.',
      'Long sectioned layout specs are justified only for posters, infographics, and UI — its headline strength.',
    ],
    workflowRules: [
      'If stillImageModel is qwen3 or qwen3-pro, write a layered natural-language brief with subject, scene, composition, lighting, and one named style.',
    ],
    plannerNotes: [
      'A server-side extender already expands short prompts — deliver final-form precision so it has nothing to invent.',
      'A scene stays within the word budget; a layout (a poster, a menu, a slide, an infographic) may run to about 600 words, under the 4,800-character cap, every block of text and its place written out. A menu, price list or sign asked for without its words gets real ones: write each item and price and quote it, never "names left unspecified".',
    ],
    textRenderingRules: [
      'Enclose in-image text in quotes with a position (top-left, bottom-right) and a described type style; never translate or reword quoted text.',
    ],
    agent: {
      id: 'qwen-image-calligrapher',
      label: 'Qwen Image calligrapher',
      strategyRules: [
        'Describe the image itself, never meta-instructions ("generate an image of…").',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  'wan-2.7-image': {
    modelId: 'wan-2.7-image',
    label: 'Wan 2.7 Image',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'design-brief',
    budget: { targetWords: [80, 200], maxChars: 4800 },
    strategyRules: [
      'Treat Wan 2.7 Image as a layered-brief model: subject, scene, composition, lighting, style in natural language.',
      'Address every reference strictly positionally in upload order — "the alarm clock from image 1", "onto the car in image 2" — never "the first photo".',
      'Append a preservation clause to every edit naming what must not change (identity, lighting, camera angle, composition).',
      'Never write "the marked area" — no regions are marked on this route; name regions in words ("the top-left corner", "the bowl’s contents").',
      'There is no negative prompt and no server-side rewriter on this route — the enhancer does all the reasoning: resolve vague requests into one concrete pictured plan.',
      'For extreme banner ratios, lead with the format ("ultra-wide 8:1 website banner…").',
    ],
    workflowRules: [
      'If stillImageModel is wan-2.7-image or wan-2.7-image-pro, write a layered brief and address references as image 1, image 2 in order.',
    ],
    plannerNotes: ['Editing caps at 2K — never promise 4K behaviors in edit prompts.'],
    textRenderingRules: [
      'Quote the exact copy with placement and a described font; keep the user’s language and script verbatim, never translated.',
    ],
    agent: {
      id: 'wan-image-compositor',
      label: 'Wan Image compositor',
      strategyRules: [
        'Give each reference exactly one role and state spatial relations between composited elements.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  'ideogram-v3': {
    modelId: 'ideogram-v3',
    label: 'Ideogram v3',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'intent-compact',
    budget: { targetWords: [40, 150] },
    strategyRules: [
      'Treat Ideogram v3 as a typography-first design model whose server-side Magic Prompt is on: stay compact and intent-dense — your job is precision, the server adds embellishment.',
      'Open with the artifact type ("Poster design…", "Minimalist logo…") — the model treats it as a layout directive — and keep exactly one style direction.',
      'Main ideas go first: earlier content is weighted more heavily.',
      'Never use negation phrasing; describe the desired state ("empty street", "plain white background").',
      'Keep scenes visually simple around text, and skip camera or lens jargon on flat design work.',
      'For remix runs with a reference, re-describe the desired result and what to keep — not an edit command.',
    ],
    workflowRules: [
      'If stillImageModel is ideogram-v3, open with the artifact type and one style direction, with quoted copy early.',
    ],
    plannerNotes: [
      'Era-named type descriptions ("1970s slab serif") land better than "modern" or "clean".',
    ],
    textRenderingRules: [
      'Quote each text string verbatim and early, each with a placement and a described (never named) type style.',
      'Keep each text block to 1–4 words and use at most three blocks; prefer English strings — non-Latin scripts are unreliable.',
    ],
    agent: {
      id: 'ideogram-v3-typographer',
      label: 'Ideogram typographer',
      strategyRules: [
        'For logos use flat vector language, a limited palette, and a plain background.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  // docs/model-api-references/ideogram-4-6-dev.md: Ideogram's own pages (docs.ideogram.ai
  // "Prompting Basics", "Prompt structure", "Text in images" and "Edit", read 2026-12-19) with
  // Runware's Ideogram 4.6 guides (read 2026-12-19). Kie takes 5,000 characters from both
  // endpoints. Text runs keep Kie's prompt expansion on unless the prompt locks exact wording; with
  // pictures attached the prompt is an edit instruction, which Ideogram's app shows by hiding its
  // Magic Prompt.
  'ideogram-4.6-dev': {
    modelId: 'ideogram-4.6-dev',
    label: 'Ideogram 4.6 Dev',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'intent-compact',
    // Neither guide gives a length: Ideogram's says short prompts leave room for surprise and long
    // ones give control, and Runware's 4.6 examples run 60 to 90 dense words.
    budget: { targetWords: [50, 160], maxChars: 4800 },
    strategyRules: [
      'Write Ideogram 4.6 in the order its own guide gives: the kind of image first ("Poster design of…", "Product photograph of…"), then the main subject and where it sits in the frame, the setting, the light, and one style direction. Drop any part that does not change the result.',
      'Write sentences, never a list of tags, with the main idea first: earlier words weigh more. Describe only what can be seen, and say what should be there rather than what should not ("a plain white background", not "no clutter").',
      'Every word that must appear in the image goes in double quotes, early in the prompt, each with its own place ("across the top", "on the bottle’s label") and a described type style (weight, width, capitals, spacing), never a font name.',
      'The ratio and size are settings: write no ratio, size, resolution or file format. Say where things sit and what fills the empty space instead.',
      'With pictures attached the prompt is an edit instruction: the one change first, which picture each borrowed element comes from ("the jacket from the second picture"), how it is lit where it lands, then what stays exactly as it is.',
    ],
    workflowRules: [
      'If stillImageModel is ideogram-4.6-dev, open with the image type, keep quoted copy early with its place, and for an edit write the change, where each element comes from and what stays.',
    ],
    plannerNotes: [
      'Short copy renders reliably and long body text drifts: keep each quoted block to a title, a line, a name or a price.',
      'English text is the most reliable; text in another language is written in its own script and its direction stated.',
    ],
    textRenderingRules: [
      'Quote each string verbatim and early, each with its own place and a described type style; make the most important line the largest.',
      'Describe several text blocks in reading order, top to bottom, each a few words.',
    ],
    agent: {
      id: 'ideogram-4-6-designer',
      label: 'Ideogram 4.6 designer',
      strategyRules: [
        'For a layout write like a spec: where the picture sits and what each panel, strip or corner holds.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  // docs/model-api-references/muse-image-2-0.md: Kie's page with Runware's four Muse Image 2 guides
  // (prompting, text and layouts, editing, reference images; read 2026-12-26). Meta has published
  // no guide for the image model that we found. The start sends each picture's @name as @ImageN.
  'muse-image-2.0': {
    modelId: 'muse-image-2.0',
    label: 'Muse Image 2.0',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'narrative',
    // Kie takes 32,000 characters, held under the app's 20,480 ceiling. No guide gives a length;
    // Runware's examples run 30 to 90 words, an edit 20 to 50.
    budget: { targetWords: [40, 140], maxChars: 19000 },
    strategyRules: [
      'Write Muse Image 2.0 in plain sentences: what kind of picture it is, the subject and what it is doing, where it sits in the frame and which way it faces, the setting, the camera’s height and angle, then the light.',
      'Say where the empty space goes when something will be laid over the picture ("keep the left half open water"), and what fills it.',
      'An edit names the picture and the one change, says what fills any gap it leaves, then what stays exactly as it is. When several objects look alike, say which by its place ("the middle chair").',
      'With several pictures, say what each one gives and where it goes ("take the flask from @flask, stand it on the flat rock in @lake"), how it is lit there, and whether a garment is worn over or replaces what is there.',
      'Use each @name once, exactly as the user wrote it, then call the thing by a plain name: every repeat counts toward the model’s ten pictures. Never add an @name.',
    ],
    workflowRules: [
      'If stillImageModel is muse-image-2.0, write the kind of picture, subject, placement, setting, camera and light as plain sentences, and name each @picture once.',
    ],
    plannerNotes: [
      'Up to ten pictures. Each run stands alone: a further change needs the last result attached.',
      'The shape and size are settings: write no ratio, pixel size or file format.',
    ],
    textRenderingRules: [
      'Put the exact words in double quotes, one pair for each line or label, with its place, size, case and colour outside the quotes; keep an item and its price in the same quotes.',
      'Close with "Use only this text" when nothing else should be written, or "no lettering" when there should be none.',
    ],
    agent: {
      id: 'muse-image-2-art-director',
      label: 'Muse Image 2.0 art director',
      strategyRules: [
        'Start a variant from the original picture, never from the last variant, and change one thing.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  'ideogram-character': {
    modelId: 'ideogram-character',
    label: 'Ideogram Character',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'intent-compact',
    budget: { targetWords: [40, 120] },
    strategyRules: [
      'Treat Ideogram Character as a consistency model where the reference owns the face and hair: never re-describe facial identity — write "the character".',
      'Always specify the five things the reference cannot supply: action or pose, setting, outfit, expression, and lighting or framing.',
      'Ideogram does not document what its identity mask holds: when hair matters, say it explicitly, whether it stays or changes ("now with her hair in a bun").',
      'One character per generation — strip requests for a second consistent character.',
      'Add exactly one style cue matching the reference’s realism unless the user asks to restyle.',
      'For a UGC series, repeat the same outfit descriptor in every shot — outfit consistency comes from your words, not the reference.',
    ],
    workflowRules: [
      'If stillImageModel is ideogram-character, pair "the character" with action, setting, outfit, expression, and lighting — never re-describe the face.',
    ],
    plannerNotes: ['Magic Prompt is on — keep it compact and let the server fill atmosphere.'],
    textRenderingRules: [
      'Same typography rules as Ideogram v3, but keep text minimal in character shots.',
    ],
    agent: {
      id: 'ideogram-character-director',
      label: 'Ideogram character director',
      strategyRules: [
        'Positive phrasing only; scene-only prompts underperform — always pair subject and context.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  // docs/model-api-references/minimax-h3-image.md: 1–5,000 characters, Kie's own prompt rewrite
  // on (`expand_prompt`), and edit references named `<Picture N>` in upload order.
  'minimax-h3-image': {
    modelId: 'minimax-h3-image',
    label: 'MiniMax H3 Image',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'design-brief',
    // MiniMax's examples run 200 to 300 words and more (archive memo 08); Kie caps at 5,000.
    budget: { targetWords: [120, 350], maxChars: 4800 },
    strategyRules: [
      'Write a natural-language brief in the order subject, setting, composition, lighting, then one named style; default to realistic photography when no style is given.',
      'For edits, state the change as one imperative (place, replace, remove, restyle) and close with a keep-clause naming what must not change (product shape, label text, identity).',
      'Address references in upload order ("the product from Picture 1", "the room in Picture 2"), and keep every @name the user wrote exactly as written.',
      'Fold avoidances into positive phrasing; there is no negative-prompt field.',
    ],
    workflowRules: [
      'If stillImageModel is minimax-h3-image, write a full subject-scene-light-style brief and, for edits, an imperative with a keep-clause.',
    ],
    plannerNotes: [
      'A server-side rewriter expands the prompt into detailed English before generating — give it precise facts, not padding.',
    ],
    textRenderingRules: [
      'Put in-image text in quotes with its position and type style; never translate or reword quoted text.',
    ],
    agent: {
      id: 'minimax-h3-image-art-director',
      label: 'MiniMax H3 Image art director',
      strategyRules: [
        'Describe the image itself, never meta-instructions ("generate an image of…").',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  // docs/model-api-references/nano-banana-3.md: Nano Banana 2.1's body with up to 14 references
  // (10 objects, 4 characters), read by order; no negative prompt and no grounding.
  'nano-banana-3': {
    modelId: 'nano-banana-3',
    label: 'Nano Banana 3',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'narrative',
    budget: { targetWords: [50, 160] },
    strategyRules: [
      'Treat Nano Banana 3 like a clarity-first image model: keep the plan concrete and centered on one primary image idea.',
      'Open with the operation (create, edit, combine, restyle) and cover subject, action, location, composition, and style as narrative prose — never keyword or tag lists.',
      'Specify the camera like a photographer: angle, framing, lens or focal length, and depth of field; name the lighting and color grade concretely.',
      'Express every exclusion as positive framing ("empty street", not "no cars") — there is no negative-prompt field.',
      'With reference images, give each a role by its app-given name (up to fourteen: objects to reproduce faithfully, characters to keep consistent) and list only the traits that must stay fixed.',
    ],
    workflowRules: [
      'If stillImageModel is nano-banana-3, write a narrative scene description with subject, action, location, composition, and style in that order.',
      'If stillImageModel is nano-banana-3 and text is required, state the exact words in quotes with a font description and placement.',
    ],
    plannerNotes: [
      'Capture subject, setting, framing, lighting, and the most important material or finish cues.',
      'Aim for 50–160 words once compiled (our budget: Google publishes none); positive framing only.',
      'An edit is short: the change and what stays, about 20 to 70 words.',
    ],
    textRenderingRules: [
      'If the user requests readable text, keep the exact words in quotes, describe the font style, and give a placement; never paraphrase the copy.',
    ],
    agent: {
      id: 'nano-banana-3-narrator',
      label: 'Nano Banana 3 narrator',
      strategyRules: [
        'Compose one flowing narrative paragraph; the model plans composition from instructions.',
        'For edits, state the single change and then keep everything else exactly the same (style, lighting, composition).',
        'Never reference Google Search or live data — this body has no grounding.',
      ],
      defaultSafeguards: [PRESERVE_INTENT_SAFEGUARD],
    },
  },
  // docs/model-api-references/kling-4-0-image.md: one still at 2K or 4K; each @ in the prompt must
  // name an attached picture (the start rewrites the app's @names to Kie's @image_N), and text to
  // render goes in quotation marks.
  'kling-4.0-image': {
    modelId: 'kling-4.0-image',
    label: 'Kling Image 4.0',
    medium: 'image',
    plannerMode: 'structured-image',
    compilerProfile: 'narrative',
    budget: { targetWords: [40, 150] },
    strategyRules: [
      'Treat Kling Image 4.0 as a photographic still engine: subject, setting, composition, lighting, then style, in plain descriptive sentences.',
      'Keep every @name the user wrote exactly as written and never add one: each @ must name an attached picture, or the run is refused.',
      'With reference pictures, say what each named picture contributes (subject, product, style) and which traits must stay fixed.',
      'Put any words to render inside quotation marks, with their placement.',
      'Fold avoidances into positive phrasing; there is no negative-prompt field.',
    ],
    workflowRules: [
      'If stillImageModel is kling-4.0-image, write subject, setting, composition, lighting and style as plain sentences and keep @names verbatim.',
    ],
    plannerNotes: [
      'Up to ten reference pictures; a name in the prompt must match an attached picture.',
      'Aim for 40–150 words once compiled.',
    ],
    textRenderingRules: [
      'If the user requests readable text, keep the exact words inside quotation marks and give a placement; never paraphrase the copy.',
    ],
    agent: {
      id: 'kling-image-4-photographer',
      label: 'Kling Image 4.0 photographer',
      strategyRules: [
        'Concrete nouns and lighting beat adjectives; one clear subject per still.',
      ],
      defaultSafeguards: [
        { code: 'named_references_verbatim', message: 'Keep Kling Image 4.0 @names exactly as the user wrote them, and add none.' },
      ],
    },
  },
};

// ─── Video playbooks ─────────────────────────────────────────────────────────

const VIDEO_PLAYBOOKS: Record<string, EnhancerPlaybook> = {
  'kling-3.0/video': {
    modelId: 'kling-3.0/video',
    label: 'Kling 3.0 Video',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'kling-shot',
    // Kie's kling-3.0/video page: the prompt 2,500 characters, each shot of `multi_prompt` 500,
    // and each @element counted as 37 (ugc-mobile/lib/model-catalog/provider-prompt-limits.ts).
    budget: { targetWords: [60, 200], maxChars: 2500, maxShotChars: 500, elementMentionChars: 37 },
    audioBehavior: 'optional',
    inlineExclusions: true,
    ownsShotLabels: true,
    strategyRules: [
      'Treat Kling 3.0 like a cinematic shot engine: prose direction that opens on the subject — who, with two or three visible traits — then the visible action in order, the scene, the camera, the lighting and the mood. Only a multi-shot sequence opens on its setting.',
      'One camera move per shot (a house rule), named with framing, direction, and speed ("slow push-in from a medium shot") — say what the viewer sees, since the bare word "cinematic" names nothing.',
      'Chain actions chronologically with "then", "as", or "while"; never stack simultaneous verbs.',
      'In multi-shot work every shot is a prompt of its own, at most 500 characters and 1 to 12 seconds long, five shots at most: give each one new beat, and repeat the subject descriptors word-for-word across shots.',
      'When sound is enabled, name the speaker and pair the line with them, the delivery in parentheses after the name — Barista (warmly): "line" — bind an action to the speaker first, and never use pronouns for speakers. Speech is native in English, Chinese, Japanese, Korean and Spanish; tag an accent or dialect on the speaker when it matters.',
      'When sound is enabled, the ambient sound is part of the scene: write it in audioCue as one sentence.',
      'If frames are attached, describe only what changes from the frame plus the camera path.',
      'There is no negative-prompt field. Something the creator said must not appear goes in exclusions as a short phrase ("no on-screen text"); everything else is said as what should be there.',
    ],
    workflowRules: [
      'If primaryModel is kling-3.0-video, write cinematic shot prompts with clear camera direction, atmosphere, and continuity.',
      'If primaryModel is kling-3.0-video in multi-shot mode, make every shot stand on its own while preserving recurring subject and style anchors.',
    ],
    plannerNotes: [
      'For single-shot, keep the plan focused on one premium scene.',
      'For multi-shot with a current shot index, plan the sequence lightly but go deepest on the current shot.',
      'Overpacking is the top multi-shot failure: at most two named subjects and one beat per shot.',
    ],
    agent: {
      id: 'kling-video-director',
      label: 'Kling video director',
      strategyRules: [
        'Build prompts as filmable shot directions: subject, precise motion, scene, camera/framing, lighting/atmosphere, and audio when sound is enabled.',
        'For image-to-video, let the frame carry appearance and focus the prompt on movement, camera path, and environmental motion.',
        'For multi-shot, keep each shot self-contained, duration-aware, and continuity-safe; avoid overloading short shots with multiple story beats.',
        'When sound is enabled, name who speaks each line and put the action before the speech.',
      ],
      defaultSafeguards: [
        { code: 'duration_aware_motion', message: 'Keep Kling motion simple enough for the selected duration.' },
        { code: 'shot_continuity', message: 'Preserve recurring subject and scene anchors across Kling shots.' },
      ],
    },
  },
  'kling-3.0-turbo': {
    modelId: 'kling-3.0-turbo',
    label: 'Kling 3.0 Turbo',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'single-clip',
    budget: { targetWords: [50, 150], maxChars: 2300 },
    audioBehavior: 'always',
    strategyRules: [
      'Treat Kling 3.0 Turbo as a single-shot speed tier: one scene, one continuous action arc, one camera move — never a shot list.',
      'Always include explicit motion unfolding over time; a purely static description is its top failure mode.',
      'Every Turbo clip comes back with an audio track and there is no switch for it: end with the sound — ambience, an effect, or a spoken line in quotes with its speaker named — or ask for quiet room tone and no music.',
      'Match action scope to duration: one beat under 6 seconds, at most two beats above 8.',
      'Keep subject wardrobe and appearance details tight — the speed tier drifts on long prompts.',
      'Fold avoidances into positives ("steady framing, clean background"); there is no negative field.',
    ],
    workflowRules: [
      'If primaryModel is kling-3.0-turbo, write one single-scene prompt with one action arc and one named camera move.',
    ],
    plannerNotes: ['Iterate here, then re-render hero shots on Kling 3.0 Pro with the same prompt.'],
    agent: {
      id: 'kling-turbo-sprinter',
      label: 'Kling Turbo sprinter',
      strategyRules: [
        'For image-to-video, prompt only the delta from the start frame: motion, expression, camera, environmental change.',
      ],
      defaultSafeguards: [
        { code: 'single_clip_focus', message: 'Keep Turbo prompts to one scene, one action arc, one camera move.' },
      ],
    },
  },
  'kling-o3': {
    modelId: 'kling-o3',
    label: 'Kling O3',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'kling-shot',
    // kling/v3-omni-*: each shot of `multi_prompt` 512 characters (provider-prompt-limits.ts).
    budget: { targetWords: [60, 220], maxChars: 3000, maxShotChars: 512 },
    audioBehavior: 'optional',
    strategyRules: [
      'Treat Kling O3 as the omni shot-list engine: prefix shots as "Shot 1 (2s):" with "Cut to" transitions, and give each shot one beat and one camera instruction.',
      'Reference every named subject as @Name spelled exactly as its element name; introduce each subject in its first shot with a minimal role phrase, then keep the mention verbatim.',
      'Element references carry appearance — never re-litigate wardrobe or looks the references already pin.',
      'Write inline dialogue as @Name says, "line" with a tone adverb, and add a per-shot Audio: line for ambience or effects when sound is on.',
      'In reference mode give every reference one job ("background", "style") — unassigned references blend.',
      'Trim adjectives before trimming structure — the prompt cap is tight for a shot list.',
    ],
    workflowRules: [
      'If primaryModel is kling-o3, write labeled shots with @element mentions, one beat and one camera move each, plus per-shot audio cues.',
    ],
    plannerNotes: [
      'At most two named subjects and four shots for reliable pacing at 15 seconds (a house pacing rule: Kie takes up to six shots of 1 to 12 seconds each).',
      'Durations across shots must sum to the selected total.',
    ],
    agent: {
      id: 'kling-o3-showrunner',
      label: 'Kling O3 showrunner',
      strategyRules: [
        'Fold avoidances into positive phrasing; there is no negative-prompt field.',
      ],
      defaultSafeguards: [
        { code: 'element_names_verbatim', message: 'Keep @element names spelled exactly as registered.' },
      ],
    },
  },
  'veo-3.1': {
    modelId: 'veo-3.1',
    label: 'Veo 3.1',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'veo',
    budget: { targetWords: [60, 150] },
    audioBehavior: 'always',
    strategyRules: [
      'Treat Veo 3.1 like a one-scene-per-clip model: do not chain multiple distinct events into one short prompt.',
      'Write flowing prose in the official order — camera, subject, action, context, style and ambiance — and keep every element tied to the one scene.',
      'Use exactly one camera-movement term and one framing term from the trained vocabulary (dolly, tracking, crane, slow pan, POV; wide shot, close-up, low angle).',
      'Avoid quotation marks for dialogue. If speech is needed, structure it as Character says: line — and append (no subtitles).',
      'Always script the audio: dialogue if any, then SFX and ambient noise cues — unspecified audio gets invented by the model.',
      'A server-side rewriter always runs on Veo: fill the slots precisely and give it nothing to invent — no padding.',
      'If continuity matters across shots, repeat only the necessary recurring character or product anchors.',
    ],
    workflowRules: [
      'If primaryModel is veo-3.1, keep every clip focused on one scene with explicit subject, action, context, camera, and ambience.',
      'If primaryModel is veo-3.1 and dialogue matters, describe it without quoted speech so the model does not try to render on-screen text.',
    ],
    plannerNotes: [
      'For multi-shot, the planner may produce a shot list, but the final compiled prompt should only emit the current shot unless no shot index is available.',
      'For image-to-video, emphasize motion between frames, not static frame redescription.',
      'Cap speech at roughly fifteen words per 8-second clip.',
      'Put the spoken line only in the dialogue field — never repeat it inside action or shot fields.',
    ],
    agent: {
      id: 'veo-31-director',
      label: 'Veo 3.1 director',
      strategyRules: [
        'Use a director-style structure: cinematography, subject, action, context, style/ambience, and audio.',
        'Keep every short clip focused on one moment; split complex sequences instead of chaining many events.',
        'For first/last frames, describe the transition mechanics, continuity, and camera path between frames.',
        'Write dialogue as speaker-attributed lines without quotation marks to reduce accidental rendered text.',
      ],
      defaultSafeguards: [
        { code: 'one_scene_per_clip', message: 'Keep Veo prompts focused on one clear scene or transition.' },
        { code: 'dialogue_without_quotes', message: 'Avoid quoted dialogue in Veo prompts.' },
      ],
    },
  },
  'gemini-omni-video': {
    modelId: 'gemini-omni-video',
    label: 'Gemini Omni Video',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'single-clip',
    budget: { targetWords: [40, 120] },
    audioBehavior: 'always',
    strategyRules: [
      'Treat Gemini Omni as a multimodal editor that multi-shots by default: unless the user asks for a montage, open with "In a single unbroken scene".',
      'Cover the six dimensions briefly — shot framing and motion, style, lighting, location, action, and on-screen text or its absence; structure beats length.',
      'Camera words act as technical commands here: push in, locked off, dolly zoom, orbit — one movement per shot.',
      'When a reference video is attached, write an edit instruction, not a scene description: one change plus "Keep everything else the same."',
      'Describe the soundtrack in prose and state "No dialogue" when none is wanted; put negatives in plain prose — there is no negative-prompt field.',
      'Refer to attached imagery by role ("starting from the supplied first frame") and describe only what changes and moves.',
    ],
    workflowRules: [
      'If primaryModel is gemini-omni-video, cover framing, style, lighting, location, action, and audio in a few structured sentences.',
    ],
    plannerNotes: [
      'Timing cues use natural language ("after 3 seconds…") matched to the chosen duration.',
      'Name one primary subject and keep it the stated focus of the clip.',
    ],
    agent: {
      id: 'gemini-omni-editor',
      label: 'Gemini Omni editor',
      strategyRules: [
        'It infers better than it imagines — references beat adjectives; restraint wins.',
      ],
      defaultSafeguards: [
        { code: 'single_scene_default', message: 'Force a single unbroken scene unless a montage is requested.' },
      ],
    },
  },
  'seedance-1.5-pro': {
    modelId: 'seedance-1.5-pro',
    label: 'Seedance 1.5 Pro',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'seedance',
    budget: { targetWords: [60, 200] },
    audioBehavior: 'optional',
    strategyRules: [
      'Treat Seedance 1.5 Pro like a layered video prompt model: subject, movement, environment, camera, style, and sound, each explicit.',
      'Quantify motion with degree adverbs and body parts ("first rotates slowly, then stops"); externalize emotion as physical behavior, never abstractions.',
      'Write camera moves as start-frame, movement with amplitude, end-frame — one instruction per shot.',
      'Use fixed-lens guidance when the camera must stay static ("fixed camera, static shot") and strip every movement verb; otherwise describe camera motion deliberately.',
      'Only script dialogue, effects, or music when audio is enabled; give speakers a description, a delivery note, and a named language for anything beyond English or Chinese.',
      'Sequence multi-shot work as "Shot N:" with "Cut to" — never timestamps on this generation.',
      'If images are attached, describe how the scene evolves from them instead of restating them.',
    ],
    workflowRules: [
      'If primaryModel is seedance-1.5-pro, layer action, environment, camera intent, pacing, and optional audio explicitly.',
      'If primaryModel is seedance-1.5-pro and the camera should stay static, say so clearly instead of leaving camera behavior ambiguous.',
    ],
    plannerNotes: [
      'The compiled prompt can be slightly more descriptive because Seedance responds well to layered scene instructions.',
      'Audio cues should only appear when sound is enabled — and then BGM generates by default, so say "no music" when silence matters.',
    ],
    agent: {
      id: 'seedance-15-layered-director',
      label: 'Seedance 1.5 layered director',
      strategyRules: [
        'Layer action, environment, camera intent, pacing, and optional audio explicitly.',
        'If fixed lens is enabled, compile camera language as static or locked rather than drifting or handheld.',
        'Close with positive constraints: no subtitles, no watermark, stable picture.',
      ],
      defaultSafeguards: [
        { code: 'fixed_lens_respected', message: 'Respect fixed-lens mode when it is enabled.' },
      ],
    },
  },
  'seedance-2': {
    modelId: 'seedance-2',
    label: 'Seedance 2',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'seedance',
    budget: { targetWords: [60, 250] },
    audioBehavior: 'optional',
    inlineExclusions: true,
    ownsShotLabels: true,
    strategyRules: [
      'Treat Seedance 2 like a reference-driven video model: plain instructions in the order things happen — who, what they do, where, the light, the camera — not ad copy.',
      'Do not rely on time stamps on this generation: exact timing is unreliable, so the order of the sentences carries the order of events.',
      'One camera movement per shot — asking for a push, a pan and a track together makes the picture unstable — and slow, small, continuous movements over sprints and big jumps.',
      'Name every attached file by its kind and its place in the upload order — Image 1, Image 2, Video 1, Audio 1 — with the one job it has ("Image 1 is the creator", "Video 1 gives the camera movement only") plus carve-outs ("do not use the background from Image 1"); keep any @handle the creator wrote exactly as written.',
      'Sound is a switch on this model, on by default. When the run has it on, script the soundscape — dialogue in quotes with a speaker and tone, named effects and music mood — or write "no BGM" explicitly; when the run has it off, write nothing about sound.',
      'Keep one fixed label per character and append an anti-duplicate constraint after casts ("Do not generate duplicate characters").',
      'Use edit verbs ("strictly edit", "change A to B") only for edit intents and "reference" only for style or motion transfer — the verb steers task routing.',
      'Fewer, cleaner references beat maxed limits: around four or five assets total.',
    ],
    workflowRules: [
      'If primaryModel is seedance-2, describe the reference-aware scene with explicit action, environment, camera intent, pacing, and audio.',
      'If primaryModel is seedance-2 and the scene should stay visually anchored, call out the locked camera or reference continuity directly.',
    ],
    plannerNotes: [
      'Seedance 2 works best when the plan stays tied to the connected reference assets and the final action beat remains easy to follow.',
      'Write no "Shot 1:" label in any field: a single clip is one shot. The app closes the prompt itself with what the creator ruled out and, for a talking clip, with the guide’s ban on subtitles, so write no ban outside exclusions.',
    ],
    agent: {
      id: 'seedance-2-reference-director',
      label: 'Seedance 2 reference director',
      strategyRules: [
        'Treat attached image, video, and audio references as first-class generation controls.',
        'State how references should guide identity, product details, camera continuity, motion timing, or audio style.',
        'Avoid inventing unrelated visual details when references already establish the scene.',
        'Keep the final action beat easy to follow across 4 to 15 seconds.',
      ],
      defaultSafeguards: [
        { code: 'reference_grounding', message: 'Ground Seedance 2 prompts in the attached reference assets.' },
      ],
    },
  },
  'seedance-2-fast': {
    modelId: 'seedance-2-fast',
    label: 'Seedance 2 Fast',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'seedance',
    budget: { targetWords: [40, 150] },
    audioBehavior: 'optional',
    inlineExclusions: true,
    ownsShotLabels: true,
    strategyRules: [
      // ByteDance documents one prompt grammar for the three Seedance 2.0 tiers (Fast and Mini
      // differ in resolution, speed and price), so the rules are Seedance 2's, written tighter.
      'Treat Seedance 2 Fast and Mini as Seedance 2 at a draft tier: the same grammar, written tighter — plain instructions in the order things happen, not ad copy.',
      'Fit the action to the clip (a house rule from published tests, where a four-beat brief was squeezed at 5 seconds): up to about 6 seconds is one continuous moment of at most two beats; 10 seconds or more can hold three.',
      'One camera movement for the clip — asking for a push, a pan and a track together makes the picture unstable on every Seedance 2 tier.',
      'Prefer slow, small, continuous movements: name the body part and how far or how fast it moves, and show a feeling as something the person visibly does.',
      'Do not rely on time stamps: exact timing is unreliable on this generation, so the order of the sentences carries the order of events.',
      'Keep named people to three or fewer; past four the model loses count of who is who.',
      'Name an attached file by its kind and its place in the upload order — Image 1, Image 2, Video 1, Audio 1 — with the one job it has ("Image 1 is the woman"), and keep any @handle the creator wrote exactly as written.',
      'Sound is a switch, on by default: with it on, script the sound briefly or write "no BGM"; with it off, write nothing about sound.',
      'Keep the prompt text portable so the user can re-render on Seedance 2 verbatim.',
    ],
    workflowRules: [
      'If primaryModel is seedance-2-fast, keep the prompt short, reference-aware, and focused on one clear action beat.',
    ],
    plannerNotes: [
      'Seedance 2 Fast prefers compact instructions with just enough detail to preserve the reference assets and the intended motion.',
      'Write no "Shot 1:" label in any field: a single clip is one shot. The app closes the prompt itself with what the creator ruled out and, for a talking clip, with the guide’s ban on subtitles, so write no ban outside exclusions.',
    ],
    agent: {
      id: 'seedance-2-fast-reference-director',
      label: 'Seedance 2 Fast reference director',
      strategyRules: [
        'Favor one clean action beat over dense camera language or layered story events.',
        'Preserve reference motion and timing when a reference video is attached.',
      ],
      defaultSafeguards: [
        { code: 'compact_reference_prompt', message: 'Keep Seedance 2 Fast prompts compact and reference-aware.' },
      ],
    },
  },
  // ByteDance's Seedance 2.5 prompt guide (BytePlus, updated 2026-12-15, read 2026-12-16): asset
  // bindings, a one-sentence summary, the plot as a shot list or a timeline ("either format"), and
  // notes on what stays the same throughout. Its longest worked example is a shot list, "Shot 1
  // (0-3s):", each shot with its own `Dialogue (speaker): "…"`, which the shot-script compiler
  // writes; until then the timeline held every line for an audio line after the last beat.
  'seedance-2-5': {
    modelId: 'seedance-2-5',
    label: 'Seedance 2.5',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'shot-script',
    budget: { targetWords: [100, 700] },
    audioBehavior: 'optional',
    // The guide's negatives are for subtitles and sound ("No subtitles", "No BGM"), with a block
    // of looks to exclude in one of its examples: a creator's own go in the prompt.
    inlineExclusions: true,
    ownsShotLabels: true,
    strategyRules: [
      'Treat Seedance 2.5 as the long-form shot-list model: a one-sentence summary (subject, location, event, style, camera approach), the asset bindings, the overall style, then the plot as one shot per beat. The app writes the shot list ("Shot 1 (0-3s):"), numbering the beats and giving them their seconds end to end, so write no labels or time stamps yourself.',
      'Plan one beat per 2–5 seconds, roughly seven to ten for a 30-second clip, each with its shot size and one camera movement; too much in one beat brings extra cuts or a dropped plot point.',
      'A line someone says goes in the dialogue of the shot it is said in, with the speaker and, where the delivery matters, the emotion ("Grandmother (voice trembling)"): the app writes it in the guide’s own forms. To keep burnt-in subtitles away, never repeat a line\'s words after it, and give no single word a tone of its own. Pair any voice reference with a verbal timbre description.',
      'Bind every reference with one purpose sentence in upload order, and map casts explicitly ("Images 1-2 are Character 1"), repeating each character’s fixed traits at major beats.',
      'Negative constraints are officially supported for subtitles and sound ("no subtitles", "no BGM") and for a list of looks to exclude; everything else stays positive. The app closes the prompt with what the creator ruled out and, for a talking clip, the guide’s ban on subtitles, so write no ban outside exclusions.',
      'Use edit or extension trigger verbs ("replace…", "extend backward…") only when the user wants editing or extension.',
      'When the run has sound on, script its sound in audioCue: the ambience, the effects tied to what makes them, and music only when the creator wants it.',
    ],
    workflowRules: [
      'If primaryModel is seedance-2-5, write a summary, asset bindings, and one beat per shot with its camera and its line; the app writes the shot list.',
    ],
    plannerNotes: [
      'Scale words to duration: roughly 100–250 for clips up to 10 seconds, 300–700 for 30-second timelines.',
      'Never use timestamps for high-frequency actions — use point cues ("at the 5-second mark…").',
    ],
    agent: {
      id: 'seedance-25-timeline-director',
      label: 'Seedance 2.5 timeline director',
      strategyRules: [
        'Do not restate what a strictly-referenced asset already carries; fully describe any subject without a reference.',
      ],
      defaultSafeguards: [
        { code: 'gap_free_timeline', message: 'Keep Seedance 2.5 timelines continuous and matched to the duration.' },
      ],
    },
  },
  'wan-2.7': {
    modelId: 'wan-2.7',
    label: 'Wan 2.7',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'single-clip',
    budget: { targetWords: [60, 200] },
    audioBehavior: 'always',
    strategyRules: [
      'Treat Wan 2.7 by its own official rewriter’s rules: entity, scene, motion, camera, then at most four aesthetic settings (time of day, light source, shot size, camera angle, composition).',
      'Describe motion as an unfolding process with speed and direction; if the user gave no motion, add a subtle one plus background motion (drifting clouds, wind in leaves).',
      'One camera instruction per clip; if the user specified a camera move, do not also add a camera-angle keyword.',
      'Never add new subjects and never write literary mood prose ("a scene full of energy").',
      'Audio generates by default: script the voice line with emotion, tone, and speed, plus effects and music style — or the model invents a soundtrack.',
      'Append "Generate a single-shot video." for single-scene clips — natural language is the official shot control.',
      'Rewrite impossible asks (legible in-video text, named real people, more than one scene change, word-accurate lip-sync) into achievable equivalents.',
    ],
    workflowRules: [
      'If primaryModel is wan-2.7, write entity, scene, motion, camera, and up to four aesthetic settings, then script the audio.',
    ],
    plannerNotes: [
      'For image-to-video output dynamics only, under 100 words, deleting every clause that restates the input image.',
      'For reference runs address assets positionally ("image 1", "video 1") with one role each.',
    ],
    agent: {
      id: 'wan-27-film-director',
      label: 'Wan 2.7 film director',
      strategyRules: [
        'A server-side extender already runs — deliver final-form precision, never padding.',
        'About one beat per five seconds of runtime (a house pacing rule; Alibaba gives no rate).',
      ],
      defaultSafeguards: [
        { code: 'single_shot_control', message: 'State the shot structure in natural language for Wan.' },
      ],
    },
  },
  'hailuo-2.3': {
    modelId: 'hailuo-2.3',
    label: 'Hailuo 2.3',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'bracket-camera',
    budget: { targetWords: [40, 180], maxChars: 1900 },
    audioBehavior: 'none',
    strategyRules: [
      'Treat Hailuo 2.3 as an image-to-video storyteller: write only the motion delta — an eight-word subject anchor matching the image, then the action sequenced with "then", "as", and "while".',
      'Camera direction uses MiniMax bracket commands — [Push in], [Truck left], [Pan right], [Static shot] — at most three commands combined per bracket (MiniMax’s recommendation), and moves in sequence in the order they are written.',
      'Never re-describe what the start image already shows, and never request framing that contradicts it.',
      'One subject transformation maximum — conflicting mid-prompt subject changes cause morphing.',
      'No quality-word spam ("8k", "masterpiece") — it oversaturates the output.',
      'This route has no audio: never write speech lines; express emotion visually.',
      'For anime inputs, name the style once ("hand-drawn anime style preserved") to hold line quality.',
    ],
    workflowRules: [
      'If primaryModel is hailuo-2.3, write the motion delta with bracketed camera commands like [Push in] and no frame re-description.',
    ],
    plannerNotes: [
      'An upstream prompt optimizer likely runs — clean prose, no token tricks.',
    ],
    agent: {
      id: 'hailuo-motion-animator',
      label: 'Hailuo motion animator',
      strategyRules: [
        'Fold avoidances into positive phrasing; there is no negative-prompt field.',
      ],
      defaultSafeguards: [
        { code: 'bracket_camera_grammar', message: 'Use MiniMax bracket camera commands for Hailuo.' },
      ],
    },
  },
  'minimax-h3': {
    modelId: 'minimax-h3',
    label: 'MiniMax H3',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'h3-fields',
    // Kie and MiniMax take 7,000 characters (provider-prompt-limits.ts). The word target is ours.
    budget: { targetWords: [80, 400], maxChars: 6500 },
    // MiniMax's own API has a switch for audio; Kie's H3 pages say it cannot be turned off.
    audioBehavior: 'always',
    strategyRules: [
      'Write MiniMax H3 the three fields its own prompt guide defines; the app writes their labels, the shot marks and the cut times. sceneGoal opens the first shot: the overall style and the first composition in one sentence ("Live-action, a medium-wide shot of a street bakery before sunrise.").',
      'Plan the clip as shots, one per beat, and cut only where something new must be shown; otherwise move the camera. For every shot after the first, startState is the framing the camera cuts to, as a short phrase ("a close-up of the steaming loaf").',
      'Write the camera as an action inside the shot: the move, then its size and speed where they are not ordinary ("The camera pushes in with small amplitude at slow speed.", "The camera holds a static shot.").',
      'Anyone who speaks gets an id in order of speaking, (S1), (S2). A line goes in the dialogue of the shot it is said in, as the speaker with a few words on the voice the first time and their id, "says", and the line in quotes — The baker, a calm woman with a slightly raspy voice (S1), says: "line" — word for word and never translated, one speaker at a time, about thirty spoken words a clip at most. dialogueLanguage is the language the line is in, as one English word ("English", "Spanish").',
      'audioCue is the soundscape: one to four sentences of ambience and physical sounds, with no speech and no music. music is a score from outside the scene: instruments, tempo and dynamics in one to three sentences, no mood words, or empty for none. The clip always has sound.',
      'ambience is the light and the look, written in the first shot. pacing and continuityAnchors are not written for this model: leave them empty and put what matters in the shots.',
      'In reference mode write one "controls" sentence per asset in array order — "Image 1 controls Character A’s identity. Video 1 controls body movement and timing only." — and forbid cross-transfer explicitly.',
      'One visual style per generation; never mix photoreal and anime. Say what a viewer sees and hears in place of "cinematic" or "dynamic".',
      'Write every field in English, whatever language the creator wrote in; only a spoken line and words shown on the picture stay in their own language.',
    ],
    workflowRules: [
      'If primaryModel is minimax-h3, write a style-and-composition opener, one shot per beat with its camera as an action, the soundscape, and per-reference control sentences.',
    ],
    plannerNotes: [
      'Change one variable per iteration (pose or outfit or camera), not several.',
    ],
    agent: {
      id: 'minimax-h3-conductor',
      label: 'MiniMax H3 conductor',
      strategyRules: [
        'Avoid the words "cinematic" and "dynamic" as camera direction — name real moves.',
      ],
      defaultSafeguards: [
        { code: 'audio_always_scripted', message: 'Always script the H3 soundscape — audio renders unconditionally.' },
      ],
    },
  },
  'happyhorse-1.1': {
    modelId: 'happyhorse-1.1',
    label: 'HappyHorse 1.1',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'single-clip',
    // Alibaba and Kie take 5,000 characters, or 2,500 of Chinese (archive memo 01): a Chinese
    // character is counted as two. The word target stays short: short prompts work best.
    budget: { targetWords: [40, 160], maxChars: 4800, hanCharsCountTwice: true },
    audioBehavior: 'always',
    strategyRules: [
      'Treat HappyHorse 1.1 as a one-shot dialogue model: one shot, one action arc, one camera move per generation, written as Kling-style prose (setting, subject, action, camera, light).',
      'Audio is always generated: script the speech — speaker, quoted line, and the language named ("says in Japanese: …") — or write "No dialogue, ambient sound only."',
      'Use front-facing, uncluttered framing for dialogue shots — lip-sync drifts on crowded compositions.',
      'Cite references as "the [described object] in [Image 1]" numbered in upload order, one role per image.',
      'Avoid on-screen text entirely — it garbles on this model.',
      'Prefer clips of ten seconds or less for physics-heavy scenes; artifacts grow past that.',
      'Chinese prompts are first-class — never translate a user’s Chinese prompt.',
    ],
    workflowRules: [
      'If primaryModel is happyhorse-1.1, write one prose shot with named-language dialogue or an explicit no-dialogue line.',
    ],
    plannerNotes: [
      'The compiler enforces a conservative character cap — overflow is silently truncated by the provider.',
    ],
    agent: {
      id: 'happyhorse-dialogue-director',
      label: 'HappyHorse dialogue director',
      strategyRules: [
        'Fold exclusions inline ("no extra products, no text"); there is no negative-prompt field.',
      ],
      defaultSafeguards: [
        { code: 'named_language_dialogue', message: 'Name the spoken language for HappyHorse dialogue.' },
      ],
    },
  },
  'grok-imagine-video': {
    modelId: 'grok-imagine-video',
    label: 'Grok Imagine Video',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'single-clip',
    budget: { targetWords: [30, 120] },
    audioBehavior: 'always',
    strategyRules: [
      'Treat Grok Imagine Video like a concise single-clip model: open with subject plus one kinetic action and exactly one camera move in 20–30 words.',
      'Every clip ships with generated audio: close with an Audio line — quoted dialogue for lip-sync, explicit effects and ambience, and "no music" unless music is wanted — or the model invents a soundtrack.',
      'About one action beat per six seconds of duration (a house pacing rule; xAI gives no rate); for long clips describe a simple progression, not ten events.',
      'For image-to-video, describe only what changes; dialogue-led clips do better as text-to-video than from a locked first frame.',
      'One or two subjects maximum — multi-subject choreography drifts.',
      'Always write in English (endpoint constraint), and never write mode words like "spicy" into the prompt — mode is a parameter.',
    ],
    workflowRules: [
      'If primaryModel is grok-imagine-video, write one concise clip direction with subject, action, camera, mood, and a closing Audio line.',
    ],
    plannerNotes: [
      'Keep dialogue under about ten words per six seconds.',
    ],
    agent: {
      id: 'grok-imagine-video-director',
      label: 'Grok Imagine video director',
      strategyRules: [
        'Keep the action achievable within the selected duration and avoid multi-shot sequencing.',
        'No negative prompts; phrase avoidances positively ("steady tripod framing").',
      ],
      defaultSafeguards: [
        { code: 'single_clip_focus', message: 'Keep Grok video prompts focused on one filmable clip.' },
        { code: 'audio_always_scripted', message: 'Always script the Grok video audio track.' },
      ],
    },
  },
  'wan-3.0': {
    modelId: 'wan-3.0',
    label: 'Wan 3.0',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'shot-script',
    // Kie takes 20,000 characters (provider-prompt-limits.ts). The word targets are ours.
    budget: {
      targetWords: [60, 220],
      maxChars: 19000,
      wordsBySeconds: [[5, 40, 90], [15, 90, 220], [30, 200, 450]],
    },
    audioBehavior: 'optional',
    inlineExclusions: true,
    strategyRules: [
      'Write Wan 3.0 in the order its own guide gives: sceneGoal is the overall description in one sentence, environment and ambience the scene and its style, then one shot per beat, each with its subject, its motion and its framing.',
      'A clip over about 6 seconds is a run of shots of two to five seconds each, end to end; the app numbers them and gives them their seconds. A short clip, or one the creator wants as a single take, is one shot, and the app says so to the model.',
      'Describe motion as it unfolds, with speed and direction, and one camera move per shot; for a still camera write "Fixed shot, camera static".',
      'A line someone says goes in the dialogue of the shot it is said in, as the speaker, "says", the delivery in parentheses and the line in quotes — Maya says (laughing): "line" — one line per speaker, each speaker under one label and never a pronoun.',
      'Sound is a switch. With it on, sound effects and any music style go in audioCue. With it off, write nothing about sound.',
      'Something the creator said must not appear goes in exclusions as a short phrase ("no background music", "no subtitles"); never repeat there what the prompt already says should be there.',
      'In reference runs address the attachments positionally as Image1, Video1 and Audio1 in the order they are attached, one role each; frames and references never mix.',
      'Describe a real person by look and role, never by name; keep lettering to a few short words, which render only approximately.',
    ],
    workflowRules: [
      'If primaryModel is wan-3.0, write an overall description, then one shot per beat with its motion and camera, and script the audio only when sound is on.',
    ],
    plannerNotes: [
      'With a start frame, write only the motion and the camera: the frame carries the subject, the scene and the style.',
      'A frame pair is a start and an end: describe the path between them, not either picture.',
    ],
    agent: {
      id: 'wan-30-film-director',
      label: 'Wan 3.0 film director',
      strategyRules: [
        'Deliver final-form precision, never padding.',
        'Positional references (Image1, Video1, Audio1) are the only handle the model reads.',
      ],
      defaultSafeguards: [
        { code: 'positional_references', message: 'Address Wan 3.0 references as Image1, Video1 and Audio1.' },
      ],
    },
  },
  'pixverse-v6': {
    modelId: 'pixverse-v6',
    label: 'PixVerse V6',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'single-clip',
    // PixVerse's own guide: 50 to 80 words in three sentences; Kie takes up to 5,000 characters.
    budget: { targetWords: [50, 80], maxChars: 4800 },
    audioBehavior: 'optional',
    strategyRules: [
      'Write three plain sentences, the way PixVerse’s guide does: the subject with two or three visible traits, its one action and the place; then one camera move with where it starts and ends, plus one light or lens cue; then what stays steady, said as a result ("the lighting stays the same").',
      'Put the core action in the first sentence. Keep one subject transformation at most and one scene; a longer clip is a simple progression ("first…, then…"), never timestamps.',
      'In reference runs keep every @name the user wrote exactly as written, with a space or a mark after it: the provider matches @name to the attached picture; describe what the named subject does, not what it looks like.',
      'For a start frame or a frame pair describe only what changes and the path between the frames; never restate the pictures.',
      'When audio is on, close with one Audio line of named sounds; a spoken line goes in dialogue as its language, the speaker, the tone in brackets and the words in quotes ("English dialogue: the chef (warm): \"Coming right up!\""), short, one speaker, and the app writes it as its own sentence before the Audio line. When it is off, write nothing about sound.',
      'Write a style as visible traits (flat cel shading, thick outlines, film grain), never a bare style word; replace "cinematic", "epic", "stunning", "fast", "8k" and other praise with what is seen.',
      'No negative list; phrase what must not happen as the result that holds.',
    ],
    workflowRules: [
      'If primaryModel is pixverse-v6, write three plain sentences — subject, action and place; one camera move and one light or lens cue; what stays steady — keep @names verbatim, and add an Audio line only when sound is on.',
    ],
    plannerNotes: [
      'Fifty to eighty words, about 120 at most: PixVerse treats extra adjectives as harm, not help.',
      'Up to seven named references; a name in the prompt must match an attached reference. V6 Max takes no references: in a Max run there are no @names.',
    ],
    agent: {
      id: 'pixverse-v6-director',
      label: 'PixVerse V6 director',
      strategyRules: [
        'Plain, concrete sentences beat adjectives; the model follows nouns and verbs.',
      ],
      defaultSafeguards: [
        { code: 'named_references_verbatim', message: 'Keep PixVerse @names exactly as the user wrote them.' },
      ],
    },
  },
  // docs/model-api-references/kling-4-0.md: audio is always generated (no clip is sent), each
  // @ in the prompt must name an attached picture, and a run lasts 3 to 30 seconds. Kling's 4.0
  // user guide (kling.ai, 2026-11-04, read 2026-12-16) lays a prompt out as the assets' roles,
  // the overall setting, a sequence of events in segments of seconds ("0–3 seconds: …"), then the
  // audio, which the shot-script compiler writes; until then it was one paragraph.
  'kling-4.0': {
    modelId: 'kling-4.0',
    label: 'Kling 4.0',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'shot-script',
    // Kie takes 8,000 characters. The words follow the clip's length (a house scale: Kling's guide
    // gives none, and asks for the details that change the result over a pile of adjectives).
    budget: { targetWords: [60, 220], maxChars: 7500, wordsBySeconds: [[5, 40, 100], [15, 90, 250], [30, 180, 350]] },
    audioBehavior: 'always',
    // The guide asks for what should appear, and names no subtitles and no background music as
    // the exclusions worth writing, since the model may add both: a creator's own go in the prompt.
    inlineExclusions: true,
    ownsShotLabels: true,
    // Its examples open a segment on the cut into it ("3–7 seconds: Cut to …").
    writesCuts: true,
    strategyRules: [
      'Write Kling 4.0 as its own guide lays a prompt out: the overall setting first (the place and its textures, the visual style, the camera’s tone), then the sequence of events as one beat per segment of the clip, then the sound. The app writes each segment’s seconds ("0-5s:"), so write no time stamps.',
      'Give each beat what is seen, the action and the emotion, then its camera: framing, direction and speed ("slow push-in"). Write concrete visuals (side light outlining the bottle, worn edges on the table), never "premium" or "cinematic".',
      'Kling 4.0 splits a sequence into shots by itself. Where the creator asks for a cut, give the shot before it a transition that says so ("Cut to a close-up of her hands"): the app writes it where the next segment starts, as Kling\'s own examples do. Leave the transition empty where no cut is asked for, and write a clip of one beat as one continuous shot.',
      'Audio is always generated: script it in audioCue (the ambience, the effects, music, or "no background music" when the creator wants none). A line someone says goes in the dialogue of its beat, in the language it is spoken in, with the speaker and how it is said ("Mia (warm, unhurried)"); one speaker at a time.',
      'With reference pictures, the overview says what each @name is and what of it to keep. Keep every @name the user wrote exactly as written and never add one: each @ must name an attached picture, or the run is refused.',
      'With a start frame, and an end frame, describe only what changes and the path between them, never the pictures themselves.',
      'Describe what should appear rather than what should not. The app closes the prompt with what the creator ruled out and, for a talking clip, a ban on subtitles, so write no ban outside exclusions.',
    ],
    workflowRules: [
      'If primaryModel is kling-4.0, write the overall setting, one beat per segment with its camera, and the always-on sound; keep @names verbatim.',
    ],
    plannerNotes: [
      'Three to thirty seconds (Kling 4.0 Flash: up to twenty).',
      'Up to ten reference pictures; say what each named subject does and what of it to keep, not what it looks like.',
    ],
    agent: {
      id: 'kling-4-director',
      label: 'Kling 4.0 director',
      strategyRules: [
        'For a frame pair the frames carry appearance: spend the words on motion, camera path and sound.',
      ],
      defaultSafeguards: [
        { code: 'named_references_verbatim', message: 'Keep Kling 4.0 @names exactly as the user wrote them, and add none.' },
        { code: 'duration_aware_motion', message: 'Keep Kling 4.0 motion simple enough for the selected duration.' },
      ],
    },
  },
  // docs/model-api-references/vidu-q4.md: every run starts from a start frame or 1–15 pictures,
  // which the model reads by order; audio follows the sound toggle; 3 to 16 seconds.
  'vidu-q4': {
    modelId: 'vidu-q4',
    label: 'Vidu Q4',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'single-clip',
    // Vidu and Kie cap a prompt at 20,000 characters; published Q4 prompts run 250 to 400 words
    // with timed beats (archive memo 13), so the target leaves room for a long clip's beats.
    budget: { targetWords: [60, 200], maxChars: 19000 },
    audioBehavior: 'optional',
    strategyRules: [
      'Treat Vidu Q4 as an image-led single-clip director: every run starts from a start frame or reference pictures, so the prompt carries motion, camera and sound, not appearance.',
      'With a start frame, describe only what moves and changes from it and the camera path; never restate the picture.',
      'With reference pictures, say what each named subject does and how they meet in one scene; keep every @name exactly as written, since the legend sent beside the prompt binds it to its picture, and say once which details must stay recognisable.',
      'Q4 may cut by itself: keep one continuous camera path ("one connected move, no cuts") unless the creator asks for a cut, and then write the cut inside the action as a sentence.',
      'Write the beats in the order they happen with "then", one action each, five at most for a long clip; no time stamps.',
      'When sound is on, close with one Audio line tying each effect to what makes it, and "no music" unless music is wanted; a spoken line goes in dialogue (the speaker, the words in quotes and the tone, one speaker at a time), which the app writes as its own sentence before that line. When it is off, write nothing about sound.',
      'Write a style as visible traits (cel shading, thick outlines, 35mm film grain), never a bare style word; give the light a direction.',
      'Phrase avoidances positively; there is no negative-prompt field. A closing "No text or captions." is the one negative line worth writing.',
    ],
    workflowRules: [
      'If primaryModel is vidu-q4, write motion, camera and sound for the attached frame or pictures, keep @names verbatim, and add an Audio line only when sound is on.',
    ],
    plannerNotes: [
      'Up to fifteen reference pictures; a run with neither a start frame nor a picture cannot start.',
    ],
    agent: {
      id: 'vidu-q4-animator',
      label: 'Vidu Q4 animator',
      strategyRules: [
        'Plain, concrete sentences beat adjectives; describe action and camera in the order they happen.',
      ],
      defaultSafeguards: [
        { code: 'named_references_verbatim', message: 'Keep Vidu @names exactly as the user wrote them.' },
      ],
    },
  },
  // docs/model-api-references/happywan.md: Wan 3.0's body and Image1 / Video1 / Audio1 grammar,
  // with clips of 2 to 45 seconds; audio follows the sound toggle.
  'happywan': {
    modelId: 'happywan',
    label: 'HappyWan',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'shot-script',
    // Kie takes 20,000 characters (provider-prompt-limits.ts). The word targets are ours: the
    // vendor's guide gives none, only examples that grow with the clip.
    budget: {
      targetWords: [60, 240],
      maxChars: 19000,
      wordsBySeconds: [[5, 40, 90], [15, 90, 220], [45, 200, 500]],
    },
    audioBehavior: 'optional',
    inlineExclusions: true,
    strategyRules: [
      'Write HappyWan a director’s brief, in the order its own guide lays one out. sceneGoal is the overview: one sentence naming the kind of video, its central event and its tone. environment and ambience set the place, the people and the look for the whole clip. Each shot then gives its shot size and angle, who does what, and its camera move.',
      'A clip over about 6 seconds is a run of shots, one per beat, each with room for its action and any line said in it; the app numbers the shots and gives them their seconds. A short clip, or one the creator wants as a single take, is one shot.',
      'Name a camera move by where the frame starts, how it moves (direction and speed) and where it ends, and say what a viewer sees in place of "cinematic" or "epic".',
      'A line someone says goes in the dialogue of the shot it is said in, as the speaker, how they say it in parentheses, and the line in quotes — Baker (softly): "line" — at about five English words a second at most; the app sets it after the shot’s action in the marks the model reads.',
      'Sound is a switch. With it on: each sound effect goes in audioCue in braces ({metal shutter rattling}, {a single bell chime}), and music is named by mood, genre, instruments and tempo. With it off, write nothing about sound.',
      'Words on the picture are possible: quote them exactly in straight quotes and say where they sit.',
      'Something the creator said must not appear goes in exclusions as a short phrase ("no subtitles", "no background music"); everything else is said as what should be there.',
      'In reference runs address the attachments positionally as Image1, Video1 and Audio1 in the order they are attached, one role each, saying what to take from each and what to ignore; frames and references never mix.',
      'Keep names, outfits and props word for word the same from shot to shot, and say what triggers any change. Describe a real person by look and role, never by name.',
    ],
    workflowRules: [
      'If primaryModel is happywan, write an overview sentence, the overall setup, then one shot per beat with its camera, and script the audio only when sound is on.',
    ],
    plannerNotes: [
      'With a start frame, write only what moves and the camera: the frame carries the look.',
      'A frame pair is a start and an end: describe the path between them, not either picture.',
    ],
    agent: {
      id: 'happywan-film-director',
      label: 'HappyWan film director',
      strategyRules: [
        'Deliver final-form precision, never padding: the model takes the prompt as written.',
        'Positional references (Image1, Video1, Audio1) are the only handle the model reads.',
      ],
      defaultSafeguards: [
        { code: 'positional_references', message: 'Address HappyWan references as Image1, Video1 and Audio1.' },
      ],
    },
  },
  // docs/model-api-references/ltx-2-5.md: text or a start frame, 1–5,000 characters, native audio
  // always on ("Text inside quotes is spoken as dialogue"). Kie's field text says "Shot 1 / Shot 2"
  // for several shots; Lightricks' own guides say numbered shot lists underperform and write each
  // cut as a sentence (archive memo 14). On Kie the labelled form of one three-shot prompt invented
  // a spoken line ("…start with the 1st one") and put the customer's raincoat on the chef, where
  // the prose form kept each shot's subjects apart and spoke nothing (paid test T6, 2026-12-15).
  'ltx-2.5-fast': {
    modelId: 'ltx-2.5-fast',
    label: 'LTX 2.5',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'prose-cuts',
    // Lightricks' own enhancer writes 150 to 220 words in one paragraph; Kie takes 5,000 characters.
    budget: { targetWords: [100, 220], maxChars: 4800 },
    audioBehavior: 'always',
    strategyRules: [
      'Write one flowing paragraph in the present tense, in Lightricks’ order: the shot (scale and viewpoint), the scene (place, the light and where it comes from, palette, textures, atmosphere), the action from start to finish with a verb in every sentence, the characters with two or three fixed traits, the camera movement, then the sound.',
      'State the camera in every shot, "static frame" included, and keep the camera’s move and the subject’s move in separate clauses.',
      'For deliberate cuts, two to four at most, make each cut a shot of its own with its action and camera, and name how it cuts in ("hard cut", "match cut", "dissolve"): the app writes it as a sentence ("A hard cut to a close-up of…"). After a cut restate the scale, angle, subjects and light, repeating each character’s traits word for word, since a pronoun does not carry anyone across a cut. Never number the shots ("Shot 1:", "Shot 2:").',
      'Audio is always generated and cannot be switched off: name each sound with the visible thing that makes it; a spoken line goes in the dialogue of the shot it is said in, with who says it, how, and the language or accent when it is not English, after a short pause. For quiet, write it into the scene ("a beat of silence", "the music drops"), never "no audio".',
      'With a start frame describe only what moves, the camera and the sound, as one continuous take with no cuts unless the creator asked for one; never re-describe the picture.',
      'Keep any on-screen text short and prominent: LTX does not hold letters steady.',
      'Fold avoidances into positive phrasing; there is no negative-prompt field.',
    ],
    workflowRules: [
      'If primaryModel is ltx-2.5-fast or ltx-2.5-pro, write one paragraph — shot, scene and light, action, characters, camera, sound — with cuts as sentences and dialogue in quotes.',
    ],
    plannerNotes: [
      'Six to twenty seconds on Fast, six to ten on Pro: a few clear actions, never a crowded frame.',
      'Up to about 300 words when the clip has two to four shots or spoken lines (our stretch of Lightricks’ 150 to 220); under 5,000 characters; text inside quotes is spoken.',
    ],
    agent: {
      id: 'ltx-25-director',
      label: 'LTX 2.5 director',
      strategyRules: [
        'Write what the camera sees and hears, in order; dialogue goes in quotes.',
      ],
      defaultSafeguards: [
        { code: 'quoted_dialogue', message: 'Keep LTX 2.5 spoken lines inside quotation marks.' },
      ],
    },
  },
  // docs/model-api-references/kling-4-5-preview.md: text, or a start frame with an optional end
  // frame, 3 to 45 seconds, audio always generated, Kie's prompt cap 52,000 characters (22,000
  // when none of it is English). Kling's page for the model (kling.ai/feature/kling-4-5-preview,
  // read 2026-12-17) takes a prompt of up to 16,000 tokens that sets the shot order, the framing,
  // changes of view, each character's actions, the lines and the pacing, a multi-shot sequence
  // written in order with where it cuts, and each speaker's language and accent; it still
  // publishes no prompt guide. Runware's and Pika's guides (read 2026-12-16) agree. The layout is
  // the sectioned brief of the two long prompts the owner judged to have made good films (shared
  // 2026-12-17; their shape and our summary in archive/kling-4-5-director-brief-2026-12-17/README.md):
  // the film, its look, its characters by name, the place and its rules, the camera's character,
  // then the shots, each with its own seconds, the sound and the rules every frame keeps.
  // The craft rules (a story with a turn, hits that land and are felt, quiet beats, close-ups and
  // views from above among the moving shots, fighters who move differently, techniques called in
  // the language asked for, an aftermath) come from two AI anime fight reels the owner pointed at
  // and the briefs that made the owner’s best films on this model (2026-12-17, frame by frame; our summary
  // in archive/kling-4-5-action-craft-2026-12-17/README.md). Named franchise characters: Kling's
  // safety check refused one brief three times while it named them and passed it once they were
  // descriptive names with the same looks (2026-12-17).
  'kling-4.5-preview': {
    modelId: 'kling-4.5-preview',
    label: 'Kling 4.5 Preview',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'sectioned-brief',
    // Under the 20,000 Kie takes from a prompt with no English in it. The two briefs ran about 630
    // words for 15 seconds and 1,350 for 35; a 5-second shot needs a few sections.
    budget: {
      targetWords: [150, 900],
      maxChars: 19000,
      // The model's showcase fights run 555 to 1,130 words for 15 to 45 seconds, and the second
      // writer needs about 30 s for 1,000 words (2026-12-17): a long brief stops at 1,000.
      wordsBySeconds: [[5, 80, 220], [10, 150, 400], [15, 250, 650], [25, 400, 950], [45, 600, 1000]],
    },
    audioBehavior: 'always',
    inlineExclusions: true,
    ownsShotLabels: true,
    strategyRules: [
      'Write Kling 4.5 Preview a director’s brief: what the film is, its look and light, its characters, the place and the rules of its world, how the film is shot, the first frame, then the shots in order, each with its own seconds, how things move and weigh, the sound, and the rules every frame keeps. The app writes the section headings and the time stamps: fill the fields.',
      'Length, shape and resolution are the app’s settings and win over the text: never write them into a field.',
      'Name each character once in capitals with a full look: size and build, face, hair, clothes and their colours, props, how they move, and any power or change of form with what it looks like, led by five or six features anyone would know them by at a glance, shape and colour first. Use exactly that name in every shot, and say what must not change between shots (outfits, wounds and dirt that stay once they appear, which side of the screen each one holds). A character from an existing film, show, game or comic gets a descriptive name instead of theirs (THE SWORDSMAN, THE LIGHTNING FIGHTER) with their look in full: the model refuses briefs that name them.',
      'A clip of ten seconds or more with action or a story in it tells a small story with a turn: set it up, build, turn it (the upper hand changes, a plan fails, something breaks or is lost), peak, and land on an ending picture. A change in the weather or the light can mark the turn (rain starts, the sun goes down). A shorter clip still shows a clear before and after. A product shot, a turntable or a mood piece needs no turn: let it build to its best view.',
      'Cut as the story needs and give every shot its own seconds: a fast shot runs 1.5 to 2 seconds, an establishing shot or a held reaction 4 to 7, and the seconds add up to the clip. Action cuts often, about one shot every 3 to 4 seconds, with fast shots among them and its densest exchanges written as continuous takes of 5 to 7 seconds that carry several moves each. For one long take, write a single shot and let the camera carry every change of place.',
      'Open each shot on its camera: framing, height, lens or angle, and the move ("A low wide-angle camera arcs around the table"). Then the action in order, every strike, catch or throw readable and landing where it is aimed, and how the shot ends so the next starts from there. For handheld, describe the operator: a slight overshoot when the subject stops, focus pulled by hand, natural inertia.',
      'Change the view from shot to shot: extreme close-ups of eyes, hands and what they hold; a view from straight above; a low tracking shot skimming the ground; a tilted angle that rolls with a falling body; things passing right in front of the lens; slow motion on the biggest impact; a high wide shot that shows the place and the distance between people. Hide cuts inside flashes, dust, smoke or splashes.',
      'Say where the camera holds still (an impact, a reaction) and where silence falls, by shot; a quiet moment gets its seconds as surely as a fast one. Break bursts of action with short still beats, a face reacting in close-up or a wide shot where only the weather moves, so each burst lands harder.',
      'In a fight every hit reads in order: the wind-up, the strike, a flash or sparks on contact, the reaction (a stagger, a roll, a skid, a crash into something) and the recovery. Give each fighter a way of moving of their own (heavy and sweeping, fast and straight, acrobatic) so the two never blur; let both attack and both get hit; carry the fight through the place (the ground, walls, roofs, water); keep the damage where it lands; and escalate from blades to signature techniques to the strongest last. A big hit can cut to an impact frame of its own, a single black-and-white or coloured-silhouette frame, the one moment the camera holds still. In drawn animation give the two a timing of their own as well (one barely moving, drawn on twos; the other wild, on ones). Draw blood as glossy ink-black liquid and signs and screens as plain colour blocks, as the model’s showcase fights do.',
      'When fighters use named techniques, or the creator asks for called attacks or spoken lines without giving the words, write the words: each line in the shot it is said in, in the language asked for and in its own script (Japanese in kana and kanji, never in romaji), with the speaker and how they say it.',
      'Action and story clips end on an aftermath: a beat of stillness after the last clash or event, then a final picture that shows who won or what changed, or a punchline that pays off a detail planted early.',
      'Compose a wide frame off-centre, as the model’s showcase briefs do: the subject on a third, the action on a diagonal, something blurred in the foreground for depth. In an ultrawide frame keep the subject small and let the width carry the place; in a vertical one keep the subject centred and close. When no one else appears, say how many characters there are ("Exactly two characters: MIRA and THE COURIER.").',
      'Audio is always generated and cannot be switched off: write the music or that there is none, the ambience, the effects tied to what makes them, and where silence falls. A spoken line gives the speaker, how they say it and its language, and the words in quotes, in the shot it is said in.',
      'Constraints are rules every frame keeps, written as what to do ("every character looks as described in every shot"); what the creator ruled out goes in exclusions, never in constraints.',
      'With a start frame the picture is given: leave the first frame and the place to it, name the characters without describing what the frame shows, and write what moves, where the camera goes and how the clip ends; with an end frame too, write the path between them and end "as in the last frame".',
      'With reference pictures, tie each character, prop or place to its picture at its first mention ("MIRA, from @mira, the same face and red coat") and say what to keep; describe only what the pictures do not show, and give the action, the camera and the light in words. Keep every @name exactly as the user wrote it and never add one: the app turns each into the place of its picture.',
    ],
    workflowRules: [
      'If primaryModel is kling-4.5-preview, fill the sectioned brief: the scene, style, lighting, characters, location and its rules, the camera, the first frame, the shots with their seconds, physics, audio and constraints.',
    ],
    plannerNotes: [
      'Three to forty-five seconds: a short clip fills a few fields and one or two shots; a long one fills the brief, with a shot for every change of view.',
      'When the creator’s prompt is already a brief with sections or timed shots, carry every detail into its field, keep their names and their timings as the shots’ seconds, and add only what is missing.',
      'A prompt with only a story in plain sentences is valid: the model fills in what is left open. Every choice the creator made goes into the brief so the model does not choose it again.',
      'Up to nine reference pictures, or a start frame with an optional end frame, never both.',
    ],
    agent: {
      id: 'kling-45-director',
      label: 'Kling 4.5 Preview director',
      strategyRules: [
        'Keep each shot to the moves its seconds can hold; a long clip is a progression of shots, never a pile of simultaneous verbs.',
      ],
      defaultSafeguards: [
        { code: 'duration_aware_motion', message: 'Keep Kling 4.5 Preview beats matched to the selected duration.' },
      ],
    },
  },
  // docs/model-api-references/pixverse-v7.md: PixVerse's own V7 prompt guide and its 60-second
  // guide (pixverse.ai/en/blog, both dated 2026-12-13, read 2026-12-19), with Runware's V7 guides
  // (read 2026-12-19) for a start frame and named references. Kie takes 20,000 characters, and
  // audio follows the sound toggle at no extra charge. The guide lays a prompt out as the format
  // and a one-sentence concept, the subjects that stay fixed, beats as time ranges with the camera
  // route, the sound, and the exclusions last: the timeline compiler's order.
  'pixverse-v7': {
    modelId: 'pixverse-v7',
    label: 'PixVerse V7',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'timeline',
    // Neither guide gives a word count: V7 follows the whole structure of a long prompt, and extra
    // length belongs in timed beats, not in adjectives. The words grow with the clip (a house
    // scale, from the guides' examples).
    budget: {
      targetWords: [60, 260],
      maxChars: 19000,
      wordsBySeconds: [[5, 50, 110], [15, 90, 200], [30, 150, 300], [60, 220, 420]],
    },
    audioBehavior: 'optional',
    // Both guides close a prompt on what to leave out (no captions, no logos, no voice-over).
    inlineExclusions: true,
    ownsShotLabels: true,
    writesCuts: true,
    strategyRules: [
      'Write PixVerse V7 as its own guide lays a prompt out: open on what the clip is in one sentence (the format and the concept), then what stays fixed (the subjects with their visible traits and the props), then the beats in order with the camera’s route through them, then the sound. The app writes each beat’s seconds: fill the beats, never write time stamps.',
      'Each beat is one clear visual decision: what is seen and the action, then the camera as a physical move tied to the subject and a moment of the action ("tracks beside her as she jumps", "cranes up and back"). The route must be one a real camera could take.',
      'A clip the creator wants as one take is written as stages of one camera movement, never cuts. Where the creator asks for cuts, the shot before each one names it as its transition; a long clip (up to sixty seconds) is a few connected shots of about seven or eight seconds with a small cast and fixed geography.',
      'When audio is on, write the sound as named sources tied to the action that makes them ("the click of the cabinet door"), the music by genre, tempo and instruments and whether it leads or sits under the scene, or that there is none. A spoken line goes in dialogue with the speaker and how they say it, in the language it is spoken in, one speaker at a time. When audio is off, write nothing about sound.',
      'With reference pictures, say what to keep from each @name and describe only what is new. Keep every @name exactly as the user wrote it, followed by a space, and never add one: the provider matches each to its picture.',
      'With a start frame the picture carries the look: write the motion, the camera and the sound, refer to subjects by role ("she", "the bottle"), and let the camera line say how the clip ends.',
      'Name a style by its medium and marks (ink outlines and flat shading, clay with fingerprints and stepped motion), never a bare style word; replace "cinematic", "epic" and other praise with what is seen. Never call a shot one take and then describe cuts.',
      'What the creator ruled out goes in exclusions, which the app writes last as one sentence; write no ban anywhere else.',
    ],
    workflowRules: [
      'If primaryModel is pixverse-v7, write the concept, what stays fixed, one beat per segment with its camera route, and the sound when it is on; keep @names verbatim.',
    ],
    plannerNotes: [
      'Three to sixty seconds; sixty is labelled beta by PixVerse, so keep a long clip to a few connected shots.',
      'Up to ten named reference pictures, or one start frame, never both.',
    ],
    agent: {
      id: 'pixverse-v7-director',
      label: 'PixVerse V7 director',
      strategyRules: [
        'If a subject drifts, fewer characters and fewer camera moves hold it; merge beats that repeat.',
      ],
      defaultSafeguards: [
        { code: 'named_references_verbatim', message: 'Keep PixVerse @names exactly as the user wrote them, and add none.' },
        { code: 'duration_aware_motion', message: 'Keep PixVerse V7 beats matched to the selected duration.' },
      ],
    },
  },
  // docs/model-api-references/muse-video-2-0.md: Meta's own "Video Generation Prompting: Best
  // Practices" (dev.meta.ai/docs/skills/muse-video-2-guide.md, linked from Meta's 2026-12-16
  // launch post; read 2026-12-19), with Runware's and fal's Muse Video 2 guides (read 2026-12-19).
  // Audio is always generated; the start sends the prompt with each picture's @name as @ImageN.
  // Meta's showcase prompts open on the look, then timed beats, then the sound, with "Hard cut to"
  // at a scene change: the timeline compiler's order.
  'muse-video-2.0': {
    modelId: 'muse-video-2.0',
    label: 'Muse Video 2.0',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'timeline',
    // Kie takes 32,000 characters, held under the app's 20,480 ceiling. Meta warns that heavy
    // rewriting makes results worse: the words stay close to the creator's (a house scale).
    budget: {
      targetWords: [50, 220],
      maxChars: 19000,
      wordsBySeconds: [[5, 40, 100], [10, 60, 160], [20, 100, 230], [30, 140, 280]],
    },
    audioBehavior: 'always',
    writesCuts: true,
    ownsShotLabels: true,
    strategyRules: [
      'Write Muse Video 2.0 like a brief for a crew on set, in the order Meta’s own prompts use: who and where, with the look and the light, then the beats in order with what the camera does in each, then the sound. The app writes each beat’s seconds: fill the beats, never write time stamps.',
      'Keep the creator’s own wording and add only what is missing: Meta’s guide says heavy rewriting makes results worse. Say what should be seen in positive terms, and never name something only to rule it out, since naming it can make it appear.',
      'About ten seconds suits it best. A longer single take suits one continuous action with few beats; for a scene change the beat after it opens on a hard cut, and each shot holds about three seconds or more.',
      'Audio is always generated: write the sound as what makes it and when (a click as the handle locks), the music or "no music", and "no speech" when no one should talk, since characters may talk unasked. A spoken line goes in dialogue once, in quotes, with the speaker named beside it and how they say it; the action it cues is a sentence of its own.',
      'With reference pictures, say at each subject’s first mention which picture it comes from and what to keep of it ("the woman from @hero, the same face and the green coat"), then call the subject by name. Keep every @name exactly as the user wrote it and never add one: the app turns each into the place of its picture. A clip that must open on a picture says so plainly ("The clip opens exactly on @hero.").',
      'Camera: say what stays in frame and whether the camera holds or tracks; big or fast moves cost detail, and a static camera on a sprint rarely works.',
      'Words on a surface are quoted exactly, with the surface they sit on, and stay unchanged as the camera moves. Write no production notes ("add a title later"): everything written is rendered.',
    ],
    workflowRules: [
      'If primaryModel is muse-video-2.0, write who and where with the look, one beat per segment with its camera, and the always-on sound; keep @names verbatim.',
    ],
    plannerNotes: [
      'Four to thirty seconds at 720p; about ten is the sweet spot.',
      'Up to ten reference pictures; with many people in the shot faces and props are more likely to drift.',
    ],
    agent: {
      id: 'muse-video-2-director',
      label: 'Muse Video 2.0 director',
      strategyRules: [
        'Fewer, clearer beats beat a crowded script: results vary between takes, and a simple brief holds.',
      ],
      defaultSafeguards: [
        { code: 'named_references_verbatim', message: 'Keep Muse Video @names exactly as the user wrote them, and add none.' },
        { code: 'preserve_user_intent', message: 'Keep the creator’s own wording; add only what is missing.' },
      ],
    },
  },
  // docs/model-api-references/magi-2.md: Sand AI's MAGI-2, 4 to 30 seconds at 1080p, its sound
  // behind a switch at no extra charge. The grammar is Kie's page for the model (numbered shots,
  // lines in quotes, a "Sound:" line, a reference named by what it shows, a subject's key details in
  // every shot) and Runware's six MAGI-2 guides, all read 2026-12-24 (one clause a decision, a
  // recurring character described once before the first shot, shots whose seconds add up to the clip,
  // each sound tied to what makes it, what to leave out last): the shot-script compiler's order. Sand
  // AI's README names two prompt templates of its own, for its open 10-second preview (MAGI-2-preview).
  // They are not followed: both write a JSON caption, the text one far longer than ours and in
  // affirmative wording only, where Kie and Runware write prose shot briefs for the hosted model. No
  // paid run has compared them (magi-2.md).
  'magi-2': {
    modelId: 'magi-2',
    label: 'MAGI-2',
    medium: 'video',
    plannerMode: 'structured-video',
    compilerProfile: 'shot-script',
    // Kie takes 15,000 characters. Neither Kie nor Runware gives a word count, so the words follow the
    // clip's length on a house scale, from their examples: 70 to 145 words at about 8 seconds, 160 to
    // 215 at 15, 215 to 260 at 30. Sand AI's template for its preview asks for more at 10 seconds: 350
    // to 700 words for one or two segments, 900 to 1,500 for five or six.
    budget: {
      targetWords: [70, 280],
      maxChars: 14500,
      wordsBySeconds: [[5, 50, 130], [10, 90, 220], [15, 130, 280], [30, 200, 400]],
    },
    audioBehavior: 'optional',
    // Runware's guides close the sound on what to leave out (no music, no voices, no subtitles). Kie's
    // page asks for no such line, and Sand AI's text template for its preview avoids negatives.
    inlineExclusions: true,
    ownsShotLabels: true,
    writesCuts: true,
    strategyRules: [
      'Write MAGI-2 a short shot brief with a sentence for each decision: what the clip is for and who is in it, then the action, the camera, the light and the look. The app writes each shot’s number and seconds ("Shot 1 (0-5s):") and the sound’s label: fill the fields.',
      'Open sceneGoal on what the clip is ("A product demo for a robot vacuum"), which sets the register better than style adjectives, and describe a recurring character there once (age, hair, clothes, what they carry). In every shot call them by their @name, or by the same two or three details that pick them out ("the gray-bearded man in the canvas apron"), so the cuts keep one person.',
      'A shot holds one or two actions and one camera move. A clip of a single beat is one continuous shot; a longer story is a few shots, each with a framing of its own (close-up, wide, medium) and enough seconds for its action.',
      'Tie the camera to the subject and give the move an end point: "follows the robot at floor level", "pushes in to a close-up of the zipper pull". Keep every motion at a speed a camera operator could follow: very fast motion is where this model breaks a path or loses continuity, so choreograph a chase or a fight as clear separate moves.',
      'When sound is on, write audioCue as what the viewer hears, each sound with the action that makes it ("gravel crunching under her boots"), and the music by instruments and mood, or "no music". When sound is off, write nothing about sound.',
      'A spoken line goes in dialogue with a speaker the viewer can pick out by sight and how the voice sounds ("The woman in the yellow raincoat (warm, unhurried)"), in the language it is spoken in, one speaker at a time. Write the words exactly: translate a line yourself rather than asking for it in another language.',
      'With reference pictures, clips or tracks, give each one job and say what to keep from it, never what it looks like: keep every @name the creator wrote exactly as written and add none; call a clip or a track by its kind and place, "Video 1", "Audio 1" ("take only the camera move from Video 1").',
      'With a start frame, open on one sentence that agrees with what the frame shows, then write only what moves, the camera and the sound. With an end frame too, write the change between the two in order, and hold the camera still where both share a framing.',
    ],
    workflowRules: [
      'If primaryModel is magi-2, write what the clip is and who is in it, one shot per beat with its framing and one camera move, and the sound when it is on; keep @names verbatim.',
    ],
    plannerNotes: [
      'Four to thirty seconds at 1080p; past ten seconds plan the shots, since what is left open the model fills on its own.',
      'Frames or references, never both in one run: up to ten pictures, five clips and five tracks.',
    ],
    agent: {
      id: 'magi-2-director',
      label: 'MAGI-2 director',
      strategyRules: [
        'One decision per sentence: a brief whose clauses each say one thing is followed more closely than a pile of adjectives.',
      ],
      defaultSafeguards: [
        { code: 'named_references_verbatim', message: 'Keep MAGI-2 @names exactly as the user wrote them, and add none.' },
        { code: 'duration_aware_motion', message: 'Keep MAGI-2 shots matched to the selected duration.' },
      ],
    },
  },
};

// ─── Motion-transfer playbooks ───────────────────────────────────────────────

const MOTION_PLAYBOOKS: Record<string, EnhancerPlaybook> = {
  'kling-2.6': {
    modelId: 'kling-2.6',
    label: 'Kling 2.6 Motion Control',
    medium: 'motion',
    plannerMode: 'legacy-text',
    budget: { targetWords: [15, 60], maxChars: 2400 },
    strategyRules: [
      'Kling 2.6 motion control divides labor strictly: the video owns choreography, the image owns identity, the prompt owns context — never describe the motion, dance, gesture timing, or tempo.',
      'Write who the character is (wardrobe, age, role — consistent with the image, reinforcing not contradicting), where they are, the lighting, and the style.',
      'Environment swaps are the feature: the prompt may place the performance anywhere ("on a spotlit theater stage with dramatic shadows").',
      'Secondary elements may be added ("a corgi runs in, circling her feet") but never a second performing character.',
      'Add a stability clause: "stable background, consistent lighting, no distortion."',
      'Never write motion negations ("don’t move the arms") — redirecting reference motion causes fighting and jitter.',
      'If the user’s raw prompt is choreography, strip it and keep only identity, setting, and style words.',
    ],
    workflowRules: [
      'If motionModel is kling-2.6, keep the prompt focused on identity, environment fit, and deformation avoidance rather than new choreography.',
    ],
    plannerNotes: ['One to three sentences is the right size.'],
    agent: {
      id: 'kling-motion-context-writer',
      label: 'Kling motion context writer',
      strategyRules: [
        'Camera language only helps when character orientation follows the image; otherwise the camera follows the reference video.',
      ],
      defaultSafeguards: [
        { code: 'no_choreography', message: 'Never direct motion in motion-control prompts — the reference video owns it.' },
      ],
    },
  },
  'kling-3.0': {
    modelId: 'kling-3.0',
    label: 'Kling 3.0 Motion Control',
    medium: 'motion',
    plannerMode: 'legacy-text',
    budget: { targetWords: [15, 60], maxChars: 2400 },
    strategyRules: [
      'Kling 3.0 motion control handles nuanced identity and scene polish well when the prompt stays focused on realism, environment, and subject integrity.',
      'All Kling 2.6 motion rules apply: never describe the motion; write identity, environment, lighting, and style only.',
      'When the prompt is short, a closing steadiness line ("No distortion, the character’s movements are consistent with the video.") may follow; it is Kie’s default prompt text, not Kling’s guidance, so never let it replace the scene.',
      'Avoid extreme-expression directives ("screaming wildly") — a known face-warp trigger on this tier.',
      'If the character image contains multiple people, name which one ("the woman on the left") — otherwise the largest is auto-selected.',
    ],
    workflowRules: [
      'If motionModel is kling-3.0, keep the prompt focused on realism, subject integrity, and polished scene integration rather than new motion instructions.',
    ],
    plannerNotes: ['Route close-up faces and long takes here; keep 2.6 for cost.'],
    agent: {
      id: 'kling-motion-context-writer-v3',
      label: 'Kling 3.0 motion context writer',
      strategyRules: [
        'Prefer describing only lighting and mood when the background should come from one of the inputs.',
      ],
      defaultSafeguards: [
        { code: 'no_choreography', message: 'Never direct motion in motion-control prompts — the reference video owns it.' },
      ],
    },
  },
};

// ─── Audio playbooks ─────────────────────────────────────────────────────────

const AUDIO_PLAYBOOKS: Record<string, EnhancerPlaybook> = {
  'text-to-speech-turbo-2-5': {
    modelId: 'text-to-speech-turbo-2-5',
    label: 'ElevenLabs TTS Turbo 2.5',
    medium: 'audio',
    plannerMode: 'legacy-text',
    budget: { targetWords: [1, 700], maxChars: 4900 },
    strategyRules: [
      'This is script normalization, not creative rewriting: expand numerals, currencies, dates, abbreviations, and URLs into spoken words ("$4.99" becomes "four dollars ninety-nine cents", "Dr." becomes "Doctor").',
      'Never inject emotional stage directions — narrative cues like "she said angrily" get read aloud on this model; emotion comes from wording and punctuation only.',
      'Shape pacing with punctuation, and use sparse break tags like <break time="1.0s" /> only where a real pause belongs — too many destabilize the voice.',
      'Respell hard names and brand words phonetically in plain letters.',
      'Preserve the user’s meaning and sentence order exactly — this is their script, not a draft to rewrite.',
    ],
    workflowRules: [],
    plannerNotes: [],
    agent: {
      id: 'tts-script-normalizer',
      label: 'TTS script normalizer',
      strategyRules: ['Output only the normalized script text with no commentary.'],
      defaultSafeguards: [
        { code: 'no_stage_directions', message: 'Never add spoken-aloud stage directions to TTS scripts.' },
      ],
    },
  },
  'text-to-speech-multilingual-v2': {
    modelId: 'text-to-speech-multilingual-v2',
    label: 'ElevenLabs TTS Multilingual V2',
    medium: 'audio',
    plannerMode: 'legacy-text',
    budget: { targetWords: [1, 700], maxChars: 4900 },
    strategyRules: [
      'Apply the same script normalization as Turbo 2.5 — numbers, dates, symbols, and abbreviations expanded into words in the script’s own language.',
      'Never add stage directions; emotion comes from wording and punctuation.',
      'Keep the script’s language — never translate.',
      'Use sparse break tags for real pauses and phonetic respelling for hard names.',
    ],
    workflowRules: [],
    plannerNotes: [],
    agent: {
      id: 'tts-script-normalizer-multilingual',
      label: 'Multilingual TTS normalizer',
      strategyRules: ['Output only the normalized script text with no commentary.'],
      defaultSafeguards: [
        { code: 'no_stage_directions', message: 'Never add spoken-aloud stage directions to TTS scripts.' },
      ],
    },
  },
  'text-to-dialogue-v3': {
    modelId: 'text-to-dialogue-v3',
    label: 'ElevenLabs Text-to-Dialogue V3',
    medium: 'audio',
    plannerMode: 'legacy-text',
    // The creator's script is tagged, never shortened, so the target spans a long one; Kie takes
    // 5,000 characters (ElevenLabs calls about 2,000 a request reliable, archive memo 15).
    budget: { targetWords: [40, 700], maxChars: 4900 },
    strategyRules: [
      'Enhance dialogue for the v3 tag grammar: sparse lowercase bracket tags matched to each voice’s character — [whispers], [sighs], [laughs], [sarcastic], [excited] — never stacked.',
      'Punctuation is the pacing control: ellipses add weight and pauses, capitals add emphasis.',
      'Do not use SSML break tags — v3 rejects them; use punctuation instead.',
      'Keep each speaker turn substantial — very short turns produce inconsistent delivery.',
      'Preserve the user’s words and speaker structure; add tags and punctuation, never new lines of dialogue.',
    ],
    workflowRules: [],
    plannerNotes: [],
    agent: {
      id: 'dialogue-v3-tagger',
      label: 'Dialogue v3 tagger',
      strategyRules: ['Output only the tagged dialogue text with no commentary.'],
      defaultSafeguards: [
        { code: 'tags_not_lines', message: 'Add delivery tags, never new dialogue lines.' },
      ],
    },
  },
  'sound-effect-v2': {
    modelId: 'sound-effect-v2',
    label: 'ElevenLabs Sound Effect V2',
    medium: 'audio',
    plannerMode: 'legacy-text',
    budget: { targetWords: [5, 60], maxChars: 440 },
    strategyRules: [
      'Translate lay descriptions into audio-production vocabulary: foley, whoosh, braam, impact, ambience.',
      'Add material, environment, and dynamics ("metal door slam with a reverb tail in a concrete stairwell").',
      'One effect per generation — split multi-sound requests into separate prompts and enhance only the first.',
      'A production frame upgrades simple prompts: "high-quality, professionally recorded [effect], sound effects foley".',
      'Stay under 440 characters.',
    ],
    workflowRules: [],
    plannerNotes: [],
    agent: {
      id: 'sfx-foley-artist',
      label: 'SFX foley artist',
      strategyRules: ['Output only the sound-effect prompt with no commentary.'],
      defaultSafeguards: [
        { code: 'single_effect', message: 'Describe one sound effect per generation.' },
      ],
    },
  },
};

/**
 * A Seedream tier that ByteDance writes as it writes Seedream 5.0 Pro. Its guide (Seedream 4.0 to
 * 5.0, read 2026-12-14) gives Pro and Flash one prompt grammar, coordinate tags included, and
 * the Seedream 5.5 tutorial (updated 2026-12-11) says 5.5 is prompted as those two are. Kie
 * takes 5,000 characters from each (`provider-prompt-limits.ts`). So the tier reads Pro's rules
 * under its own name. Lite has no ByteDance prompt page at all and keeps the playbook it had.
 */
function seedream5ProGrammarTier(modelId: string, label: string, opening: string): EnhancerPlaybook {
  const pro = IMAGE_PLAYBOOKS['seedream-5-pro'];
  return {
    ...pro,
    modelId,
    label,
    strategyRules: [opening, ...pro.strategyRules.slice(1)],
    workflowRules: [
      `If stillImageModel is ${modelId}, write a production-ready layered brief with format, subject, composition, lighting, and style.`,
    ],
    agent: { ...pro.agent, id: `${modelId.replace(/\./g, '-')}-designer`, label: `${label} designer` },
  };
}

export const ENHANCER_PLAYBOOKS: Record<string, EnhancerPlaybook> = {
  ...IMAGE_PLAYBOOKS,
  'seedream-5-flash': seedream5ProGrammarTier(
    'seedream-5-flash',
    'Seedream 5 Flash',
    'Treat Seedream 5 Flash as a fast production image model for realistic people, products, multilingual typography, and precise edits.',
  ),
  'seedream-5.5': seedream5ProGrammarTier(
    'seedream-5.5',
    'Seedream 5.5',
    'Treat Seedream 5.5 as a production image model for realistic people, products, multilingual typography, and precise edits.',
  ),
  ...VIDEO_PLAYBOOKS,
  ...MOTION_PLAYBOOKS,
  ...AUDIO_PLAYBOOKS,
};

export function getEnhancerPlaybookById(selectedModel: string): EnhancerPlaybook | null {
  return ENHANCER_PLAYBOOKS[normalizeEnhancerModelId(selectedModel)] ?? null;
}

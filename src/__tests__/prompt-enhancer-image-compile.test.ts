import { describe, expect, it } from 'vitest';

import {
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  getPlannerResponseSchema,
  type EnhancerContext,
} from '@/lib/prompt-enhancer';

/**
 * How an image plan reads once compiled. The plans below have the shape the planner really
 * returned on 2026-12-14 (`npm run eval:enhancer -- --only "image edit"`), when "make her jacket
 * red" on an attached photo came back as 89 words that opened "The woman from input_file_0.png
 * with her jacket color edited to a vibrant crimson red, in Maintained exactly as shown in
 * input_file_0.png, Identical composition…" and closed "Preserve Preserve the woman's… Keep Keep
 * all elements…": a new scene, a file name the planner made up, and every label twice.
 *
 * Google's and OpenAI's own guidance for an edit is short: name the picture, make one change, end
 * on what stays the same (ai.google.dev image generation, "Editing"; OpenAI's image prompting
 * guide, "change only X" and "keep everything else the same"; both read 2026-12-14).
 */

const ONE_PICTURE: EnhancerContext = { referenceImageCount: 1 };

/** The live plan for "make her jacket red", with the two fields an edit is now planned in. */
const JACKET_EDIT = {
  operation: 'edit',
  change: 'Change her jacket to a vibrant crimson red',
  subject: 'The woman from input_file_0.png with her jacket color edited to a vibrant crimson red',
  setting: 'Maintained exactly as shown in input_file_0.png',
  composition: 'Identical composition and framing as input_file_0.png',
  cameraFraming: 'Eye-level medium portrait shot matching input_file_0.png',
  lighting: 'Consistent natural ambient light matching the original image',
  materialDetail: 'Rich red fabric texture with soft woven grain on the jacket',
  readableText: null,
  referenceAnchors: ["Preserve the woman's face, hair and pose", 'the background', 'Keep the lighting'],
  constraints: ['Keep all elements except the jacket color identical to input_file_0.png'],
  finish: 'Photorealistic portrait edit',
};

/** The live plan for "this bottle on a beach at sunset, product ad": a new scene around a reference. */
const BEACH_SCENE = {
  operation: 'create',
  change: '',
  subject: 'The product bottle from image_0 placed securely in fine sand',
  setting: 'A serene tropical beach during a golden hour sunset, with gentle waves lapping at the shore',
  composition: 'Hero center placement with a low horizon, creating an elegant commercial product display',
  cameraFraming: 'Low-angle close-up with sharp focus on the bottle and a soft, shallow depth of field',
  lighting: 'Warm golden hour sunlight backlighting the glass bottle and casting gentle reflections',
  materialDetail: 'Smooth glass surface with fine condensation droplets, resting in textured wet sand',
  readableText: null,
  referenceAnchors: ['Preserve exact bottle design, label and color from image_0'],
  constraints: ['Keep the bottle design identical to image_0', 'Do not add other products', 'no watermark'],
  finish: 'Crisp, polished commercial advertising photography with rich golden tones',
};

function compile(model: string, plan: Record<string, unknown>, context: EnhancerContext = ONE_PICTURE, prompt = 'make her jacket red'): string {
  return buildPromptEnhancementArtifacts('image', model, JSON.stringify(plan), context, prompt).compiledPrompt;
}

function words(text: string): number {
  return text.trim().split(/\s+/).length;
}

describe('an edit of an attached picture', () => {
  it('is the change and what stays the same, and nothing of a new scene (Nano Banana)', () => {
    const prompt = compile('nano-banana-2', JACKET_EDIT);

    expect(prompt).toBe(
      "Using the provided image, change her jacket to a vibrant crimson red. Keep the woman's face, hair and pose, the background, and the lighting exactly the same.",
    );
    expect(words(prompt)).toBeLessThanOrEqual(70);
  });

  it('opens on the change and says to change only that (GPT Image)', () => {
    const prompt = compile('gpt-image-2', {
      ...JACKET_EDIT,
      change: 'Remove the people in the background.',
      referenceAnchors: ['the main subject', 'the buildings', 'the lighting'],
    }, ONE_PICTURE, 'remove the people in the background');

    expect(prompt).toBe(
      'Using the provided image, remove the people in the background. Change only that. Keep everything else the same, including the main subject, the buildings, and the lighting.',
    );
    expect(prompt).not.toMatch(/Scene:|Subject:|Use case:/);
  });

  it.each(['nano-banana-2', 'nano-banana-3', 'seedream-5-pro', 'qwen3', 'flux-2-pro', 'z-image'])('%s gets the edit, not its scene template', (model) => {
    const prompt = compile(model, JACKET_EDIT);

    expect(prompt).toContain('change her jacket to a vibrant crimson red');
    expect(prompt).toMatch(/the same\.$/);
    expect(prompt).not.toContain('Photorealistic portrait edit');
    expect(prompt).not.toContain('input_file');
    expect(words(prompt)).toBeLessThanOrEqual(70);
  });

  it('with nothing named to keep, keeps everything else', () => {
    expect(compile('nano-banana-2', { ...JACKET_EDIT, referenceAnchors: [] })).toBe(
      'Using the provided image, change her jacket to a vibrant crimson red. Keep everything else exactly the same.',
    );
  });

  it('names no "provided image" where the change names its picture already', () => {
    const byHandle = compile('nano-banana-2', {
      ...JACKET_EDIT,
      change: 'Change the jacket of @model to crimson red',
    }, { referenceImageCount: 2, elementReferences: [{ handle: '@model', displayName: 'Model' }, { handle: '@dress', displayName: 'Dress' }] });
    const byOrder = compile('nano-banana-2', { ...JACKET_EDIT, change: 'In image 2, change the jacket to crimson red' }, { referenceImageCount: 2 });

    expect(byHandle.startsWith('Change the jacket of @model to crimson red.')).toBe(true);
    expect(byOrder.startsWith('In image 2, change the jacket to crimson red.')).toBe(true);
  });

  it('keeps the words the creator wants written', () => {
    const prompt = compile('nano-banana-2', {
      ...JACKET_EDIT,
      change: 'Replace the sign above the door',
      readableText: { exactText: 'OPEN LATE', placement: 'on the sign', treatment: 'white neon letters' },
    }, ONE_PICTURE, 'change the sign to say "OPEN LATE"');

    expect(prompt).toContain('"OPEN LATE"');
    expect(prompt).toMatch(/the same\.$/);
  });

  it('is compiled as a scene when no picture is attached, or the plan names no change', () => {
    const noPicture = compile('nano-banana-2', JACKET_EDIT, {});
    const noChange = compile('nano-banana-2', { ...JACKET_EDIT, change: '' });

    for (const prompt of [noPicture, noChange]) {
      expect(prompt).not.toContain('Using the provided image');
      expect(prompt).toContain('Rich red fabric texture');
    }
  });
});

describe('pictures brought together', () => {
  it('opens on how they come together, then the scene, then what stays', () => {
    const prompt = compile('nano-banana-2', {
      operation: 'combine',
      change: 'Dress the woman in @model in the dress from @dress, keeping her pose',
      subject: '',
      setting: 'a seamless studio background',
      composition: '',
      cameraFraming: 'medium full shot',
      lighting: 'soft studio light',
      materialDetail: '',
      readableText: null,
      referenceAnchors: ["Preserve the face, hair and pose from @model", 'the pattern and colour of @dress'],
      constraints: [],
      finish: '',
    }, { referenceImageCount: 2, elementReferences: [{ handle: '@model', displayName: 'Model' }, { handle: '@dress', displayName: 'Dress' }] }, 'put @dress on @model, same pose');

    expect(prompt.startsWith('Dress the woman in @model in the dress from @dress, keeping her pose.')).toBe(true);
    expect(prompt).toContain('in a seamless studio background, medium full shot, soft studio light.');
    expect(prompt).toMatch(/Preserve the face, hair and pose from @model and the pattern and colour of @dress\.$/);
    // The creator's own words are not written again as the subject.
    expect(prompt).not.toContain('put @dress on @model');
  });
});

describe('a new scene around a reference', () => {
  const prompt = compile('nano-banana-2', BEACH_SCENE, ONE_PICTURE, 'this bottle on a beach at sunset, product ad');

  it('ends each planner sentence, and does not write "in A serene…"', () => {
    expect(prompt).not.toMatch(/, (A serene|Hero center|Low-angle|Warm golden)/);
    expect(prompt).not.toContain('in A serene');
    expect(prompt).toContain('placed securely in fine sand. A serene tropical beach during a golden hour sunset');
    expect(prompt).toContain('Hero center placement with a low horizon, creating an elegant commercial product display.');
  });

  it('writes each label once', () => {
    expect(prompt).not.toMatch(/Preserve Preserve|Keep Keep|Keep Do not|Keep no /i);
    expect(prompt).toContain('Preserve exact bottle design, label and color from the provided image.');
    expect(prompt).toContain('Keep the bottle design identical to the provided image.');
    expect(prompt).toContain('Do not add other products.');
    expect(prompt).toContain('No watermark.');
  });

  it('names an attached picture as the creator would, never by a file name the planner made up', () => {
    expect(prompt).not.toMatch(/image_0|input_file/);
    expect(prompt).toContain('The product bottle from the provided image');

    const two = compile('nano-banana-2', {
      ...BEACH_SCENE,
      subject: 'The bottle from input_file_0.png beside the glass from input_file_1.png on wet sand',
    }, { referenceImageCount: 2 }, 'the bottle and the glass on a beach');
    expect(two).toContain('The bottle from image 1 beside the glass from image 2 on wet sand');
  });
});

describe('a hand-written plan of short fragments', () => {
  it('is joined as before', () => {
    const prompt = compile('nano-banana-2', {
      subject: 'a serum bottle',
      setting: 'a marble counter',
      composition: 'centered',
      cameraFraming: 'macro shot',
      lighting: 'soft daylight',
      materialDetail: 'frosted glass',
      readableText: null,
      referenceAnchors: ['the label'],
      constraints: ['the cap closed'],
      finish: 'clean product photo',
    }, {}, 'serum bottle product photo');

    expect(prompt).toBe(
      'a serum bottle, in a marble counter, centered, macro shot, soft daylight. frosted glass, clean product photo. Preserve the label. Keep the cap closed.',
    );
  });
});

describe('words the creator quoted for the picture', () => {
  const POSTER = {
    operation: 'create',
    change: '',
    subject: 'A sleek glass serum bottle as the centerpiece of a cosmetics poster',
    setting: 'A minimalist beauty studio with a clean, modern look',
    composition: '',
    cameraFraming: '',
    lighting: '',
    materialDetail: '',
    readableText: null,
    referenceAnchors: [],
    constraints: [],
    finish: '',
  };

  it('are written in the brief\'s Text line even where the planner planned none', () => {
    const prompt = compile('gpt-image-2', POSTER, {}, 'poster of our serum with the headline "GLOW FASTER"');

    expect(prompt).toContain('Text: Include readable text "GLOW FASTER".');
    // The safeguard has nothing left to append.
    expect(prompt.match(/GLOW FASTER/g)).toHaveLength(1);
  });

  it('are the planner\'s own plan where it made one', () => {
    const prompt = compile('gpt-image-2', {
      ...POSTER,
      readableText: { exactText: 'GLOW FASTER', placement: 'across the top third', treatment: 'bold white sans-serif capitals' },
    }, {}, 'poster of our serum with the headline "GLOW FASTER"');

    expect(prompt).toContain('Text: Include readable text "GLOW FASTER", placed across the top third, with bold white sans-serif capitals.');
  });

  it('are not taken for lettering where the request asks for none', () => {
    const prompt = compile('gpt-image-2', POSTER, {}, 'a street scene in the mood of "Blade Runner"');

    expect(prompt).not.toContain('Text:');
  });
});

describe('what the planner is told', () => {
  it('with a picture attached: how to plan an edit, and how to name the picture', () => {
    const system = buildEnhancerSystemPrompt('image', 'nano-banana-2', ONE_PICTURE, 'make her jacket red');

    expect(system).toContain('"operation"');
    expect(system).toContain('edit: the creator asks to change part of an attached picture');
    expect(system).toContain('the provided image');
    expect(system).toContain('Never make up a file name');
    expect(system).toContain('You cannot see the picture');
  });

  it('with several pictures: by order or by handle', () => {
    const system = buildEnhancerSystemPrompt('image', 'nano-banana-2', { referenceImageCount: 3 }, 'combine these');

    expect(system).toContain('"image 1", "image 2"');
  });

  it('with no picture: every plan is a new picture', () => {
    const system = buildEnhancerSystemPrompt('image', 'nano-banana-2', {}, 'a serum bottle');

    expect(system).toContain('No picture is attached, so operation is "create"');
    expect(system).not.toContain('edit: the creator asks');
  });

  it('the field rules that keep a label from being written twice', () => {
    const system = buildEnhancerSystemPrompt('image', 'gpt-image-2', {}, 'a poster');

    expect(system).toContain('Field rules:');
    expect(system).toContain('referenceAnchors are short noun phrases');
  });

  it('to write each scene field as a sentence, but for the caption-and-tail models', () => {
    expect(buildEnhancerSystemPrompt('image', 'nano-banana-2', {}, 'a nook')).toContain('each as one full sentence that opens on a capital letter');
    expect(buildEnhancerSystemPrompt('image', 'imagen-4', {}, 'a nook')).not.toContain('each as one full sentence');
  });

  it('that quoted words for the picture need a plan of their own', () => {
    expect(buildEnhancerSystemPrompt('image', 'gpt-image-2', {}, 'a poster')).toContain('readableText is required');
  });

  it('asks for the two fields in the schema it enforces', () => {
    const schema = getPlannerResponseSchema('nano-banana-2') as {
      required: string[];
      properties: Record<string, { enum?: string[] }>;
    };

    expect(schema.required).toEqual(expect.arrayContaining(['operation', 'change']));
    expect(schema.properties.operation.enum).toEqual(['create', 'edit', 'combine']);
  });
});

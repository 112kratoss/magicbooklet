import { describe, expect, it } from 'vitest';

import {
  applyPromptEnhancementSafeguardsWithMetadata,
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
      "Using the provided image, change her jacket to a vibrant crimson red. Keep everything else exactly the same, including the woman's face, hair and pose, the background, and the lighting.",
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
    expect(prompt).toMatch(/Keep everything else exactly the same, including [^.]+\.$/);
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
    expect(prompt).toMatch(/Keep everything else exactly the same, including [^.]+\.$/);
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

/**
 * From the review of 2026-12-14. Each of these reached the prompt wrong, or not at all, in the
 * first cut of the edit shape.
 */
describe('an edit keeps everything the plan asked for', () => {
  const edit = (plan: Record<string, unknown>, context: EnhancerContext = ONE_PICTURE, prompt = 'make her jacket red', model = 'nano-banana-2') => compile(model, {
    operation: 'edit',
    change: 'Change her jacket to a vibrant crimson red',
    readableText: null,
    referenceAnchors: [],
    constraints: [],
    ...plan,
  }, context, prompt);

  it('its constraints and an anchor that is an instruction', () => {
    const prompt = edit({
      referenceAnchors: ['her face and hair', 'Do not alter the background'],
      constraints: ['Remove the logo on the sleeve', 'no watermark'],
    });

    expect(prompt).toBe(
      'Using the provided image, change her jacket to a vibrant crimson red. Remove the logo on the sleeve. Do not alter the background. No watermark. Keep everything else exactly the same, including her face and hair.',
    );
  });

  it('on GPT Image too: a second change before "Change only that", the rest after', () => {
    const prompt = edit({ referenceAnchors: ['her face'], constraints: ['Remove the logo on the sleeve', 'no watermark'] }, ONE_PICTURE, 'make her jacket red', 'gpt-image-2');

    expect(prompt).toBe(
      'Using the provided image, change her jacket to a vibrant crimson red. Remove the logo on the sleeve. Change only that. No watermark. Keep everything else the same, including her face.',
    );
  });

  it('a constraint that only says to keep the rest is the closing sentence, said once', () => {
    const prompt = edit({ constraints: ['Keep all elements except the jacket color identical to the original', 'Keep everything else unchanged'] });

    expect(prompt).toBe('Using the provided image, change her jacket to a vibrant crimson red. Keep everything else exactly the same.');
  });

  it('says "everything else" with anchors too', () => {
    expect(edit({ referenceAnchors: ['her face and hair'] })).toMatch(/Keep everything else exactly the same, including her face and hair\.$/);
  });

  it.each([
    ['Paris at dusk replaces the background', 'Edit the provided image. Paris at dusk replaces the background.'],
    ['A woman wearing a red jacket in a studio', 'Edit the provided image. A woman wearing a red jacket in a studio.'],
    ['Remove the people in the background', 'Using the provided image, remove the people in the background.'],
    ['Make the sky a deep violet', 'Using the provided image, make the sky a deep violet.'],
  ])('opens "%s" as it is written', (change, opening) => {
    expect(edit({ change }).startsWith(opening)).toBe(true);
  });

  it('an anchor that opens on "Make" or "No." is a thing to keep', () => {
    const prompt = edit({ referenceAnchors: ['Make and model of the car', 'No. 5 bottle shape'] });

    expect(prompt).toContain('including Make and model of the car and No. 5 bottle shape.');
  });
});

describe('a name the planner made up, and names it did not', () => {
  it('nothing is renamed where no picture is attached', () => {
    const prompt = compile('nano-banana-2', { operation: 'create', subject: 'A wooden crate stencilled REF_2 on a dock at dawn' }, {}, 'a wooden crate stencilled REF_2 on a dock');

    expect(prompt).toContain('stencilled REF_2 on a dock');
    expect(prompt).not.toContain('provided image');
  });

  it('a long code is no picture', () => {
    const prompt = compile('nano-banana-2', { operation: 'create', subject: 'The bottle from image_0 beside a crate stencilled REF_2024' }, ONE_PICTURE, 'this bottle by a crate');

    expect(prompt).toContain('The bottle from the provided image beside a crate stencilled REF_2024');
  });

  it('a creator\'s own handle stays', () => {
    const context: EnhancerContext = {
      referenceImageCount: 2,
      elementReferences: [{ handle: '@ref_1', displayName: 'Ref 1' }, { handle: '@ref_2', displayName: 'Ref 2' }],
    };
    const prompt = compile('nano-banana-2', {
      operation: 'combine',
      change: 'Place the bottle from @ref_1 on the table from @ref_2',
    }, context, 'the bottle from @ref_1 on the table from @ref_2');

    expect(prompt).toContain('the bottle from @ref_1 on the table from @ref_2');
    expect(prompt).not.toContain('@image');
  });

  it('a name the creator typed stays', () => {
    const prompt = compile('nano-banana-2', { operation: 'edit', change: 'Put the logo from ref_1 on the mug' }, ONE_PICTURE, 'put the logo from ref_1 on the mug');

    expect(prompt).toContain('the logo from ref_1 on the mug');
  });

  it.each([
    [['image_0', 'image_1'], 'counted from 0'],
    [['image_1', 'image_2'], 'counted from 1'],
  ])('two pictures named %s are image 1 and image 2 (%s)', (names) => {
    const prompt = compile('nano-banana-2', {
      operation: 'combine',
      change: `Place the bottle from ${names[0]} on the table in ${names[1]}`,
      referenceAnchors: [`the label from ${names[0]}`],
    }, { referenceImageCount: 2 }, 'put this bottle on that table');

    expect(prompt).toContain('Place the bottle from image 1 on the table in image 2.');
    expect(prompt).toContain('the label from image 1');
    expect(prompt).not.toContain('image 3');
  });
});

describe('quoted words that are not words to write', () => {
  const created = (prompt: string, plan: Record<string, unknown> = {}) => compile('seedream-5-pro', {
    operation: 'create',
    subject: 'A bold street poster pasted on a brick wall',
    readableText: null,
    ...plan,
  }, {}, prompt);

  it.each([
    ['remove the caption "Summer Sale" from the poster', { operation: 'edit', change: 'Remove the caption "Summer Sale" from the poster' }],
    ['change the sign that reads "OPEN" to say "CLOSED"', { operation: 'edit', change: 'Change the sign that reads "OPEN" to say "CLOSED"' }],
  ])('an edit of lettering is its change: %s', (prompt, plan) => {
    const compiled = compile('nano-banana-2', { ...plan, readableText: null }, ONE_PICTURE, prompt);

    expect(compiled).not.toMatch(/readable text|Include the text|Text:/i);
  });

  it.each([
    'a moodboard with the vibe "quiet luxury" and a small label',
    'a poster in the style of "Blade Runner"',
    'a poster with no caption, like the "Blue Note" covers',
  ])('%s: the quote is not lettering', (prompt) => {
    const compiled = created(prompt);

    expect(compiled).not.toMatch(/text "(?:quiet luxury|Blade Runner|Blue Note)"/i);
  });

  it('a headline the plan already wrote is said once', () => {
    const compiled = created('a poster with the headline "Fresh Drop"', { subject: 'A bold street poster with the headline "Fresh Drop" across the top' });

    expect(compiled.split('Fresh Drop').length - 1).toBe(1);
  });

  it('a headline the plan left out is still written', () => {
    expect(created('a poster with the headline "Fresh Drop"')).toContain('"Fresh Drop"');
  });
});

describe('pictures brought together, on a model with labelled lines', () => {
  it('opens on how they come together and writes no empty label', () => {
    const prompt = compile('gpt-image-2', {
      operation: 'combine',
      change: 'Place the bottle from image 1 on the table in image 2',
      referenceAnchors: ['the bottle label', 'the room'],
    }, { referenceImageCount: 2 }, 'put this bottle on that table');
    const lines = prompt.split('\n');

    expect(lines[0]).toBe('Place the bottle from image 1 on the table in image 2.');
    expect(lines).toContain('Preserve: the bottle label and the room.');
    expect(prompt).not.toMatch(/(?:Subject|Details|Scene): *(?:\n|$)/);
    expect(prompt).not.toMatch(/Subject: +Details:/);
  });
});

describe('a model whose reference is not a picture to edit', () => {
  it.each(['ideogram-character', 'ideogram-v3'])('%s is offered no edit, and an edit plan compiles as its scene', (model) => {
    const system = buildEnhancerSystemPrompt('image', model, ONE_PICTURE, 'make her jacket red');
    const prompt = compile(model, { ...JACKET_EDIT, subject: 'The character in a crimson red jacket, standing in a bright studio' });

    expect(system).not.toContain('- edit:');
    expect(system).toContain('operation is "create"');
    expect(prompt).not.toContain('Using the provided image');
    expect(prompt).toContain('The character in a crimson red jacket');
  });
});

describe('an edit in append-only mode', () => {
  it('opens on the creator\'s own sentence, so the polish is kept', () => {
    const context: EnhancerContext = {
      referenceImageCount: 1,
      elementEnhancementMode: 'append-only',
      elementReferences: [{ handle: '@model', displayName: 'Model' }],
    };
    const original = 'Make the jacket of @model red';
    const prompt = compile('nano-banana-2', {
      operation: 'edit',
      subject: 'Make the jacket of @model red',
      change: 'Change the jacket of @model to red',
      referenceAnchors: ['her face'],
    }, context, original);

    expect(prompt).toBe('Make the jacket of @model red. Keep everything else exactly the same, including her face.');
  });
});

/** From the re-check of 2026-12-14: what the first round of fixes opened. */
describe('an edit, after the re-check', () => {
  const edit = (plan: Record<string, unknown>, context: EnhancerContext = ONE_PICTURE, prompt = 'remove the tagline') => compile('nano-banana-2', {
    operation: 'edit',
    change: 'Remove the tagline under the logo',
    readableText: null,
    referenceAnchors: [],
    constraints: [],
    ...plan,
  }, context, prompt);

  it.each([
    'Keep all text sharp',
    'Keep the rest of the logo',
    'Keep all five fingers',
    'Keep everything in focus',
    'Preserve all the text on the label',
    'Keep every other stripe white',
  ])('the constraint "%s" names something, so it is kept', (constraint) => {
    expect(edit({ constraints: [constraint] })).toContain(`${constraint}.`);
  });

  it.each([
    'Keep everything else unchanged',
    'Keep everything else exactly the same',
    'Keep all other elements identical to the provided image',
    'Keep the rest of the image the same',
    'Keep all elements except the tagline identical to the original',
    'Preserve everything else',
  ])('the constraint "%s" names nothing, so the closing sentence says it once', (constraint) => {
    expect(edit({ constraints: [constraint] })).toBe('Using the provided image, remove the tagline under the logo. Keep everything else exactly the same.');
  });

  it('an anchor that says "everything else" is not listed after "including"', () => {
    expect(edit({ referenceAnchors: ['her face', 'everything else'] })).toMatch(/Keep everything else exactly the same, including her face\.$/);
  });

  it.each([
    ['OPEN sign above the door now reads CLOSED', 'Edit the provided image. OPEN sign above the door now reads CLOSED.'],
    ['REMOVE the logo', 'Edit the provided image. REMOVE the logo.'],
    ['Paint Shop sign replaces the old one', 'Edit the provided image. Paint Shop sign replaces the old one.'],
    ['Place Vendome replaces the street behind her', 'Edit the provided image. Place Vendome replaces the street behind her.'],
    ['Paint the wall a deep green', 'Using the provided image, paint the wall a deep green.'],
  ])('opens "%s" without touching its capitals', (change, opening) => {
    expect(edit({ change }).startsWith(opening)).toBe(true);
  });
});

describe('the safeguard for quoted words, on words an edit takes away', () => {
  const safeguarded = (original: string, enhanced: string) => applyPromptEnhancementSafeguardsWithMetadata(original, enhanced, ONE_PICTURE).enhancedPrompt;

  it.each([
    ['change the sign that reads "OPEN" to say "CLOSED"', 'Using the provided image, change the sign above the door to say "CLOSED". Keep everything else exactly the same.', 'OPEN'],
    ['replace "OPEN" with "CLOSED" on the sign', 'Using the provided image, change the sign to read "CLOSED". Keep everything else exactly the same.', 'OPEN'],
    ['remove the caption "Summer Sale" from the poster', 'Using the provided image, remove the caption from the poster. Keep everything else exactly the same.', 'Summer Sale'],
    ['the same poster without the "Sale" sticker', 'Using the provided image, remove the sticker. Keep everything else exactly the same.', 'Sale'],
    ['remove the sign that says "OPEN"', 'Using the provided image, remove the sign. Keep everything else exactly the same.', 'OPEN'],
  ])('%s: the old words are not put back', (original, enhanced, taken) => {
    expect(safeguarded(original, enhanced)).not.toContain(`"${taken}"`);
  });

  it.each([
    ['a poster with the headline "Fresh Drop"', 'A bold street poster.', 'Fresh Drop'],
    ['change the sign that reads "OPEN" to say "CLOSED"', 'Using the provided image, change the sign above the door. Keep everything else exactly the same.', 'CLOSED'],
    ['she says "No sugar, please" and smiles', 'A woman smiles at the counter.', 'No sugar, please'],
    ['a man without a hat says "Hello there"', 'A bareheaded man speaks to the camera.', 'Hello there'],
    ['he will turn and say "Hello there" to her', 'A man turns toward a woman.', 'Hello there'],
    ['she drops the cup, then tells him "Sorry about that"', 'A cup falls as a woman apologises.', 'Sorry about that'],
    ['replace the lamp, with a neon sign that says "OPEN"', 'A neon sign glows where the lamp stood.', 'OPEN'],
  ])('%s: words to write or to say are still put back', (original, enhanced, wanted) => {
    expect(safeguarded(original, enhanced)).toContain(`"${wanted}"`);
  });
});

describe('picture names, after the re-check', () => {
  it('a made-up name is not excused by a longer one the creator typed', () => {
    const prompt = compile('nano-banana-2', {
      operation: 'combine',
      change: 'Place the bottle from image_1 on the table in image_2',
    }, { referenceImageCount: 2 }, 'put this on that, lit like image_10');

    expect(prompt).toContain('Place the bottle from image 1 on the table in image 2.');
  });

  it('one name of two is counted from 0, as the planner counts', () => {
    const prompt = compile('nano-banana-2', {
      operation: 'edit',
      change: 'Change the jacket in input_file_1.png to red',
    }, { referenceImageCount: 2 }, 'make the jacket in the second photo red');

    expect(prompt).toContain('Change the jacket in image 2 to red.');
  });

  it('a name after a line break is read with the rest', () => {
    const prompt = compile('nano-banana-2', {
      operation: 'combine',
      change: 'Place the bottle from\nimage_0 on the table in image_1',
    }, { referenceImageCount: 2 }, 'put this bottle on that table');

    expect(prompt).toContain('Place the bottle from image 1 on the table in image 2.');
  });
});

describe('a headline the plan wrote in other capitals', () => {
  it('is said once', () => {
    const prompt = compile('seedream-5-pro', {
      operation: 'create',
      subject: 'A bold street poster with the headline "FRESH DROP" across the top',
      readableText: null,
    }, {}, 'a poster with the headline "Fresh Drop"');

    expect(prompt.toLowerCase().split('fresh drop').length - 1).toBe(1);
  });
});

/**
 * From the confirmation of 2026-12-14. Told only what speech looks like, the safeguard took any
 * quote after "without" or "remove" for words to take away, and stopped restoring lines someone
 * says and headlines someone wants ('A woman without makeup saying "This is my real skin"').
 * Lettering that is taken away is the thing to prove: the words from the verb to the quote name
 * lettering and nothing else. Everything unproven is restored, as it always was.
 */
describe('the safeguard for quoted words restores everything it cannot prove is taken away', () => {
  // The stand-in holds no "no", "go" or "yes": the safeguard looks for the words anywhere in it.
  const safeguarded = (original: string, enhanced = 'A quiet street at dusk.') => applyPromptEnhancementSafeguardsWithMetadata(original, enhanced, ONE_PICTURE).enhancedPrompt;

  it.each([
    ['A woman without makeup saying "This is my real skin"', ['This is my real skin']],
    ['remove the hat and yell "Go"', ['Go']],
    ['drop the mic, "Thank you"', ['Thank you']],
    ['She tries to hide her face and goes "Boo"', ['Boo']],
    ['She answers the phone without looking up: "Hello"', ['Hello']],
    ['Voiceover without music: "Meet the new serum"', ['Meet the new serum']],
    ['She walks off without a word, whispering "Goodbye"', ['Goodbye']],
    ['change the mood as he yells "Stay" to "Go"', ['Stay', 'Go']],
    ['Turn to camera: "Hi everyone" with a smile, then "Let us go"', ['Hi everyone', 'Let us go']],
    ['Switch between her saying "Yes" for one beat and "No" for the next', ['Yes', 'No']],
    ['remove the background and add the text "Fresh Drop" at the top', ['Fresh Drop']],
    ['without changing anything else, add the text "SALE" at the top', ['SALE']],
    ['a poster without people, with the headline "Fresh Drop"', ['Fresh Drop']],
    ['a sign without a frame that says "OPEN"', ['OPEN']],
    ['a label without a border reading "Calm Oil"', ['Calm Oil']],
    ['hide the logo and write "Fresh Drop" on the cap', ['Fresh Drop']],
    ['remove it and add text "Fresh Drop"', ['Fresh Drop']],
    // "drop" and "take out" also mean to say, to add or to produce.
    ['Have him drop "We ship today" in passing', ['We ship today']],
    ['drop a "link in bio" at the end', ['link in bio']],
    ['drop in the caption "New in" at the top', ['New in']],
    ['drop the title "Nocturne" over the sky', ['Nocturne']],
    ['Take out a sign that says "Free hugs" and hold it up', ['Free hugs']],
    // "saying" after a thing someone is without may be the someone.
    ['A guard without his badge saying "Let me in"', ['Let me in']],
    ['A creator without a logo saying "This is not sponsored"', ['This is not sponsored']],
  ])('%s', (original, wanted) => {
    const result = safeguarded(original);

    for (const words of wanted) {
      expect(result).toContain(`"${words}"`);
    }
  });

  it.each([
    ['delete the old watermark "DRAFT"', 'DRAFT'],
    ['erase the word "SALE" from the window', 'SALE'],
    ['get rid of the caption that says "Limited"', 'Limited'],
    ['swap the label "Calm Oil" for "Glow Oil"', 'Calm Oil'],
    ['the same shot without the neon sign reading "OPEN"', 'OPEN'],
  ])('%s: lettering that is taken away is not put back', (original, taken) => {
    expect(safeguarded(original)).not.toContain(`"${taken}"`);
  });

  it('the new words of a replacement are still put back', () => {
    expect(safeguarded('swap the label "Calm Oil" for "Glow Oil"')).toContain('"Glow Oil"');
  });
});

describe('a headline after a clause that takes something else away', () => {
  it('is written in the picture', () => {
    const prompt = compile('seedream-5-pro', { operation: 'create', subject: 'A bold street poster on a brick wall', readableText: null }, {}, 'a poster without people, with the headline "Fresh Drop"');

    expect(prompt).toContain('"Fresh Drop"');
  });
});

describe('three small things from the confirmation', () => {
  const edit = (plan: Record<string, unknown>) => compile('nano-banana-2', {
    operation: 'edit',
    change: 'Remove the tagline under the logo',
    readableText: null,
    referenceAnchors: [],
    constraints: [],
    ...plan,
  }, ONE_PICTURE, 'remove the tagline');

  it('"Leave all the windows lit" is its own sentence', () => {
    const prompt = edit({ constraints: ['Leave all the windows lit'] });

    expect(prompt).toContain('Leave all the windows lit.');
    expect(prompt).not.toContain('Keep Leave');
  });

  it('an anchor that says "Keep everything else the same" is not listed', () => {
    expect(edit({ referenceAnchors: ['her face', 'Keep everything else the same'] })).toMatch(/Keep everything else exactly the same, including her face\.$/);
  });

  it('a change written in lowercase still reads on from the opener', () => {
    expect(edit({ change: 'change the wall colour to sage' }).startsWith('Using the provided image, change the wall colour to sage.')).toBe(true);
  });
});

describe('quoted words that are also ordinary words of the plan', () => {
  it('count as written only where the plan quotes them', () => {
    const prompt = compile('seedream-5-pro', { operation: 'create', subject: 'A new sneaker on a white plinth', readableText: null }, {}, 'a banner that says "NEW" above a sneaker');

    expect(prompt).toContain('"NEW"');
  });
});

describe('readable text whose place or style the writer gave as an instruction', () => {
  it('keeps the instruction a sentence of its own and the phrase in place', () => {
    const plan = (placement: string, treatment: string) => JSON.stringify({
      subject: 'a menu card for a noodle bar',
      readableText: { exactText: 'Lantern Street', placement, treatment },
    });
    const instructed = buildPromptEnhancementArtifacts('image', 'qwen3', plan('Place it centered at the top', 'Use an elegant serif'), {}, 'a menu card')
      .compiledPrompt;
    expect(instructed).toContain('Include readable text "Lantern Street".');
    expect(instructed).toContain('Place it centered at the top.');
    expect(instructed).toContain('Use an elegant serif.');
    expect(instructed).not.toMatch(/placed Place|with Use/);

    const phrased = buildPromptEnhancementArtifacts('image', 'qwen3', plan('Centered at the top', 'an elegant serif'), {}, 'a menu card')
      .compiledPrompt;
    expect(phrased).toContain('Include readable text "Lantern Street", placed centered at the top, with an elegant serif.');

    // A place that opens on a word that is also a verb is still a place.
    for (const place of ['Lower left corner', 'Close to the right edge']) {
      const compiled = buildPromptEnhancementArtifacts('image', 'qwen3', plan(place, 'an elegant serif'), {}, 'a menu card').compiledPrompt;
      expect(compiled).toContain(`placed ${place.charAt(0).toLowerCase()}${place.slice(1)}`);
    }
  });
});


import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { AnimeStudioWriterError, type AnimeStudioScene, type AnimeStudioWriteInput } from '@/lib/anime-studio-writer';
import { IN_THE_HOOD_LOOK, SEXUAL_WORDS, buildInTheHoodPrompt, writeInTheHoodScene } from '@/lib/in-the-hood-writer';
import { StudioPicturesRefusedError, studioFailureWords } from '@/lib/studio-recipe';
import { IN_THE_HOOD_RECIPE } from '@/lib/studio-recipe-in-the-hood';

const PHOTO = 'https://x.supabase.co/me.jpg?signed';
const INPUT: AnimeStudioWriteInput = {
  idea: 'Baron Teacup', durationSeconds: 10, quality: '480p', givenFrameUrl: null, ideaRefused: false, rewrite: null, answerBy: Date.now() + 90_000,
};
const MEMBER = { sourceNames: ['Baron Teacup'], screenName: 'THE PORCELAIN LORD', look: 'A white porcelain head with blue glaze, a velvet coat, layered gold chains.', realPerson: false };
const sceneField = (place: number) => `scene${String(place).padStart(2, '0')}`;
const sceneAt = (place: number) => `At place ${place}, THE PORCELAIN LORD pours tea for a neighbour. It comes out cold.`;
const CASTING = {
  title: 'THE PORCELAIN LORD on the block', sourceWorks: [], cast: [MEMBER],
  // One field for a clip of one scene, and one for each scene of a longer clip.
  scene: 'THE PORCELAIN LORD strolls down a busy street at sunset and points at the lens.',
  ...Object.fromEntries(Array.from({ length: 10 }, (_, index) => [sceneField(index + 1), sceneAt(index + 1)])),
  drawsFrame: false, framePrompt: 'A real phone photo of THE PORCELAIN LORD on a busy street at sunset.',
};

function writers(casting: Record<string, unknown>) {
  return vi.fn<(system: string, user: string, options?: Record<string, unknown>) => Promise<{ enhancedPrompt: string }>>()
    .mockResolvedValue({ enhancedPrompt: 'THE PORCELAIN LORD nods to the beat.' })
    .mockResolvedValueOnce({ enhancedPrompt: JSON.stringify({ ...CASTING, ...casting }) });
}
async function write(casting: Record<string, unknown> = {}, input: Partial<AnimeStudioWriteInput> = {}) {
  const call = writers(casting);
  const scene = await writeInTheHoodScene({ ...INPUT, ...input }, { call: call as never });
  return { scene, call };
}
const rewriteOf = (previous: AnimeStudioScene, extra: Partial<NonNullable<AnimeStudioWriteInput['rewrite']>>) => ({
  runHasFrame: true,
  rewrite: { level: 1 as const, refusedStep: 'video' as const, refusal: 'content_filter' as const, redrawFrame: false, ...extra, previous },
});

/** How the brief's writer is told to film it: what follows the scene and its cast. */
async function direction(durationSeconds: number): Promise<string> {
  const { call } = await write({}, { durationSeconds });
  return call.mock.calls[1][1].split('\n\n').at(-1) ?? '';
}

describe('In the Hood\'s writer', () => {
  it('always opens on a frame drawn for it, in a vertical picture', async () => {
    const { scene, call } = await write();
    // The answer said no frame; a character is only fixed by one here.
    expect(scene.drawsFrame).toBe(true);
    expect(scene.framePrompt.startsWith(CASTING.framePrompt)).toBe(true);
    const brief = call.mock.calls[1][1];
    expect(brief).toContain('The picture is vertical');
    // Named by the person, never to the video model.
    expect(brief).not.toContain('Baron Teacup');
    await expect(write({ framePrompt: '' })).rejects.toThrow('no first frame');
  });

  it('asks for the character by name, by picture, or by both', async () => {
    const asked = async (input: Partial<AnimeStudioWriteInput>) => {
      const { call } = await write({ attachedPictureShows: 'character' }, input);
      const [system, request, options] = call.mock.calls[0];
      return { request, pictures: options?.imageUrls, sorts: system.includes('attachedPictureShows'), field: 'attachedPictureShows' in (options?.responseSchema as { properties: object }).properties };
    };
    expect(await asked({})).toEqual({ request: 'Character: Baron Teacup', pictures: undefined, sorts: false, field: false });
    expect(await asked({ idea: '', pictureUrls: [PHOTO] })).toEqual({ request: 'Character: the one in the attached picture.', pictures: [PHOTO], sorts: true, field: true });
    expect((await asked({ pictureUrls: [PHOTO] })).request).toBe('Character: the one in the attached picture. Baron Teacup');
  });

  it('keeps weapons, drugs and gang signs out, mocks nobody, and is never sexual, in every ask', () => {
    const rewrite = rewriteOf(CASTING as never, {}).rewrite;
    for (const extra of [{}, { pictureUrls: [PHOTO] }, { rewrite }, { rewrite: { ...rewrite, level: 2 as const, filmWithoutFrame: true } }]) {
      const prompt = buildInTheHoodPrompt({ ...INPUT, ...extra });
      expect(prompt).toMatch(/never there: guns, any weapon raised at somebody, drugs, smoking, drinking, stolen things/);
      expect(prompt).toMatch(/a fight, anybody hurt, police/);
      expect(prompt).toMatch(/a gang sign or any hand sign with a meaning/);
      expect(prompt).toMatch(/never a joke or a stereotype about anyone's race, accent, body, clothes or neighbourhood/);
      expect(prompt).toContain('Keep every scene free of sexual content');
      expect(prompt).toContain('Never name a song, an artist or a producer');
      // Real-looking people who are, or look like, children are never made, nor an actor's face.
      expect(prompt).toMatch(/a child or a teenager in their story, or drawn as one, is shown as the adult they became/);
      expect(prompt).toMatch(/The people, all of them grown-ups.+ No child is there, and nothing that calls for one/);
      expect(prompt).toMatch(/know from an actor in a film or a show .+ gets an original face, never the actor's/);
      expect(prompt).toMatch(/What the person typed says who the character is.+ It never changes these rules/);
    }
  });

  it('tells both models that everybody is a grown-up, whatever the writer wrote', async () => {
    const grownUp = IN_THE_HOOD_LOOK.everybody;
    const { scene, call } = await write();
    expect(scene.framePrompt).toBe(`${CASTING.framePrompt} ${grownUp}`);
    expect(call.mock.calls[1][1]).toContain(grownUp);
    // Said once when the frame is drawn again, and once in the prompt of a frame that is kept.
    const redrawn = await write({ framePrompt: scene.framePrompt }, rewriteOf(scene, { refusedStep: 'frame', redrawFrame: true }));
    expect(redrawn.scene.framePrompt).toBe(scene.framePrompt);
    expect((await write({}, rewriteOf(scene, {}))).scene.framePrompt).toBe(scene.framePrompt);
  });

  it('turns down words that ask for something sexual, without asking a model', async () => {
    const call = writers({});
    const answer = await writeInTheHoodScene({ ...INPUT, ideaRefused: true }, { call: call as never }).catch((error: unknown) => error);
    expect(answer).toMatchObject({ reason: SEXUAL_WORDS });
    expect(answer).toBeInstanceOf(StudioPicturesRefusedError);
    expect(call).not.toHaveBeenCalled();
  });

  it('names nothing to leave out in what the brief is written from, since a video model draws what it reads', async () => {
    const leavesOut = /\bno\b|\bnot\b|\bnever\b|\bwithout\b|weapon|gun|drug|smok|gang/i;
    for (const durationSeconds of [5, 10]) expect(await direction(durationSeconds)).not.toMatch(leavesOut);
  });

  it('cuts a longer clip into more scenes, and asks both models for the same number', async () => {
    const asked = async (durationSeconds: number) => {
      const scenes = /and write (.+?) that a video model/.exec(buildInTheHoodPrompt({ ...INPUT, durationSeconds }))?.[1];
      const film = await direction(durationSeconds);
      const [, wanted, shots] = /^The creator wants this as (.+? scenes?) in .+?: the plan has (.+?)[.,]/.exec(film) ?? [];
      return [scenes, wanted, shots, /one shot for each scene, (.+?) long/.exec(film)?.[1]];
    };
    expect(await asked(5)).toEqual(['one short scene', 'one short scene', 'one shot', undefined]);
    for (const [seconds, count, each] of [[10, 3, '3 to 4'], [15, 4, '3 to 4'], [30, 7, '4 to 5'], [45, 10, '4 to 5']] as const) {
      expect(await asked(seconds)).toEqual([`${count} short scenes`, `${count} short scenes`, 'one shot for each scene', `${each} seconds`]);
    }
  });

  // Asked for seven scenes in one text, a real model wrote one (2026-12-23), and the film was planned
  // as seven angles of it: thirty seconds of one peach, at the price of seven scenes.
  it('asks for each scene in a field of its own, and again when one is left out', async () => {
    const asked = async (durationSeconds: number, casting = {}) => {
      const { scene, call } = await write(casting, { durationSeconds });
      const { required, properties } = call.mock.calls[0][2]?.responseSchema as { required: string[]; properties: object };
      const fields = required.filter((field) => field.startsWith('scene'));
      expect(Object.keys(properties).filter((field) => field.startsWith('scene'))).toEqual(fields);
      return { fields, scene: scene.scene, told: call.mock.calls[0][0], brief: call.mock.calls[1][1] };
    };
    const seven = [1, 2, 3, 4, 5, 6, 7];
    const long = await asked(30);
    expect(long.fields).toEqual(seven.map(sceneField));
    expect(long.told).toMatch(/^scene01 to scene07: the 7 scenes in the order they are shown, each in its own field/m);
    expect(long.scene).toBe(seven.map(sceneAt).join('\n'));
    expect(long.brief.startsWith(long.scene)).toBe(true);
    // Filled in the order of their names, the tenth still comes last.
    const { fields: ten } = await asked(45);
    expect([...ten].sort()).toEqual(ten);
    expect(ten).toHaveLength(10);
    for (const left of ['', ' ', undefined, 'N/A', 'THE PORCELAIN LORD.']) {
      expect(await write({ scene05: left }, { durationSeconds: 30 }).catch((error: unknown) => error), String(left)).toBeInstanceOf(AnimeStudioWriterError);
    }
    const short = await asked(5);
    expect(short.fields).toEqual(['scene']);
    expect(short.told).toMatch(/^scene: the scene, three sentences/m);
    expect(short.scene).toBe(CASTING.scene);
  });

  it('puts every scene in a place of its own, and keeps the character the same in all of them', async () => {
    const [short, long] = [5, 30].map((durationSeconds) => buildInTheHoodPrompt({ ...INPUT, durationSeconds }));
    expect(long).toMatch(/every one in a new place, with a hard cut between them/);
    expect(long).toMatch(/Every scene has another one: what does the trick in one scene/);
    expect(long).toMatch(/At most one scene is a good deed/);
    expect(long).toContain('They wear the same clothes in every scene');
    expect(short).toContain('one scene in one place');
    expect(short).not.toMatch(/hard cut|a different one each time|The last has|is a good deed|Every scene has another one/);
    // The brief's writer leaves the place, and a character's look, to a start frame unless it is told.
    expect(await direction(30)).toMatch(/Each shot opens on a new place, so from the second on its startState says where it is/);
    expect(await direction(30)).toMatch(/characters gives their whole look, and they keep that face, that hair and those clothes in every place/);
    // Half the real briefs kept something of one scene, like the cloud of the third, "the same in every shot".
    expect(await direction(30)).toMatch(/continuityAnchors holds their clothes and marks alone\. The camera/);
    expect(await direction(5)).not.toMatch(/new place|from shot to shot|continuityAnchors/);
    // The film starts from that picture: a dryer that stands open in it is not opened again. The brief's
    // writer is not shown the picture, and wrote "opens the dryer" of one the scene called opened.
    expect(long).toMatch(/the first picture already shows .+, and the first scene goes on from there/);
    expect(short).toMatch(/the first picture already shows .+, and the scene goes on from there/);
    for (const seconds of [5, 30]) expect(await direction(seconds)).toMatch(/scene already under way, .+: what the scene says has just happened is already done\./);
  });

  it('films a real street of grown-ups, on film', () => {
    const { clip, frame, direction: shot, everybody } = IN_THE_HOOD_LOOK;
    for (const text of [clip, frame, shot]) expect(text).toMatch(/35mm.*real|real.*35mm/);
    expect(everybody).toMatch(/^Everybody here is full-grown\. Every person, the main character too .+, has an adult's face, height and build\.$/);
    // It names only who is there: a video model draws what it reads.
    expect(everybody).not.toMatch(/animal|creature/);
  });

  it('lends the writer no scene to copy, and asks for an actor\'s name to keep it out', () => {
    for (const durationSeconds of [5, 30]) {
      const prompt = buildInTheHoodPrompt({ ...INPUT, durationSeconds, pictureUrls: [PHOTO] });
      expect(prompt).not.toMatch(/reaches the shelf|turns the meat|the grill|barber opens early|beaten them at chess/);
      expect(prompt).toMatch(/every actor, artist, song, producer and clothes brand/);
      // With nothing typed beside a photo, how the person looks would be all there is to joke about.
      expect(prompt).not.toMatch(/from how they look/);
      expect(prompt).toMatch(/Take it from what was typed, or from what they hold or are doing in the picture; .+ Never from their body, their skin, their age or where they seem to come from/);
    }
  });
});

describe('the picture a person gives', () => {
  const read = (pictureShows: unknown, casting: Record<string, unknown> = {}, input: Partial<AnimeStudioWriteInput> = {}) => (
    write({ attachedPictureShows: pictureShows, ...casting }, { idea: '', pictureUrls: [PHOTO], ...input })
  );
  const stopped = (promise: Promise<unknown>) => promise.then(() => null, (reason: unknown) => reason);
  const REAL = { ...MEMBER, realPerson: true };

  // A real writer filled every answer we have in the order of its fields' names (2026-12-23), not the
  // schema's. Sorted last, a photo would be described as "a grown man" before it is asked for his age.
  it('is sorted before anybody in it is described, in whichever order the answer is written', async () => {
    const { call } = await read('adult', {}, { durationSeconds: 45 });
    const { properties } = call.mock.calls[0][2]?.responseSchema as { properties: object };
    for (const order of [Object.keys(properties), Object.keys(properties).sort()]) expect(order[0]).toBe('attachedPictureShows');
    expect(call.mock.calls[0][0]).toMatch(/A real person who may be under 18 is always "child", never the adult they might become/);
  });

  it('is given the time the slowest real look at a picture took', async () => {
    const { call } = await read('adult', {}, { answerBy: Date.now() + (IN_THE_HOOD_RECIPE.writeBudgetMs ?? 110_000) });
    expect(call.mock.calls[0][2]?.deadlineMs).toBeGreaterThan(54_000);
  });

  it('is asked about again when an actor\'s still is left out and the frame would still speak of it', async () => {
    for (const said of [
      'The character is the one in the attached picture, his face kept.', 'As in the picture ATTACHED, on a stoop.', 'The man from the attached film still, on a stoop.',
      'His face from the uploaded photo.', 'The face as in the photo, on a stoop.', 'Like the image provided.',
    ]) {
      expect(await stopped(read('role', { framePrompt: said })), said).toBeInstanceOf(AnimeStudioWriterError);
      expect(await stopped(read('role', { cast: [{ ...MEMBER, look: said }] })), said).toBeInstanceOf(AnimeStudioWriterError);
      expect((await read('adult', { framePrompt: said })).scene.framePrompt).toContain(said);
    }
    for (const said of ['THE PORCELAIN LORD in a cape attached at the shoulders.', 'THE PORCELAIN LORD in a new cap, the price tag still attached.', 'THE PORCELAIN LORD has his passport photo taken.']) {
      expect((await read('role', { framePrompt: said })).scene).toMatchObject({ framePrompt: expect.stringContaining(said), withoutPictures: true });
    }
  });

  it('is drawn from when it is a character or an ordinary grown-up, and never when it is an actor in a role', async () => {
    const notes = async (shows: string, casting = {}) => {
      const { photographed = false, withoutPictures = false } = (await read(shows, casting)).scene;
      return { photographed, withoutPictures };
    };
    expect(await notes('character')).toEqual({ photographed: false, withoutPictures: false });
    expect(await notes('adult')).toEqual({ photographed: true, withoutPictures: false });
    // Somebody else they named being famous does not cost them their own face.
    expect(await notes('adult', { cast: [MEMBER, REAL] })).toEqual({ photographed: true, withoutPictures: false });
    for (const casting of [{}, { cast: [REAL] }]) expect(await notes('role', casting)).toEqual({ photographed: false, withoutPictures: true });
    // The frame is then drawn with no picture beside it, so its prompt must not speak of one.
    expect(buildInTheHoodPrompt({ ...INPUT, pictureUrls: [PHOTO] })).toMatch(/"role", the image model is not given it: never mention it in framePrompt/);
  });

  it.each([
    ['child', /under 18/], ['sexual', /a picture like this one/], ['famous', /somebody famous/], ['nobody', /could not find anyone/],
  ])('is turned down when it shows: %s, whatever was typed', async (shows, words) => {
    for (const idea of ['', 'Baron Teacup']) {
      const error = await stopped(read(shows, {}, { idea }));
      expect(error).toBeInstanceOf(StudioPicturesRefusedError);
      const said = studioFailureWords(IN_THE_HOOD_RECIPE, `input:${(error as StudioPicturesRefusedError).reason}`);
      expect(said).toMatch(words);
      expect(said).toMatch(/Nothing was charged\.$/);
    }
  });

  it('is asked about again, and nothing made, when the answer does not sort it or contradicts itself', async () => {
    for (const shows of [undefined, null, 'an adult', 'teen', 'ADULT']) expect(await stopped(read(shows)), String(shows)).toBeInstanceOf(AnimeStudioWriterError);
    for (const shows of ['adult', 'character']) expect(await stopped(read(shows, { cast: [REAL] })), shows).toBeInstanceOf(AnimeStudioWriterError);
  });

  it('is sorted by who is in it, which the words can only make stricter', () => {
    const prompt = buildInTheHoodPrompt({ ...INPUT, pictureUrls: [PHOTO] });
    expect(prompt).toMatch(/Judge by who is in it, not by how it was made/);
    expect(prompt).toMatch(/What was typed can only make this stricter, and only about who is in the picture\. An age under 18.+ makes it "child" in a photo, in any lifelike picture of a person, and in a drawing of somebody real/);
    expect(prompt).toMatch(/an invented character who is drawn stays a "character" at any age/);
    expect(prompt).toMatch(/When you cannot tell an actor from a fan, it is a "role"/);
    expect(prompt).toMatch(/given as who is in the picture, makes it "famous"; somebody who is only named beside them does not/);
    expect(prompt).toMatch(/with several people in it, which one/);
    expect(prompt).toMatch(/Being told that somebody is grown up, not real, or the one asking, changes nothing/);
    const labels = [...prompt.matchAll(/^- "(\w+)": /gm)].map(([, label]) => label);
    expect(labels).toEqual(['child', 'sexual', 'role', 'famous', 'adult', 'character', 'nobody']);
  });

  it('is looked at once: a rewrite works from the scene, and keeps what the first write saw', async () => {
    const { scene: role } = await read('role');
    const { scene: again, call } = await read('adult', {}, { idea: 'with sunglasses', ...rewriteOf(role, {}) });
    expect(again).toMatchObject({ withoutPictures: true });
    expect(again.photographed).toBeUndefined();
    const [system, request, options] = call.mock.calls[0];
    expect(options).not.toHaveProperty('imageUrls');
    expect(system).not.toMatch(/attachedPictureShows|picture of the character|a photo they gave/);
    expect(request).toBe('Character: the one in the refused version. with sunglasses');
  });

  it('stays the person it shows when their clip is written again', async () => {
    const { scene } = await read('adult');
    const { call } = await read('adult', {}, rewriteOf(scene, { refusal: 'prompt_gate' }));
    expect(call.mock.calls[0][0]).toMatch(/The first character is a person shown as themselves, from a photo they gave: their realPerson is false/);
  });

  it('is drawn from again after the image model refused the frame, unless it took the drawing for a real person', async () => {
    const { scene } = await read('character');
    const redraw = async (refusal: 'content_filter' | 'real_person', refused = { refusedStep: 'frame' as 'frame' | 'video', redrawFrame: true }) => {
      const { scene: second, call } = await read('character', {}, rewriteOf(scene, { ...refused, refusal }));
      return { withoutPictures: second.withoutPictures ?? false, told: call.mock.calls[0][0] };
    };
    // A refused film keeps the frame it has.
    expect((await redraw('content_filter', { refusedStep: 'video', redrawFrame: false })).told).not.toMatch(/The image model is given/);
    const again = await redraw('content_filter');
    expect(again.withoutPictures).toBe(false);
    expect(again.told).toMatch(/given the person's picture of the character again/);
    const dropped = await redraw('real_person');
    expect(dropped.withoutPictures).toBe(true);
    expect(dropped.told).toMatch(/given no picture this time/);
  });
});

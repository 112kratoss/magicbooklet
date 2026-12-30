import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { compileScript, DIRECTOR_SCHEMA, readScript, shotSeconds, spokenSeconds } from '@/lib/anime-studio-director';
import { animeStudioInstructions, writeAnimeStudioScene, type AnimeStudioScene, type AnimeStudioWriteInput } from '@/lib/anime-studio-writer';

const START = 'https://example.supabase.co/storage/v1/object/sign/start.png?token=t';
const END = 'https://example.supabase.co/storage/v1/object/sign/end.png?token=t';

const shot = (over: Record<string, unknown> = {}) => ({
  aBodies: 'Both on the sand.', bHits: ['fist onto palm'], camera: 'Close side view', event: 'THE RUBBER PIRATE swings at THE BALD HERO.', line: null, result: 'Sand flies', seconds: 1, ...over,
});
const line = (over: Record<string, unknown> = {}) => ({ speaker: 'the bald hero', words: 'まじなぐり！', meaning: 'Serious punch!', delivery: 'low, calm', callsMove: true, ...over });
const SCRIPT = {
  step1Story: { question: 'Can Luffy make Saitama use both hands?', beats: ['Luffy attacks first.', 'So Saitama yawns.'], turn: 'The punch comes back.', ending: 'The hat lands on the bald head.' },
  step2Cast: [
    { sourceNames: ['One Punch Man', 'Saitama'], screenName: 'the bald hero', look: 'Bald, yellow suit, white cape.', fights: 'One straight punch.', voice: 'Flat and bored.', realPerson: false },
    { sourceNames: ['Monkey D. Luffy', 'Luffy'], screenName: 'THE RUBBER PIRATE', look: 'Red vest, blue shorts, a scar.', fights: 'Stretching whips.', voice: 'Raspy and loud.', realPerson: false },
  ],
  step2SourceWorks: ['One Piece'],
  step3Look: { style: 'Thick ink', palette: 'Yellow on teal', place: 'A white beach', light: 'Hard noon sun' },
  step4Language: 'Japanese',
  step4Script: [
    shot({ event: 'Luffy swings at THE BALD HERO.' }),
    shot({ line: line(), seconds: 1.1 }),
    shot({ seconds: 3 }),
    shot({ bHits: [], camera: 'Close on the face', event: 'THE BALD HERO smiles under the hat.', seconds: 1.4 }),
  ],
  step5Sound: 'Dry cracks, then booms.',
  step6FramePrompt: 'THE BALD HERO large on the right, Luffy lunging from the left.',
  step7Notes: 'Fine.',
  step7Title: 'THE BALD HERO vs THE RUBBER PIRATE',
};

const INPUT: AnimeStudioWriteInput = {
  idea: 'one punch man vs luffy', durationSeconds: 15, quality: '480p', givenFrameUrl: null, ideaRefused: false, rewrite: null, answerBy: Date.now() + 500_000,
};
async function write(input: Partial<AnimeStudioWriteInput> = {}, answer: Record<string, unknown> = SCRIPT) {
  const answered = async () => ({ enhancedPrompt: JSON.stringify(answer) });
  const [direct, call] = [vi.fn(answered), vi.fn(answered)];
  const scene = await writeAnimeStudioScene({ ...INPUT, ...input }, { direct: direct as never, call: call as never });
  const [writer, system, request, options] = direct.mock.calls[0] as unknown as [string, string, string, Record<string, unknown>] ?? [];
  return { scene, direct, call, writer, system, request, options };
}
const refused = (previous: AnimeStudioScene, over: Record<string, unknown> = {}) => (
  { level: 1 as const, refusedStep: 'video' as const, refusal: 'content_filter' as const, redrawFrame: false, previous, ...over });

describe('the one writer of Anime Studio', () => {
  it('is asked once, for the whole film, and is given all the time there is', async () => {
    const { direct, call, writer, request, options } = await write({ answerBy: Date.now() + 500_000 });
    expect(direct).toHaveBeenCalledTimes(1);
    expect(call).not.toHaveBeenCalled();
    expect(writer).toBe('claude-opus-5.6');
    expect(request).toContain('one punch man vs luffy');
    expect(options).toMatchObject({ responseSchema: DIRECTOR_SCHEMA, answerTokens: 40_000, effort: 'low', silentForMs: 150_000 });
    expect(options.deadlineMs).toBeGreaterThan(480_000);
    // The most one script can cost, whatever it is of: one thought for 56,000 tokens on the model before.
    expect((await write({ durationSeconds: 45 })).options.answerTokens).toBe(40_000);
  });

  it('has its script filmed as it was written, with every name taken out', async () => {
    const { scene } = await write();
    expect(scene.brief).toContain('THE RUBBER PIRATE swings at THE BALD HERO.');
    expect(scene.brief).toContain('THE BALD HERO (low, calm): "まじなぐり！"');
    expect(scene.brief).toContain('THE BALD HERO: Bald, yellow suit, white cape. One straight punch. Voice, speaking Japanese: Flat and bored.');
    expect(scene.brief).toContain('Only THE BALD HERO and THE RUBBER PIRATE, both adults. Only the quoted words are spoken, each once, in clear Japanese.');
    for (const text of [scene.brief, scene.scene, scene.framePrompt, scene.title, JSON.stringify(scene.script)]) expect(text).not.toMatch(/Luffy|Saitama|One Piece/);
    expect(scene).toMatchObject({ drawsFrame: true, title: 'THE BALD HERO vs THE RUBBER PIRATE', lines: [{ speaker: 'THE BALD HERO', words: 'まじなぐり！' }] });
  });

  it('says nothing that calls somebody by name', async () => {
    const calls = { ...SCRIPT, step4Script: [shot({ line: line({ words: 'Take this, Luffy!' }) }), shot()] };
    const { scene } = await write({}, calls);
    expect(scene.lines).toEqual([]);
    expect(scene.brief).toContain('Nobody speaks a word.');
    expect(scene.brief).not.toContain('Take this');
    // Joined to another word, a name is still one.
    const joined = { ...SCRIPT, step2Cast: [SCRIPT.step2Cast[0], { ...SCRIPT.step2Cast[1], sourceNames: ['Luffy', 'ルフィ'] }], step4Script: [shot({ line: line({ words: 'ルフィパンチ！' }) }), shot()] };
    expect((await write({}, joined)).scene.lines).toEqual([]);
  });

  it('keeps its own headings whoever is in the film', async () => {
    const light = { ...SCRIPT, step2Cast: [{ ...SCRIPT.step2Cast[0], sourceNames: ['Light Yagami', 'Light'], screenName: 'THE STUDENT' }, SCRIPT.step2Cast[1]] };
    const { brief } = (await write({}, light)).scene;
    expect(brief).toContain('LIGHTING: Hard noon sun');
    expect(brief.match(/^THE STUDENT:/gm)).toHaveLength(1);
  });

  it('is asked again for a script with nothing to film, or no first picture', async () => {
    await expect(write({}, { ...SCRIPT, step4Script: [] })).rejects.toThrow('no shots');
    await expect(write({}, { ...SCRIPT, step6FramePrompt: '' })).rejects.toThrow('no first frame');
    const direct = vi.fn().mockResolvedValueOnce({ enhancedPrompt: 'Sorry.' }).mockResolvedValue({ enhancedPrompt: JSON.stringify(SCRIPT) });
    const call = vi.fn();
    expect((await writeAnimeStudioScene(INPUT, { direct, call })).title).toBe('THE BALD HERO vs THE RUBBER PIRATE');
    expect(direct).toHaveBeenCalledTimes(2);
    expect(call).not.toHaveBeenCalled();
  });

  it('has the everyday writers write the script when it fails for good', async () => {
    const direct = vi.fn().mockRejectedValue(new Error('down'));
    const call = vi.fn().mockResolvedValue({ enhancedPrompt: JSON.stringify(SCRIPT) });
    const scene = await writeAnimeStudioScene(INPUT, { direct, call });
    expect(scene.brief).toContain('THE RUBBER PIRATE swings at THE BALD HERO.');
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0].slice(0, 2)).toEqual(direct.mock.calls[0].slice(1, 3));
  });

  describe('still writing when its time is nearly up', () => {
    afterEach(() => { vi.useRealTimers(); });

    it('is waited for to the end, and what the everyday writers wrote meanwhile is filmed only then', async () => {
      vi.useFakeTimers();
      const direct = vi.fn(() => new Promise<never>(() => undefined));
      const call = vi.fn().mockResolvedValue({ enhancedPrompt: JSON.stringify(SCRIPT) });
      const settled = vi.fn();
      const writing = writeAnimeStudioScene({ ...INPUT, answerBy: Date.now() + 700_000 }, { direct: direct as never, call }).then(settled);
      await vi.advanceTimersByTimeAsync(570_000);
      expect(call).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(call).toHaveBeenCalledTimes(1);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(9_000);
      await writing;
      expect(settled.mock.calls[0][0].brief).toContain('THE RUBBER PIRATE swings');
      expect(direct).toHaveBeenCalledTimes(1);
    });
  });

  it('starts and ends the film on the pictures the person gave, and draws none', async () => {
    const { scene, options, system } = await write({ givenFrameUrl: START, givenEndFrameUrl: END }, { ...SCRIPT, step6FramePrompt: '' });
    expect(options.imageUrls).toEqual([START, END]);
    expect(system).toContain('It ends on the second');
    expect(scene.drawsFrame).toBe(false);
    expect((await write({ givenFrameUrl: START })).system).not.toContain('It ends on the second');
  });
});

describe('what is said', () => {
  const told = (over: Partial<AnimeStudioWriteInput> = {}) => animeStudioInstructions({ ...INPUT, ...over });

  it('is Japanese unless the person asks for another language or writes the lines (owner, 2026-12-27)', () => {
    expect(told()).toContain('Everything else is said in Japanese, as in the anime, whatever language the idea is typed in: another language only when the idea asks for one');
    expect(told()).toContain('those the idea writes itself, word for word in the language it writes them in');
  });

  it('is spoken in the language the script names', async () => {
    const english = { ...SCRIPT, step4Language: 'English', step4Script: [shot({ line: line({ words: 'This ends now!' }) }), shot()] };
    expect((await write({}, english)).scene.brief).toContain('each once, in clear English.');
  });

  it('is given the voice\'s own time, out of the shots around it', () => {
    expect(spokenSeconds('まじなぐり！')).toBeCloseTo(5 / 7);
    expect(spokenSeconds('This ends now!')).toBeCloseTo(3 / 2.7);
    const shots = readScript({ ...SCRIPT, step4Script: [shot(), shot({ line: line(), seconds: 0.5 }), shot({ seconds: 0.3 }), shot({ seconds: 4 })] }, (words) => words)!.shots;
    const seconds = shotSeconds(shots, 6);
    expect(seconds[1]).toBeCloseTo(0.95 + 5 / 7);
    // A drawing of an impact keeps its length.
    expect(seconds[2]).toBeCloseTo((0.3 * 6) / 5.8);
    expect(seconds.reduce((sum, length) => sum + length, 0)).toBeCloseTo(6);
    // More said than there is time for still ends with the film.
    const crowded = shotSeconds(shots.map((one) => ({ ...one, line: { speaker: 'A', words: 'あ'.repeat(30), meaning: '', delivery: '', callsMove: false } })), 5);
    expect(crowded.reduce((sum, length) => sum + length, 0)).toBeCloseTo(5);
  });
});

describe('a script as a brief', () => {
  const film = (shots: unknown[], durationSeconds = 15) => {
    const script = readScript({ ...SCRIPT, step4Script: shots }, (words) => words)!;
    return compileScript(script, { durationSeconds, cast: [], lines: [] });
  };

  it('runs its shots from the first second to the last', () => {
    const times = [...film(SCRIPT.step4Script).matchAll(/^([\d.]+)-([\d.]+)s:/gm)].map(([, from, to]) => [Number(from), Number(to)]);
    expect(times[0][0]).toBe(0);
    expect(times.at(-1)?.[1]).toBe(15);
    times.slice(1).forEach(([from], index) => expect(from).toBe(times[index][1]));
  });

  it('is one continuous take when the idea asks for one, however many moments it has', async () => {
    const take = { ...SCRIPT, step3OneTake: true };
    expect((await write({}, take)).scene.brief).toContain('CAMERA: One continuous shot, no cuts');
    expect((await write({}, { ...take, step4Script: [shot()] })).scene.brief).toMatch(/One continuous shot[^]*0-15s:/);
    expect((await write()).scene.brief).toContain('CAMERA: Hard cuts');
    expect(animeStudioInstructions(INPUT)).toContain('one unbroken take');
  });

  it('holds a sheet the person starts on for a second, and films its shots after it', async () => {
    const sheet = { ...SCRIPT, step3StartsOnSheet: true, step6FramePrompt: '' };
    const { brief } = (await write({ givenFrameUrl: START }, sheet)).scene;
    expect(brief).toMatch(/^THE FIRST FRAME IS A REFERENCE SHEET[^]*HARD CUT to shot 1/);
    const times = [...brief.matchAll(/^([\d.]+)-([\d.]+)s:/gm)].map(([, from, to]) => [Number(from), Number(to)]);
    expect([times[0][0], times.at(-1)?.[1]]).toEqual([1, 15]);
    // Its cut away is no cut in the take.
    expect((await write({ givenFrameUrl: START }, { ...sheet, step3OneTake: true })).scene.brief).toContain('CAMERA: After the sheet, one continuous shot, no cuts');
    // A frame the run draws is never one, whatever the script says of it.
    expect((await write({}, { ...sheet, step6FramePrompt: SCRIPT.step6FramePrompt })).scene.brief).not.toContain('REFERENCE SHEET');
    expect(animeStudioInstructions({ ...INPUT, givenFrameUrl: START })).toContain('a character sheet, a storyboard');
  });

  it('is refused here when nothing more can be left out of it, before anything is drawn or charged', async () => {
    const words = Array.from({ length: 38 }, () => shot({ event: `${'x'.repeat(599)}.` }));
    await expect(write({ durationSeconds: 45 }, { ...SCRIPT, step4Script: words })).rejects.toThrow('longer than the film model takes');
  });

  it('never outgrows what the film model takes', () => {
    const long = film(Array.from({ length: 38 }, () => shot({ event: 'x'.repeat(300), result: 'y'.repeat(250) })), 45);
    expect(long.length).toBeLessThanOrEqual(19_500);
    expect(long).toContain('x'.repeat(300));
    expect(long).not.toContain('yyy');
    expect(film([shot(), shot()])).toContain('Sand flies');
  });
});

describe('a refused film', () => {
  it('has its script edited by the everyday writers, never thought through again', async () => {
    const first = (await write()).scene;
    const { direct, call } = await write({ runHasFrame: true, rewrite: refused(first) });
    expect(direct).not.toHaveBeenCalled();
    const [system, request, options] = call.mock.calls[0] as unknown as [string, string, { responseSchema: unknown }];
    expect(system).toContain('This is an edit of a finished script');
    expect(system).toContain('Nobody calls a technique by its name this time');
    expect(system).toContain('never change, swap or leave out a face, a hairstyle, a marking, a garment or a colour');
    expect(request).toContain('THE BALD HERO smiles under the hat.');
    expect(request.slice(request.indexOf('The refused script'))).not.toMatch(/sourceNames|Saitama|One Piece/);
    expect(options.responseSchema).toBe(DIRECTOR_SCHEMA);
  });

  it('keeps the looks it had, and its own picture', async () => {
    const first = (await write()).scene;
    const restyled = { ...SCRIPT, step2Cast: SCRIPT.step2Cast.map((member) => ({ ...member, look: 'Somebody else.' })), step6FramePrompt: '' };
    const { scene } = await write({ runHasFrame: true, rewrite: refused(first) }, restyled);
    expect(scene.cast.map(({ look }) => look)).toEqual(first.cast.map(({ look }) => look));
    expect(scene.brief).not.toContain('Somebody else.');
    // Its prompt stays with it, for whoever has to be told what the picture shows.
    expect(scene).toMatchObject({ drawsFrame: false, framePrompt: first.framePrompt });
    // One whose picture was refused draws it again, from the words it had where the edit gives none.
    const again = await write({ rewrite: refused(first, { refusedStep: 'frame', redrawFrame: true }) }, { ...SCRIPT, step6FramePrompt: '' });
    expect(again.scene).toMatchObject({ drawsFrame: true, framePrompt: first.framePrompt });
  });

  it('keeps every line but a technique\'s name, whatever the edit left out', async () => {
    const speaking = { ...SCRIPT, step4Script: [
      shot({ line: line({ speaker: 'THE RUBBER PIRATE', words: 'かかってこい！', callsMove: false }) }), shot({ line: line() }), shot({ line: line({ words: 'らせんがん！' }) }), shot(),
    ] };
    const first = (await write({}, speaking)).scene;
    const edited = { ...speaking, step4Script: [shot(), shot(), shot({ line: line({ words: 'これでおわりだ！', callsMove: false }) }), shot()] };
    const { scene } = await write({ runHasFrame: true, rewrite: refused(first) }, edited);
    expect(scene.lines?.map(({ words }) => words)).toEqual(['かかってこい！', 'これでおわりだ！']);
    expect(scene.brief).toContain('"かかってこい！"');
    expect(scene.brief).not.toMatch(/まじなぐり|らせんがん/);
  });

  it('tells what the person\'s pictures show when it is made without them', async () => {
    const first = (await write({ givenFrameUrl: START })).scene;
    const told = animeStudioInstructions({ ...INPUT, givenFrameUrl: START, rewrite: refused(first, { level: 2, filmWithoutFrame: true }) });
    expect(told).toContain('made from words alone');
    // A script is edited, never staged anew.
    expect(told).toContain('one step further in the words alone');
    expect(told).not.toContain('stage the same action another way');
  });

  it('gives no line back to a film that read as sexual, and says its frame is one whole picture', async () => {
    const speaking = { ...SCRIPT, step3OneTake: true, step6FramePrompt: 'Both on the sand, a banner that says "SALE".', step4Script: [shot({ line: line({ words: 'かかってこい！', callsMove: false }) }), shot()] };
    const first = (await write({}, speaking)).scene;
    const edited = { ...speaking, step3OneTake: false, step4Script: [shot(), shot()], step6FramePrompt: '' };
    const lines = async (refusal: 'prompt_gate' | 'content_filter') => (await write({ runHasFrame: true, rewrite: refused(first, { refusal }) }, edited)).scene;
    expect((await lines('content_filter')).lines).toHaveLength(1);
    const film = await lines('prompt_gate');
    expect(film.lines).toEqual([]);
    // How the film is cut is not the editor's to change.
    expect(film.brief).toContain('One continuous shot');
  });

  it('is still written again for a run whose scene has no script', async () => {
    const { script: _script, ...older } = (await write()).scene;
    const { call } = await write({ rewrite: refused(older) });
    expect((call.mock.calls[0] as unknown as string[])[0]).not.toContain('This is an edit of a finished script');
  });
});

describe('the instructions', () => {
  it('hold a longer film to more of everything', () => {
    const [short, long] = [5, 45].map((durationSeconds) => animeStudioInstructions({ ...INPUT, durationSeconds }));
    expect(short).toContain('6 to 7 shots');
    expect(long).toContain('40 to 48 shots');
    expect(long).toContain('This film has at least 57.');
  });

  it('keep a fast body one solid body, never a ghost of itself', () => {
    const told = animeStudioInstructions(INPUT);
    // "How a fast body is smeared" came back as doubled outlines, and those as see-through fighters.
    expect(told).not.toContain('smeared');
    expect(told).toContain('one body, with only the arms and weapons that are theirs');
    expect(told).toContain('Never a doubled outline, an after-image, a ghost');
    // Somebody whose own power is to make copies still makes them.
    expect(told).toContain('each copy is a solid body of its own');
    expect(told).toContain('somebody whose own look or power it is');
  });

  it('give every exchange a shot of its own', () => {
    // The live "ichigo vs zoro" (2026-12-30) held three to seven moves a shot, and those shots came back
    // hidden in an explosion or melted together; the liked Kling fights give each one its own shot.
    for (const durationSeconds of [5, 10, 15, 30, 45]) {
      const told = animeStudioInstructions({ ...INPUT, durationSeconds });
      expect(told).toContain('is one exchange: one attack and its answer, at most two hits and never more than two in one second, and nothing else happens in it');
      expect(told).not.toContain('holds more than four hits');
      expect(told).not.toContain('continuous take of 2 to 2.5 seconds');
    }
  });

  it('keep a throw in the exchange it answers, and give each hitless shot the same name everywhere', () => {
    const told = animeStudioInstructions(INPUT);
    expect(told).toContain('The throw or slam that answers an attack is part of its exchange; where the body lands, far across the place, is the next shot.');
    // A change of form has one hit, and the shot after an ink drawing has its landing: only the ink drawing, the
    // dead stop and the last shot are without one, in bHits and in STEP 7 alike.
    expect(told).toContain('Its one hit is what the change itself does to the other');
    expect(told).toContain("which is that shot's hit");
    expect(told).toContain('Empty only in an ink drawing, the dead stop and the last shot.');
    // The example names its fighters as every event must.
    expect(told).toContain("spinning into THE COOK's crossed forearms");
  });

  it('keep the exchanges and the dead stop out of a film that is no fight', () => {
    const told = animeStudioInstructions(INPUT);
    expect(told).toContain('none of the counts of shots and hits below hold, nor the exchanges or the dead stop');
    expect(told).toContain('in a fight, the total silence of the dead stop');
    expect(told).toContain('that in a fight every shot is one exchange');
  });

  it('give a transformation its own shot, in full view', () => {
    // Bankai came back inside its own black smoke, sharing a shot with a throw and a slash.
    const told = animeStudioInstructions(INPUT);
    expect(told).toContain('A transformation is an exchange of its own, its own shot of 0.6 to 1 second');
    expect(told).toContain('never hidden in the smoke, glow or dark it gives off');
    expect(told).not.toContain('that same movement becomes the next strike');
  });

  it('stop dead in silence before the finishing blow, every time', () => {
    const told = animeStudioInstructions(INPUT);
    expect(told).toContain('The one still moment, and every fight has it: a dead stop of 0.3 to 0.5 seconds, a shot of its own right before the finishing blow, in total silence.');
    expect(told).toContain('Empty only in an ink drawing, the dead stop and the last shot.');
    expect(told).toContain('the total silence of the dead stop before the finishing blow');
    expect(told).toContain('that the dead stop stands right before the finishing blow');
    // The check that every shot holds a hit must not take the stop out again.
    expect(told).toContain('is without one but an ink drawing and the dead stop');
    // Nor the pace rule, nor the ban on standing and waiting, nor the words an event may not use (review of #1232).
    expect(told).toContain('never more than 1.2 seconds pass without one, the dead stop aside');
    expect(told).toContain('outside the dead stop nobody stands, poses, stares, floats or waits');
    expect(told).toContain('The dead stop is the one still event, told by what still moves in it.');
    expect(told).not.toContain('a breath apart');
    expect(told).not.toContain('The one still moment allowed');
  });

  it('make up for the hits one shot may no longer hold with more shots', () => {
    // Held to four hits a shot and to nothing else, the writer made a slower film instead of a faster cut.
    const told = animeStudioInstructions({ ...INPUT, durationSeconds: 30 });
    expect(told).toContain('26 to 32 shots');
    expect(told).toContain('This film has at least 36.');
    // What is asked for fits at any length, with room to spare (review of #1232): in the time no line, ink drawing,
    // dead stop or last picture takes, at two hits a second at most, plus two under each line; and in the fewest
    // shots, at two a shot, beside the ink drawing, the dead stop, the last picture and a change of form.
    for (const durationSeconds of [5, 10, 15, 30, 45]) {
      const told = animeStudioInstructions({ ...INPUT, durationSeconds });
      const [, least, hits] = /(\d+) to \d+ shots[\s\S]*This film has at least (\d+)\./.exec(told)!.map(Number);
      const lines = Number(/Lines: at most (\d+) in the film/.exec(told)![1]);
      const fought = durationSeconds - lines * 2.2 - 2;
      expect(hits).toBeLessThanOrEqual(0.9 * (fought * 2 + lines * 2));
      expect(hits).toBeLessThanOrEqual(0.9 * (least - 4) * 2);
    }
  });

  it('show a shot that keeps the limit, and count a rush of blows as one', () => {
    const told = animeStudioInstructions(INPUT);
    expect(told).toContain('A good event, of one second and one exchange,');
    expect(told).not.toContain('of two seconds and three hits');
    expect(told).not.toContain('his low sweep is jumped over');
    expect(told).toContain('is told as one hit and counts as one');
  });

  it('keep the time a line needs among the short shots of one exchange each', () => {
    // Review of #1232: 15 s in the new range, three nine-kana lines written short, and the last scaling took the
    // end of every line again ("Serious Punch").
    const line = { speaker: 'A', words: 'あ'.repeat(9), meaning: '', delivery: '', callsMove: false };
    const shots = [
      ...[0, 1, 2].map(() => ({ line, seconds: 1.2 })),
      ...Array.from({ length: 10 }, () => ({ line: null, seconds: 0.8 })),
      { line: null, seconds: 0.3 }, { line: null, seconds: 0.3 }, { line: null, seconds: 0.4 }, { line: null, seconds: 1.3 },
    ];
    const lengths = shotSeconds(shots, 15);
    const voice = 0.95 + spokenSeconds(line.words);
    for (const length of lengths.slice(0, 3)) expect(length).toBeGreaterThanOrEqual(voice - 1e-9);
    expect(lengths.reduce((sum, length) => sum + length, 0)).toBeCloseTo(15, 6);
  });

  it('give a five-second film a line short enough to leave the other shots their least', () => {
    // Re-check of #1232: twelve kana take 2.7 s, and a 5 s film then cut its last picture to 0.76 s and its hits to
    // 0.35 s. Six kana leave a line shot, the dead stop, the finishing blow, the ink drawing, the landing and the
    // last picture all their length.
    expect(animeStudioInstructions({ ...INPUT, durationSeconds: 5 })).toContain('at most six characters. In another language at most two words.');
    expect(animeStudioInstructions({ ...INPUT, durationSeconds: 10 })).toContain('at most twelve characters. In another language at most four words.');
    const line = { speaker: 'A', words: 'あ'.repeat(6), meaning: '', delivery: '', callsMove: false };
    const lengths = shotSeconds([{ line, seconds: 1 }, { line: null, seconds: 0.4 }, { line: null, seconds: 0.6 }, { line: null, seconds: 0.3 }, { line: null, seconds: 0.6 }, { line: null, seconds: 1.2 }], 5);
    expect(lengths[0]).toBeGreaterThanOrEqual(0.95 + spokenSeconds(line.words) - 1e-9);
    expect(Math.min(lengths[2], lengths[4])).toBeGreaterThanOrEqual(0.5 - 1e-9);
    expect(lengths[5]).toBeGreaterThanOrEqual(1);
  });

  it('tell a line the time the film gives it', () => {
    const told = animeStudioInstructions(INPUT);
    for (const [kana, words] of [[6, 'six kana'], [9, 'nine'], [12, 'twelve']] as const) {
      const seconds = Number(new RegExp(`${words} (?:take )?(\\d\\.\\d)`).exec(told)![1]);
      // As long as the brief makes a shot with that line, so that nothing is taken from the shots around it.
      const [given] = shotSeconds([{ line: { words: 'あ'.repeat(kana) } as never, seconds: 0.5 }, { line: null, seconds: 20 }], 20);
      expect(Math.abs(seconds - given)).toBeLessThan(0.1);
    }
  });

  it('split a fight in one take into moments, which are no cuts', () => {
    expect(animeStudioInstructions(INPUT)).toContain('A fight in one take has as many moments as it would have shots, and a moment is no cut');
  });

  it('leave a script that is only edited its own counts', async () => {
    const first = (await write()).scene;
    const told = animeStudioInstructions({ ...INPUT, rewrite: refused(first) });
    expect(told).toContain('The counts and limits of shots and hits, and STEP 7, are for a new script');
    expect(animeStudioInstructions(INPUT)).not.toContain('are for a new script');
  });

  it('call a fighter by one name, vary what meets what, and tear only what is worn', () => {
    const told = animeStudioInstructions(INPUT);
    expect(told).toContain('by their screenName, or by a pronoun where only one of them, or the two together, can be meant, and by nothing else');
    expect(told).toContain('A copy is "a copy of" and the screenName');
    expect(told).toContain('at most three times in the film');
    expect(told).toContain('something their look says they wear or carry');
  });

  it('account for every hand and every weapon', () => {
    const told = animeStudioInstructions(INPUT);
    // In the look, which the film model is given.
    expect(told.split('\n').find((rule) => rule.startsWith('- look:'))).toContain('what each hand holds and where every other weapon is');
    expect(told).toContain('An arm that is missing strikes, holds and blocks nothing.');
    expect(told).toContain('A hand that holds a weapon strikes with that weapon');
    // A script put one sword in the teeth in the look and another in the shots, and threw a fist with both hands full.
    expect(told).toContain('Each weapon stays where the look puts it, the same one in the same hand or in the teeth');
    expect(told).toContain('Somebody with a weapon in every hand has no fist');
    // One put away on screen is not put back by the check at the end.
    expect(told).toContain('that every weapon is where its look puts it or where a shot has since moved it');
    expect(told.split('\n').find((rule) => rule.startsWith('- bHits:'))).toContain('which hand, foot or weapon');
  });

  it('leave a quiet idea quiet', () => {
    expect(animeStudioInstructions(INPUT)).toContain('nothing becomes a fight that nobody asked for');
  });

  it('never ask for the known characters to be drawn as anybody else', () => {
    expect(animeStudioInstructions(INPUT)).toContain('Never an original design, a variation or a stand-in.');
  });
});

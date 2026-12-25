// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { describeLayoutOperations } from '@/lib/layout-agent-catalogue';
import { LAYOUT_ASSISTANT_WITHHELD_OPS } from '@/lib/layout-assistant';
import { buildLayoutAssistantSystemPrompt, layoutAssistantOpGroups, layoutOpGroupText, layoutOpIndexLines } from '@/lib/layout-assistant-prompt';
import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_FEATURES } from '@/lib/layout-features';
import { LAYOUT_SIZE_NOTE, LAYOUT_STAGE_NOTE } from '@/lib/layout-make-group';
import { LAYOUT_OP_GROUPS, LAYOUT_OP_GROUP_LIMITS, chooseLayoutOpGroups, layoutOpGroupOf, type LayoutOpGroup } from '@/lib/layout-op-groups';
import { LAYOUT_OP_NAMES } from '@/lib/layout-op-schemas';
import { applyLayoutOps } from '@/lib/layout-ops';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';

import typed from './fixtures/layout-assistant-messages.json';

const bytes = (text: string): number => new TextEncoder().encode(text).length;
const TABLE: Readonly<Record<string, LayoutOpGroup>> = LAYOUT_OP_GROUPS;
const names = Object.keys(TABLE);

/** Forty typical messages: every example the empty panel offers, and what people type, in ten languages. */
const { examples } = LAYOUT_STUDIO_WORDS.assistant;
const messages = [
  ...[...examples.empty, ...examples.unnamed, ...examples.one('June'), ...examples.two('June', 'Kenji')].map((message) => ({ language: 'en', message, needs: [] as string[] })),
  ...(typed as { language: string; message: string; needs: string[] }[]),
];
const chosenFor = (message: string, history: { role: 'user' | 'assistant'; text: string }[] = []) => layoutAssistantOpGroups(createLayoutDoc(), { message, history });
const sizeWith = (groups: readonly string[]) => bytes(buildLayoutAssistantSystemPrompt()) + groups.reduce((sum, group) => sum + bytes(layoutOpGroupText(group)), 0);

describe('the groups of operations a message may leave out', () => {
  // Review of the film (nit 13).
  it('knows another angle however it is asked for, and does not take flour or a tremendous thing for the camera’s', () => {
    for (const message of ['Duplicate this shot', 'Copy the shot and go closer', 'Agrega otro ángulo', 'Adiciona outro ângulo']) expect(chosenFor(message), message).toContain('film');
    for (const message of ['Put flour on the table', 'Make the tower tremendous', 'Un éxito tremendo']) expect(chosenFor(message), message).not.toContain('shake_and_focus');
    for (const message of ['Rends le fond flou', 'A câmera treme no golpe']) expect(chosenFor(message), message).toContain('shake_and_focus');
  });

  it('hold each operation once, none of them unknown or withheld, and only features there are', () => {
    const grouped = Object.values(TABLE).flatMap((group) => Object.keys(group.ops));
    expect(new Set(grouped).size).toBe(grouped.length);
    for (const op of grouped) {
      expect(LAYOUT_OP_NAMES).toContain(op);
      expect(LAYOUT_ASSISTANT_WITHHELD_OPS).not.toContain(op);
    }
    for (const group of Object.values(TABLE)) for (const feature of group.features ?? []) expect(LAYOUT_FEATURES).toHaveProperty(feature);
    expect(layoutOpGroupOf('perform_fight')).toBe('fight');
    expect(layoutOpGroupOf('move_entity')).toBeNull();
    expect(layoutOpGroupOf('constructor')).toBeNull();
  });

  it('are inside their sizes', () => {
    for (const line of layoutOpIndexLines()) expect(bytes(line), line).toBeLessThanOrEqual(LAYOUT_OP_GROUP_LIMITS.indexLine);
    for (const name of names) {
      expect(bytes(layoutOpGroupText(name)), name).toBeLessThanOrEqual(LAYOUT_OP_GROUP_LIMITS.group);
      for (const line of layoutOpGroupText(name).split('\n')) expect(bytes(line), line.slice(0, 40)).toBeLessThanOrEqual(LAYOUT_OP_GROUP_LIMITS.operation);
    }
  });

  it('have words a message can be matched with: small letters, a star only at the end', () => {
    for (const name of names) for (const word of TABLE[name]!.words) expect(word, name).toMatch(/^[a-z]+(?:[ -][a-z]+)*\*?$/u);
  });
});

describe('the notes a message is sent with', () => {
  it('are there for each of forty typical messages that needs them', () => {
    expect(messages).toHaveLength(40);
    const missed = messages.filter(({ message, needs }) => !needs.every((group) => chosenFor(message).includes(group)));
    // One says "run after" without a word for a chase: its model asks for the notes.
    expect(missed.map(({ message }) => message)).toEqual(["Fais courir la femme après l'homme."]);
  });

  it.each([
    ['please dono ko ladao', 'fight'],
    ['haz que los dos se peleen en el shot', 'fight'],
    ['move os dois para lutar', 'fight'],
    ['Kenji attacks June and she falls', 'fight'],
    ['make them box', 'fight'],
    ['They wrestle on the floor', 'fight'],
    ['He throws a right hook', 'fight'],
    ['Have them waltz', 'routines'],
    ['June runs away from Kenji and he goes after her', 'routines'],
    ['Two cars racing down the street', 'routines'],
    ['Кенджи бьёт Джун', 'fight'],
    ['让他们打架', 'fight'],
    ['Lass die beiden tanzen', 'routines'],
    ['Light her from behind, warm and low', 'direction'],
    ['Haz que Ana diga hola a los tres segundos', 'direction'],
    ['彼女に赤いコートを着せて', 'direction'],
    ['Ana smiles, then bursts into tears', 'face'],
    ['she is delighted', 'face'],
    ['he looks proud', 'face'],
    ['make her blush', 'face'],
    ['Give her a scared expression', 'face'],
    ['June closes her eyes', 'face'],
    ['Ben is furious and then worried', 'face'],
    ['June nods, then shakes her head', 'face'],
    ['She sobs and gasps', 'face'],
    ['He raises an eyebrow, bored', 'face'],
    ['Haz que Ana sonría', 'face'],
    ['アナが笑う', 'face'],
    ['Ana ağlasın', 'face'],
    ['Er schreit und weint', 'face'],
    ['Она улыбается', 'face'],
    ['Ela sorri para a câmera', 'face'],
    ['Make it snow hard', 'effects'],
    ['The car explodes behind them at 3 seconds', 'effects'],
    ['She vanishes at 4 s', 'effects'],
    ['He fires a beam at the tank', 'effects'],
    ['Pon humo detrás de Ana', 'effects'],
    ['Une explosion derrière eux', 'effects'],
    ['Asap keluar dari mobil', 'effects'],
    ['बारिश करो', 'effects'],
    ['Кенджи исчезает в дыму', 'effects'],
    ['雨を降らせて', 'effects'],
    ['An army of soldiers waits behind her', 'make'],
    ['Build me a golden throne', 'make'],
    ['Make him 30 metres tall', 'make'],
    ['Put them in a snowy desert with mountains', 'make'],
    ['Pon una multitud detrás de June', 'make'],
    ['एक विशाल महल बनाओ', 'make'],
    ['後ろに群衆を置いて', 'make'],
    ['Add a close-up of June as another shot', 'film'],
    ['Cut from the wide to her face, then hold in slow motion', 'film'],
    ['Haz otra toma desde el otro lado', 'film'],
    ['Mach daraus einen Film mit drei Einstellungen', 'film'],
    ['把这三个镜头剪辑在一起', 'film'],
    ['Shake the camera when the door slams', 'shake_and_focus'],
    ['Rack focus from June to Kenji at 3 seconds', 'shake_and_focus'],
    ['Enfoca a Kenji cuando June se vaya', 'shake_and_focus'],
    ['カメラが揺れるようにして', 'shake_and_focus'],
  ])('are there for "%s"', (message, group) => {
    expect(chosenFor(message)).toContain(group);
  });

  it('are not sent for a word that only begins or ends alike', () => {
    for (const message of ['Put the train on the bridge.', 'Dos en la mesa', 'Danke, die Kamera tiefer', 'Schwenk nach links', 'La cámara más alta', 'Un grand tableau dans la pièce', 'A woman in a red combine', 'Make her look at Ben', 'Elle sort de son bureau', 'カメラを引いて撮影して', 'A table with a glare on it at noon', 'Two nodes of a grid', 'Do it asap, and closer', 'Explore the back of the room', 'A better apparel shop', 'Поставь его лучше сюда', 'आगे बढ़ो', '火车在左边', '연기자를 왼쪽으로', 'Make the shot ten seconds long.', 'Put the camera on a dolly for this shot.', 'Un trem passa atrás dela', 'Abre la cortina', 'اجعل الغرفة جاهزة', 'Put a hydrant by the scene', 'She never looks back', 'Make the car bigger', 'Move Kenji two metres left', 'Three people at a table']) {
      expect(chosenFor(message), message).toEqual([]);
    }
  });

  it('cost the forty little on the average, and none more than the most', () => {
    const sizes = messages.map(({ message }) => sizeWith(chosenFor(message)));
    // The notes alone: what every message has is held to its own limit, and grows with each group.
    expect(sizes.reduce((sum, size) => sum + size, 0) / sizes.length - sizeWith([])).toBeLessThan(1_600);
    for (const size of sizes) expect(size).toBeLessThanOrEqual(LAYOUT_OP_GROUP_LIMITS.fixed + LAYOUT_OP_GROUP_LIMITS.chosen);
    // The panel's own examples carry none.
    for (const { message } of messages.slice(0, 12)) expect(chosenFor(message), message).toEqual([]);
  });

  it('follow the last two turns and what the open scene uses, whatever is written', () => {
    const turn = (text: string) => ({ role: 'user' as const, text });
    expect(chosenFor('Make it slower.', [turn('Have them dance.'), turn('Good.')])).toEqual(['routines']);
    expect(chosenFor('Make it slower.', [turn('Have them dance.'), turn('Good.'), turn('Now the car.')])).toEqual([]);
    const fought = applyLayoutOps(createLayoutDoc(), [{ op: 'stage_routine', shotId: 'sh1', kind: 'fight', performers: 2, idPrefix: 'f', x: 0, z: 0, seed: 1 }]);
    if (!fought.ok) throw new Error('refused');
    expect(layoutAssistantOpGroups(fought.doc, { message: 'Make it slower.', history: [] })).toEqual(['fight']);
  });

  it('say what a size and a stage take once, where they are needed, and the rest of what the operations take always', () => {
    const always = buildLayoutAssistantSystemPrompt();
    for (const note of [LAYOUT_SIZE_NOTE, LAYOUT_STAGE_NOTE]) {
      expect(always).not.toContain(note);
      expect(layoutOpGroupText('make').split(note)).toHaveLength(2);
    }
    expect(always).toMatch(/^add_entity\(.*heightM\?: .*size\?: \{x\?: /mu);
    expect(always).toMatch(/^set_environment\(.*surface\?: grass\|/mu);
    // An agent, who reads one operation at a time, has the note at the operation.
    expect(describeLayoutOperations(['add_entity', 'set_environment']).map(({ notes }) => notes?.at(-1))).toEqual([LAYOUT_SIZE_NOTE, LAYOUT_STAGE_NOTE]);
  });

  it('are taken while they fit, what the message says before what the layout uses, and by a word, not by a part of one', () => {
    const group = (word: string, feature?: string): LayoutOpGroup => ({ ops: {}, words: [word], ...(feature ? { features: [feature as never] } : {}) });
    const table = { a: group('rain', 'wet'), b: group('smok*'), c: group('lamp', 'lit') };
    const choose = (message: string, { features = [] as string[], lastTurns = [] as string[] } = {}) => chooseLayoutOpGroups({ features, message, lastTurns, bytesOf: () => 1_500, table });
    expect(choose('Put the smoke behind the lamp.')).toEqual(['b', 'c']);
    expect(choose('Put the train on the clamp.')).toEqual([]);
    expect(choose('The rain, the smoke and the lamp.')).toEqual(['a', 'b']);
    expect(choose('Put the lamp there.', { features: ['wet', 'lit'], lastTurns: ['Some smoke.'] })).toEqual(['b', 'c']);
    // In a language nobody listed: what the layout uses, and nothing on the chance.
    expect(choose('Pon humo.')).toEqual([]);
    expect(choose('Pon humo.', { features: ['wet', 'lit'] })).toEqual(['a', 'c']);
  });
});

describe('the words of other languages', () => {
  it.each([
    ['Ubah cahaya menjadi pukul 6 pagi', ['direction']],
    ['ライトを追加して', ['direction']],
    ['Mets la lampe dans le coin', ['direction']],
    ['Un coup de zoom sur June', []],
    ['Socorro entra na sala', []],
    ['मार्च की सुबह', []],
    ['Dia memukul pria itu', ['fight']],
    ['Mereka bertarung', ['routines', 'fight']],
    ['Er schlug ihn nieder', ['fight']],
    ['Er jagt sie', ['routines']],
    ['Она его преследует', ['routines']],
    ['Ele dá um soco nele', ['fight']],
    ['वह उसे मारता है', ['fight']],
    ['They swing at each other', ['fight']],
    ['Kenji runs after June', ['routines']],
    ['She pushes him over', ['fight']],
    ['Push in on June', []],
    ['They sit round a campfire', ['effects']],
    ['A bonfire on the beach', ['effects']],
    ['A wildfire behind the hills', ['effects']],
    ['Steam comes off the coffee', ['effects']],
    ['It starts to drizzle', ['effects']],
    ['They walk through a blizzard', ['effects']],
    ['Bo throws a grenade', ['effects']],
    ['Sie sitzen am Lagerfeuer', ['effects']],
    ['Una hoguera en la playa', ['effects']],
    ['Una fogata en el bosque', ['effects']],
  ])('are read for what they say: %s', (message, groups) => {
    expect(chosenFor(message)).toEqual(groups);
  });

  it.each([
    ['A close-up of June from the left', 'face'],
    ['Stell den Wein auf den Tisch', 'face'],
    ['Schreib den Titel um', 'face'],
    ['وجه الكاميرا إلى اليسار', 'face'],
    ['叫他往左走', 'face'],
  ])('are not read for a word of another meaning: %s', (message, group) => {
    expect(chosenFor(message)).not.toContain(group);
  });
});

describe('the text every message has', () => {
  // What is to come: eight groups of three operations, every one as long as a group may be, less
  // those that have come since there were two.
  const TO_COME = 8 - (Object.keys(LAYOUT_OP_GROUPS).length - 2);
  const lanes = Object.fromEntries(
    Array.from({ length: TO_COME }, (_, lane): [string, LayoutOpGroup] => [
      `lane${lane}`,
      { ops: Object.fromEntries(Array.from({ length: 3 }, (__, nth) => [`lane_${lane}_operation_${nth}`, 'x'.repeat(LAYOUT_OP_GROUP_LIMITS.indexLine - 21)])), words: [`word${'abcdefgh'[lane]}`], features: [`feature${lane}` as never] },
    ]),
  );
  const table = { ...TABLE, ...lanes };
  const fixed = bytes(buildLayoutAssistantSystemPrompt()) + layoutOpIndexLines(lanes).reduce((sum, line) => sum + bytes(line) + 1, 0);
  const most = LAYOUT_OP_GROUP_LIMITS.fixed + LAYOUT_OP_GROUP_LIMITS.chosen;
  const sent = (message: string, features: string[] = []) => {
    const bytesOf = (group: string) => (group in lanes ? LAYOUT_OP_GROUP_LIMITS.group : bytes(layoutOpGroupText(group)));
    const groups = chooseLayoutOpGroups({ features, message, lastTurns: [], bytesOf, table });
    return { groups, size: fixed + groups.reduce((sum, group) => sum + bytesOf(group), 0) };
  };

  it('is inside its limit', () => {
    expect(bytes(buildLayoutAssistantSystemPrompt())).toBeLessThanOrEqual(LAYOUT_OP_GROUP_LIMITS.fixed);
  });

  it('has room for eight more groups of three operations', () => {
    expect(layoutOpIndexLines(lanes).every((line) => bytes(line) === LAYOUT_OP_GROUP_LIMITS.indexLine)).toBe(true);
    expect(fixed).toBeLessThanOrEqual(LAYOUT_OP_GROUP_LIMITS.fixed);
  });

  it('stays inside the most with all of them there: in English, in another language, and where the layout uses many', () => {
    const english = sent('Make them fight, then dance, with worda, wordb and wordc.');
    expect(english.groups).toEqual(['routines', 'fight']);
    expect(english.size).toBeLessThanOrEqual(most);
    const other = sent('Flyt stolen lidt til venstre.');
    expect(other).toEqual({ groups: [], size: fixed });
    const uses = sent('Flyt stolen lidt til venstre.', Object.values(table).flatMap((group) => [...(group.features ?? [])]));
    expect(uses.groups).toContain('fight');
    expect(uses.size).toBeLessThanOrEqual(most);
  });
});

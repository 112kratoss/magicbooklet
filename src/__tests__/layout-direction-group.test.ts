// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { layoutAssistantOpGroups } from '@/lib/layout-assistant-prompt';
import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_DIRECTION_GROUP } from '@/lib/layout-direction-group';
import { applyLayoutOps } from '@/lib/layout-ops';

const groupsFor = (message: string, doc = createLayoutDoc()) => layoutAssistantOpGroups(doc, { message, history: [] });

describe("light, sound and looks, as a group of the assistant's operations", () => {
  it('are called for by words that mean them, and never by "look" alone', () => {
    expect(new Set(LAYOUT_DIRECTION_GROUP.words).size).toBe(LAYOUT_DIRECTION_GROUP.words.length);
    for (const message of ['Light her from behind', 'Then Ben says "wait"', 'She wears a red coat', 'Put the sound of rain at 3 s', 'Il faut qu’elle dise bonjour', 'Ils disent bonjour']) expect(groupsFor(message), message).toContain('direction');
    for (const message of ['Make her look at Ben', 'The camera circles them slowly', 'Move the taxi two metres to the left', 'They fight for five seconds', 'Diseña una calle', 'Disegna una strada']) expect(groupsFor(message), message).not.toContain('direction');
  });

  it.each([
    ['a lamp', { op: 'set_light', sceneId: 'sc1', lamps: [{ lampId: 'door', x: 1, y: 2, z: 0 }] }],
    ['a sound', { op: 'set_cues', shotId: 'sh1', cues: [{ cueId: 'rain', kind: 'sound', atS: 0, text: 'steady rain' }] }],
    ['a look', { op: 'set_look', sceneId: 'sc1', words: 'wet street, neon signs' }],
  ])('are there whatever is asked of a layout that has %s of its own', (_, op) => {
    const set = applyLayoutOps(createLayoutDoc(), [op]);
    if (!set.ok) throw new Error(JSON.stringify(set.errors));
    expect(groupsFor('Move the taxi two metres to the left', set.doc)).toEqual(['direction']);
  });
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { cloneLayoutData, createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_JOINT_KEYS, LAYOUT_LIMITS, type LayoutDoc } from '@/lib/layout-doc-limits';
import { isLayoutDoc, validateLayoutDoc } from '@/lib/layout-doc-validator';
import { applyLayoutOps } from '@/lib/layout-ops';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { validateProject } from '@/vendor/blockout/engine/schema';

// A layout reaches the server from a browser, from the assistant and from an agent, and one day
// from another creator's post. `validateLayoutDoc` is the one check all of them pass, and it takes
// `unknown`. The engine's own `validateProject` looks at a dozen things; the Phase 0 audit listed
// what gets past it and into the evaluator: an unknown rig throws, `toString` as a sensor makes a
// camera of NaNs, `1e999` in JSON is an Infinity, and no list has a cap. Each of those is a case
// here, written into an otherwise good document the way a hostile or broken client would send it.

/** A person who walks, a kit, a rider, two shots and a moving camera: every part of a document. */
function staged(): LayoutDoc {
  const result = applyLayoutOps(createLayoutDoc(), [
    { op: 'set_environment', sceneId: 'sc1', kit: 'env.park', lighting: 'goldenHour' },
    {
      op: 'add_entity',
      sceneId: 'sc1',
      entityId: 'ana',
      assetId: 'person.woman',
      x: -3,
      z: 0,
      label: 'Ana',
      color: '#e5484d',
    },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.sedan', x: 6, z: -4 },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'driver', assetId: 'person.man', x: 6.3, z: -4 },
    { op: 'attach_entity', entityId: 'driver', parentId: 'car' },
    {
      op: 'add_mark',
      shotId: 'sh1',
      entityId: 'ana',
      mark: { time: 4, x: 2, z: 0, gait: 'walk', via: [{ x: 0, z: 1 }], faceHeadingDeg: 90 },
    },
    { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['driver'], presetId: 'wave' },
    { op: 'apply_camera_move', shotId: 'sh1', presetId: 'slow-push-in', subjectId: 'ana' },
    { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', copyCameraFrom: 'sh1' },
    { op: 'update_shot', shotId: 'sh2', notes: 'the reverse' },
  ]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}

type Edit = (doc: any) => void; // eslint-disable-line @typescript-eslint/no-explicit-any -- tests write what the types forbid

/** The problems of a good document after one edit to it. */
function after(edit: Edit): string[] {
  const doc = cloneLayoutData(staged());
  edit(doc);
  return validateLayoutDoc(doc).map((issue) => `${issue.path}: ${issue.message}`);
}
const expectRefused = (edit: Edit, pattern: RegExp): void => {
  const problems = after(edit);
  expect(
    problems.some((line) => pattern.test(line)),
    JSON.stringify(problems),
  ).toBe(true);
};

const scene = (doc: any) => doc.scenes[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
const ana = (doc: any) => scene(doc).entities.find((entity: any) => entity.id === 'ana'); // eslint-disable-line @typescript-eslint/no-explicit-any
const anaTrack = (doc: any) => scene(doc).blocking[0].tracks.find((track: any) => track.entityId === 'ana'); // eslint-disable-line @typescript-eslint/no-explicit-any
const anaMarks = (doc: any) => anaTrack(doc).marks; // eslint-disable-line @typescript-eslint/no-explicit-any
const camera = (doc: any) => scene(doc).shots[0].camera; // eslint-disable-line @typescript-eslint/no-explicit-any

describe('a document the operations wrote', () => {
  it('passes, and still passes after a trip through JSON', () => {
    expect(validateLayoutDoc(staged())).toEqual([]);
    expect(isLayoutDoc(JSON.parse(JSON.stringify(staged())))).toBe(true);
  });

  it("may carry the empty list of scans the engine's own loader adds", () => {
    expect(after((doc) => (scene(doc).scans = []))).toEqual([]);
    expectRefused(
      (doc) => (scene(doc).scans = [{ id: 's', file: 'scans/a.ply' }]),
      /scans: a layout holds no location scans/,
    );
  });
});

describe('what is not a document at all', () => {
  it.each([
    ['null', null],
    ['a string', 'layout'],
    ['a list', []],
    ['a number', 7],
    ['an object of another class', new Map()],
  ])('%s', (_name, value) => {
    expect(validateLayoutDoc(value)).toEqual([
      { path: '$', message: expect.stringMatching(/must be (an|a plain) object/) },
    ]);
  });

  it('a wrong version, a missing scene list, an empty one, a ninth scene', () => {
    expectRefused((doc) => (doc.version = 2), /^version: must be 1/);
    expectRefused((doc) => delete doc.scenes, /\$\.scenes: is missing/);
    expectRefused((doc) => (doc.scenes = []), /^scenes: needs at least 1/);
    expectRefused(
      (doc) => (doc.scenes = Array.from({ length: 9 }, () => scene(doc))),
      /^scenes: holds 9, more than the 8 allowed/,
    );
  });
});

describe('fields a layout does not have', () => {
  it.each([
    ['a top-level extra', (doc) => (doc.script = 'alert(1)'), /\$\.script: is not a field of a layout/],
    [
      'a desktop file path on an entity',
      (doc) => (ana(doc).sourceFile = '../../etc/passwd'),
      /sourceFile: is not a field/,
    ],
    ['entity params', (doc) => (ana(doc).params = { height: 9 }), /params: is a size, which only a shape has/],
    [
      'a reference video on a shot',
      (doc) => (scene(doc).shots[0].referenceVideo = { path: 'a.mp4' }),
      /referenceVideo: is not a field/,
    ],
    ['a camera bank', (doc) => (scene(doc).shots[0].cameraBank = []), /cameraBank: is not a field/],
    ['draft shots', (doc) => (scene(doc).drafts = []), /drafts: is not a field/],
    ['a boarding mark', (doc) => (anaMarks(doc)[1].attachTo = 'car'), /attachTo: is not a field/],
    ['a focus distance', (doc) => (camera(doc).marks[0].focusDistance = 2), /focusDistance: is not a field/],
  ] as [string, Edit, RegExp][])('%s', (_name, edit, pattern) => {
    expectRefused(edit, pattern);
  });

  it("a key that would re-point an object's prototype, as JSON can carry one", () => {
    const doc = JSON.parse(
      JSON.stringify(staged()).replace('"transform":', '"__proto__":{"polluted":true},"transform":'),
    );
    const problems = validateLayoutDoc(doc).map((issue) => `${issue.path}: ${issue.message}`);
    expect(problems.some((line) => /__proto__: is not a field of a layout/.test(line))).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('values the engine would choke on', () => {
  it('an unknown rig, sensor, gait, aspect or lighting, and a name that is really an object member', () => {
    expectRefused((doc) => (camera(doc).rig = 'jetpack'), /camera\.rig: must be one of: sticks, dolly/);
    expectRefused((doc) => (camera(doc).rig = 'toString'), /camera\.rig: must be one of/);
    expectRefused((doc) => (camera(doc).sensorId = 'toString'), /camera\.sensorId: must be one of/);
    expectRefused((doc) => (anaMarks(doc)[1].gait = 'moonwalk'), /gait: must be one of: stand, walk/);
    expectRefused((doc) => (scene(doc).shots[0].aspect = '21:9'), /aspect: must be one of/);
    expectRefused((doc) => (scene(doc).environment.lighting = 'constructor'), /lighting: must be one of/);
    expectRefused((doc) => (scene(doc).shots[0].fps = 60), /fps: must be one of: 24, 25, 30/);
  });

  it('the engine itself throws on that rig, which is why it never gets there', () => {
    const doc = cloneLayoutData(staged());
    (doc.scenes[0]!.shots[0]!.camera as { rig: string }).rig = 'jetpack';
    expect(validateProject(doc)).toEqual([]);
    expect(() => new ShotEvaluator(doc.scenes[0]!, doc.scenes[0]!.shots[0]!)).toThrow();
  });

  it('a number that is not finite: the Infinity JSON makes of 1e999, a NaN, a string', () => {
    const doc = JSON.parse(JSON.stringify(staged()).replace('"duration":8', '"duration":1e999'));
    expect(doc.scenes[0].shots[0].duration).toBe(Infinity);
    expect(validateProject(doc)).toEqual([]);
    expect(validateLayoutDoc(doc).map((issue) => issue.path)).toContain('scenes[0].shots[0].duration');
    expectRefused((doc) => (ana(doc).transform.position.x = Number.NaN), /position\.x: must be a finite number/);
    expectRefused((doc) => (anaMarks(doc)[1].time = '4'), /time: must be a finite number/);
    expectRefused((doc) => (camera(doc).seed = 1.5), /seed: must be a whole number/);
  });

  it('a number out of range', () => {
    expectRefused((doc) => (ana(doc).transform.position.y = -1), /position\.y: must be between 0 and/);
    expectRefused((doc) => (ana(doc).transform.scale = 400), /scale: must be between 0\.02 and 100/);
    expectRefused((doc) => (scene(doc).shots[0].duration = 600), /duration: must be between 0\.5 and 60/);
    expectRefused((doc) => (camera(doc).marks[0].focalLength = 0), /focalLength: must be between 8 and 300/);
    expectRefused((doc) => (camera(doc).marks[0].position.y = -2), /position\.y: must be between 0\.002 and/);
    expectRefused((doc) => (camera(doc).marks[0].tilt = 3), /tilt: must be between/);
    expectRefused((doc) => (anaMarks(doc)[1].easeIn = -0.5), /easeIn: must be between 0 and 1/);
    expectRefused((doc) => (anaMarks(doc)[1].position.x = 1e9), /position\.x: must be between -5000 and 5000/);
    expectRefused((doc) => (scene(doc).environment.fog = 2), /fog: must be between 0 and 1/);
  });

  it('a pose on a joint a mannequin does not have, or bent past a full turn', () => {
    expect([...LAYOUT_JOINT_KEYS].sort()).toEqual(
      ['bodyLift', 'bodyPitch', 'elbowL', 'elbowR', 'headX', 'headY', 'headZ', 'hipLX', 'hipLZ', 'hipRX', 'hipRZ', 'kneeL', 'kneeR'].concat([
        'shoulderLX',
        'shoulderLZ',
        'shoulderRX',
        'shoulderRZ',
        'torsoX',
        'torsoY',
        'torsoZ',
      ]),
    );
    expectRefused((doc) => (anaMarks(doc)[1].joints = { tail: 1 }), /joints\.tail: is not a joint a mannequin has/);
    expectRefused((doc) => (anaMarks(doc)[1].joints = { constructor: 1 }), /joints\.constructor: is not a joint/);
    expectRefused((doc) => (anaMarks(doc)[1].joints = { elbowL: 50 }), /joints\.elbowL: must be between/);
  });
});

describe('text and ids', () => {
  it('a label that is too long or carries markup or control characters', () => {
    expectRefused(
      (doc) => (ana(doc).label.text = 'x'.repeat(41)),
      /label\.text: must be 1 to 40 characters of plain text/,
    );
    expectRefused((doc) => (ana(doc).label.text = '<img src=x onerror=alert(1)>'), /label\.text/);
    expectRefused((doc) => (ana(doc).label.text = 'Ana\u0000'), /label\.text/);
    expectRefused((doc) => (ana(doc).label.color = 'red; background:url(x)'), /label\.color: must be a colour/);
    expectRefused((doc) => (scene(doc).shots[1].notes = 'n'.repeat(301)), /notes: must be 1 to 300/);
    expectRefused((doc) => (doc.name = ''), /^name: must be 1 to 60/);
  });

  it('half of a surrogate pair, which JSON can carry and a database cannot store', () => {
    // "\ud800" is valid JSON and parses to a lone surrogate; Postgres refuses it in jsonb.
    expectRefused((doc) => (ana(doc).label.text = JSON.parse('"Ana\\ud800"')), /label\.text: must be 1 to 40/);
    expectRefused((doc) => (doc.name = '\udc00 first'), /^name: must be 1 to 60/);
    expectRefused((doc) => (scene(doc).shots[0].name = 'a\ud83d'), /shots\[0\]\.name/);
    expectRefused((doc) => (scene(doc).shots[0].name = '\ude00\ud83d'), /shots\[0\]\.name/);
    // A whole pair is one character of plain text.
    expect(after((doc) => (ana(doc).label.text = 'Ana \ud83d\ude00'))).toEqual([]);
    expect(after((doc) => (doc.name = '\ud83d\ude00\ud83d\ude00'))).toEqual([]);
  });

  it('an id of the wrong shape, a reserved one, one used twice', () => {
    expectRefused((doc) => (ana(doc).id = 'Ana Lucia'), /entities\[1\]\.id: must be an id/);
    expectRefused((doc) => (ana(doc).id = 'constructor'), /entities\[1\]\.id: must be an id/);
    expectRefused((doc) => (scene(doc).shots[1].id = 'sh1'), /the id "sh1" is used more than once/);
    expectRefused((doc) => (scene(doc).entities[2].id = 'ana'), /the id "ana" is used more than once/);
    expectRefused((doc) => (doc.id = '../x'), /^id: must be 1 to 64/);
  });

  it("a mark whose id is not its owner's, or is used twice in its track", () => {
    expectRefused((doc) => (anaMarks(doc)[1].id = 'car.m2'), /marks\[1\]\.id: must be "ana\.m<number>"/);
    expectRefused((doc) => (anaMarks(doc)[1].id = anaMarks(doc)[0].id), /marks\[1\]\.id: is used by another mark/);
    expectRefused((doc) => (camera(doc).marks[1].id = 'sh2.c1'), /marks\[1\]\.id: must be "sh1\.c<number>"/);
  });
});

describe('references and structure', () => {
  it('a track, a rider, an aim or a mount on an entity that is not there', () => {
    expectRefused(
      (doc) => (scene(doc).blocking[0].tracks[0].entityId = 'ghost'),
      /entityId: names an entity that is not in the scene/,
    );
    expectRefused(
      (doc) => (scene(doc).entities[3].attachedTo = 'ghost'),
      /attachedTo: names an entity that is not in the scene/,
    );
    expectRefused(
      (doc) => (camera(doc).trackEntityId = 'ghost'),
      /trackEntityId: names an entity that is not in the scene/,
    );
    // The mark of a lock that composes its picture, without a lock, and as something else than true.
    expectRefused((doc) => {
      delete camera(doc).trackEntityId;
      camera(doc).trackComposes = true;
    }, /trackComposes: is true beside a trackEntityId, or left out/);
    expectRefused((doc) => Object.assign(camera(doc), { trackEntityId: 'ana', trackComposes: false }), /trackComposes: is true beside a trackEntityId, or left out/);
    expectRefused(
      (doc) => (camera(doc).mountEntityId = 'ghost'),
      /mountEntityId: names an entity that is not in the scene/,
    );
    expectRefused((doc) => (camera(doc).rig = 'carMount'), /the carMount rig needs mountEntityId/);
  });

  it('riders in a loop, a rider with no offset, an offset with no ride', () => {
    expectRefused((doc) => {
      const car = scene(doc).entities[2];
      car.attachedTo = 'driver';
      car.attachedLocal = { x: 0, y: 0, z: 0, rotY: 0 };
    }, /attachedTo: makes a loop of riders/);
    expectRefused((doc) => delete scene(doc).entities[3].attachedLocal, /attachedLocal: must be an object/);
    expectRefused((doc) => (ana(doc).attachedLocal = { x: 0, y: 0, z: 0, rotY: 0 }), /rides nothing/);
  });

  it('the kit with marks, a second kit, a second take, a shot on another take, no shot at all', () => {
    expectRefused(
      (doc) => (scene(doc).blocking[0].tracks[0].entityId = 'sc1-kit'),
      /the environment kit takes no marks/,
    );
    expectRefused(
      (doc) => scene(doc).entities.push({ ...scene(doc).entities[0], id: 'kit2' }),
      /at most one environment kit/,
    );
    expectRefused(
      (doc) => scene(doc).blocking.push({ id: 'b2', name: 'B', tracks: [] }),
      /blocking: holds 2, more than the 1 allowed/,
    );
    expectRefused((doc) => (scene(doc).shots[0].blockingTakeId = 'other'), /blockingTakeId: must be its scene's take/);
    expectRefused((doc) => (scene(doc).shots = []), /shots: needs at least 1/);
  });

  it('marks out of time order, two at one time, a track that does not start at 0 s', () => {
    expectRefused((doc) => anaMarks(doc).reverse(), /marks are in time order and no two share a time/);
    expectRefused((doc) => (anaMarks(doc)[1].time = 0), /no two share a time/);
    expectRefused((doc) => anaMarks(doc).shift(), /the first mark of a track is at 0 s/);
    expectRefused((doc) => (camera(doc).marks[1].time = 99), /marks\[1\]\.time: must be between 0 and 8/);
  });

  it('a list of marks without its count, with a count below a mark it holds, or with one that is no count', () => {
    expectRefused((doc) => delete anaTrack(doc).markSeq, /tracks\[\d+\]\.markSeq: is missing/);
    expectRefused((doc) => delete camera(doc).markSeq, /camera\.markSeq: is missing/);
    expectRefused(
      (doc) => (anaTrack(doc).markSeq = anaMarks(doc).length - 1),
      /marks\[\d+\]\.id: carries a number above the track's markSeq/,
    );
    expectRefused(
      (doc) => (camera(doc).markSeq = camera(doc).marks.length - 1),
      /marks\[\d+\]\.id: carries a number above the camera's markSeq/,
    );
    for (const bad of [-1, 1.5, 1_000_000, '3', null]) {
      expectRefused((doc) => (anaTrack(doc).markSeq = bad), /tracks\[\d+\]\.markSeq: /);
      expectRefused((doc) => (camera(doc).markSeq = bad), /camera\.markSeq: /);
    }
  });

  it('an empty track is a layout: its marks were removed and it keeps its count', () => {
    expect(after((doc) => (anaTrack(doc).marks = []))).toEqual([]);
  });
});

describe('a shot and the blocking it films', () => {
  // The shots of a scene share one blocking, so none of them may end before its last mark: the
  // operations refuse to write that, and a stored document is held to the same rule.
  it('refuses a shot shorter than its scene\'s marks run, naming the shot', () => {
    // The driver has waved by then: the walk is the last of it, and both shots are 8 s long.
    expectRefused((doc) => {
      scene(doc).shots[1].duration = 3;
      scene(doc).shots[1].camera.marks = scene(doc).shots[1].camera.marks.filter((mark: any) => mark.time <= 3); // eslint-disable-line @typescript-eslint/no-explicit-any
    }, /^scenes\[0\]\.shots\[1\]\.duration: the scene's marks run to 4 s; a shot is at least as long as the blocking it films$/);
    const problems = after((doc) => (anaMarks(doc).at(-1).time = 8.5));
    expect(problems.filter((line) => /marks run to 8\.5 s/.test(line)).map((line) => line.split(':')[0])).toEqual([
      'scenes[0].shots[0].duration',
      'scenes[0].shots[1].duration',
    ]);
  });

  it('takes a shot exactly as long as the blocking, and one a rounding step short of it', () => {
    expect(after((doc) => (anaMarks(doc).at(-1).time = 8))).toEqual([]);
    expect(after((doc) => (anaMarks(doc).at(-1).time = 8 + 1e-9))).toEqual([]);
  });
});

describe('caps', () => {
  const many = <T>(count: number, make: (index: number) => T): T[] =>
    Array.from({ length: count }, (_, index) => make(index));

  it('entities in a scene, marks in a track, keys on a camera, points on a path, shots in a scene', () => {
    expectRefused(
      (doc) => (scene(doc).entities = many(LAYOUT_LIMITS.entitiesPerScene + 2, (i) => ({ ...ana(doc), id: `p${i}` }))),
      /entities: holds 42, more than the 41 allowed/,
    );
    expectRefused(
      (doc) =>
        (scene(doc).entities = many(LAYOUT_LIMITS.entitiesPerScene + 1, (i) => ({
          ...scene(doc).entities[2],
          id: `p${i}`,
        }))),
      /a scene holds at most 40 entities, not counting the kit/,
    );
    expectRefused(
      (doc) =>
        (scene(doc).blocking[0].tracks[0].marks = many(201, (i) => ({
          ...anaMarks(doc)[0],
          id: `ana.m${i + 1}`,
          time: i * 0.01,
        }))),
      /marks: holds 201, more than the 200 allowed/,
    );
    expectRefused(
      (doc) =>
        (camera(doc).marks = many(101, (i) => ({ ...camera(doc).marks[0], id: `sh1.c${i + 1}`, time: i * 0.01 }))),
      /marks: holds 101, more than the 100 allowed/,
    );
    expectRefused(
      (doc) => (anaMarks(doc)[1].via = many(9, () => ({ x: 0, y: 0, z: 0 }))),
      /via: holds 9, more than the 8 allowed/,
    );
    expectRefused(
      (doc) => (scene(doc).shots = many(13, (i) => ({ ...scene(doc).shots[0], id: `s${i}` }))),
      /shots: holds 13, more than the 12 allowed/,
    );
  });

  it('stops listing problems at forty, however broken the document', () => {
    const doc = cloneLayoutData(staged()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    doc.scenes[0].entities = many(41, (i) => ({ id: `Bad ${i}`, assetId: 'nope', name: '', transform: null }));
    expect(validateLayoutDoc(doc)).toHaveLength(LAYOUT_LIMITS.issues);
  });
});

describe('speed', () => {
  it('refuses a person above 1.5 times a sprint and takes one just under it', () => {
    // Ana's leg is 0 s to 4 s. 13.5 m/s for 4 s is 54 m.
    expectRefused((doc) => {
      delete anaMarks(doc)[1].via;
      anaMarks(doc)[1].position = { x: -3 + 55, y: 0, z: 0 };
    }, /ana \(person\.woman\) would cover 55\.0 m in 4\.00 s, 13\.8 m\/s, over the 13\.5 m\/s this asset can do/);
    expect(
      after((doc) => {
        delete anaMarks(doc)[1].via;
        anaMarks(doc)[1].position = { x: -3 + 53, y: 0, z: 0 };
      }),
    ).toEqual([]);
  });

  it('counts the bends of a path, not the straight line between its ends', () => {
    expectRefused((doc) => (anaMarks(doc)[1].via = [{ x: 0, y: 0, z: 40 }]), /would cover 8\d\.\d m in 4\.00 s/);
  });
});

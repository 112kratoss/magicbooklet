// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { drawPicture, type PictureFrame, type PictureRequest } from '@/lib/layout-picture-raster';

const WIDTH = 96;
const HEIGHT = 54;

function eye(z = 5): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(50, WIDTH / HEIGHT, 0.05, 500);
  camera.position.set(0, 0, z);
  return camera;
}
const surface = (color: number, more: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial({ color, ...more });
const named = (id: string, ...children: THREE.Object3D[]) => ({ id, root: new THREE.Group().add(...children) });
const box = (size: number, material: THREE.Material, z = 0, x = 0): THREE.Mesh => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), material);
  mesh.position.set(x, 0, z);
  return mesh;
};
/** Draws these subjects under the clip's light, on black. */
function draw(subjects: ReturnType<typeof named>[], more: Partial<PictureRequest> = {}): PictureFrame {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const key = new THREE.DirectionalLight(0xffffff, 0.9);
  key.position.set(0.4, 1, 0.6);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xffffff, 2.2), key, ...subjects.map((subject) => subject.root));
  return drawPicture({ scene, subjects, camera: eye(), width: WIDTH, height: HEIGHT, ...more });
}
const pixel = ({ rgb, width, height }: PictureFrame, x: number, y: number): number[] => {
  const at = (Math.min(height - 1, Math.floor(y * height)) * width + Math.min(width - 1, Math.floor(x * width))) * 3;
  return [...rgb.subarray(at, at + 3)];
};
const middle = (frame: PictureFrame) => pixel(frame, 0.5, 0.5);

describe('drawing a scene with no GPU', () => {
  it('draws a thing where the camera sees it, as large as it sees it', () => {
    const frame = draw([named('crate', box(1, surface(0xff0000)))]);
    const { box: seen, covers, hidden } = frame.subjects.get('crate')!;
    // Its near face is 4.5 m off and 1 m tall: that share of what a 50 degree lens takes in there.
    const tall = 1 / (2 * 4.5 * Math.tan((25 * Math.PI) / 180));
    expect(seen.bottom - seen.top).toBeCloseTo(tall, 1);
    expect((seen.left + seen.right) / 2).toBeCloseTo(0.5, 2);
    expect(covers).toBeCloseTo((tall * tall * HEIGHT) / WIDTH, 1);
    expect(hidden).toBe(0);
    expect(middle(frame)[0]).toBeGreaterThan(150);
    expect(pixel(frame, 0.02, 0.02)).toEqual([0, 0, 0]);
  });

  it('puts the nearer thing in front whichever is drawn first, and says what hides what and how much', () => {
    const near = named('near', box(1, surface(0x00ff00), 2));
    const far = named('far', box(1, surface(0xff0000), -2));
    for (const subjects of [[near, far], [far, near]]) {
      const frame = draw(subjects);
      const [red, green] = middle(frame);
      expect(green).toBeGreaterThan(red!);
      expect(frame.subjects.get('far')).toMatchObject({ hidden: 1, hiddenBy: [{ id: 'near', share: 1 }] });
      expect(frame.subjects.get('near')).toMatchObject({ hidden: 0, hiddenBy: [] });
    }
    const beside = draw([near, named('far', box(3, surface(0xff0000), -2, 1))]).subjects.get('far')!;
    expect(beside.hidden).toBeGreaterThan(0.1);
    expect(beside.hidden).toBeLessThan(0.9);
    expect(beside.hiddenBy[0]!.share).toBeCloseTo(beside.hidden, 9);
  });

  it('leaves out what is outside the frame, behind the camera or not visible', () => {
    const gone = named('gone', box(1, surface(0xffffff)));
    gone.root.visible = false;
    const frame = draw([named('behind', box(1, surface(0xffffff), 9)), named('aside', box(1, surface(0xffffff), 0, 40)), gone]);
    expect([...frame.subjects.keys()]).toEqual([]);
    expect(new Set(frame.rgb)).toEqual(new Set([0]));
  });

  it('draws what is cut by the lens itself, and nothing from inside a closed thing', () => {
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), surface(0xffffff));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1;
    const frame = draw([named('floor', floor)]);
    expect(pixel(frame, 0.5, 0.95)[0]).toBeGreaterThan(100);
    expect(pixel(frame, 0.5, 0.2)[0]).toBe(0);
    expect(frame.subjects.get('floor')!.box).toMatchObject({ left: 0, right: 1, bottom: 1 });
    expect(draw([named('around', box(12, surface(0xffffff)))]).subjects.has('around')).toBe(false);
    expect(draw([named('around', box(12, surface(0xffffff, { side: THREE.DoubleSide })))]).subjects.get('around')!.covers).toBe(1);
  });

  it('lights a face by where it faces, and a plain one not at all', () => {
    const turned = (rotation: number) => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), surface(0x808080, { side: THREE.DoubleSide }));
      mesh.rotation.x = rotation;
      return middle(draw([named('face', mesh)]))[0]!;
    };
    expect(turned(-0.9)).toBeGreaterThan(turned(0.9));
    const plain = (rotation: number) => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial({ color: 0x808080, side: THREE.DoubleSide }));
      mesh.rotation.x = rotation;
      return middle(draw([named('face', mesh)]))[0]!;
    };
    expect(plain(-0.9)).toBe(plain(0.9));
    const glowing = middle(draw([named('lamp', box(1, surface(0x000000, { emissive: 0x00ff00 })))]));
    expect(glowing[1]).toBeGreaterThan(200);
  });

  it('shades a shape whose corners are greys evenly from corner to corner, as a page does, and leaves alone a colour that says so', () => {
    // Two triangles, white at the top and half as light at the foot: their colour is straight from the material, or through the page's tones.
    const drawn = (corners: readonly number[], material: THREE.Material) => {
      const geometry = new THREE.PlaneGeometry(3, 3);
      // Its corners: top left, top right, foot left, foot right.
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(corners, 3));
      return draw([named('ball', new THREE.Mesh(geometry, material))]);
    };
    const greys = [1, 1, 0.5, 0.5].flatMap((grey) => [grey, grey, grey]);
    const plain = (toneMapped: boolean) => new THREE.MeshBasicMaterial({ color: 0xff7a1c, vertexColors: true, toneMapped });
    const bytes = (share: number) => new THREE.Color(0xff7a1c).multiplyScalar(share).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
    const frame = drawn(greys, plain(false));
    for (const y of [0.3, 0.5, 0.7]) {
      // The plane is 3 m high, 5 m off, in a frame that sees `high` metres there.
      const high = 2 * 5 * Math.tan((eye().fov * Math.PI) / 360);
      const { r, g, b } = bytes(0.75 + (((0.5 - y) * high) / 3) * 0.5);
      for (const x of [0.4, 0.6]) pixel(frame, x, y).forEach((value, channel) => expect(Math.abs(value - [r, g, b][channel]! * 255), `${x}, ${y}`).toBeLessThan(2.5));
    }
    // Through the page's tones the same orange is another.
    expect(middle(drawn(greys, plain(true)))).not.toEqual(middle(frame));
    // Under a light the grey is a share of it.
    const lit = (share: number) => middle(drawn(Array.from({ length: 12 }, () => share), surface(0x808080, { vertexColors: true })));
    expect(lit(0.5)[0]!).toBeLessThan(lit(1)[0]! - 20);
    expect(lit(1)).toEqual(middle(draw([named('ball', new THREE.Mesh(new THREE.PlaneGeometry(3, 3), surface(0x808080)))])));
    // Corners of other colours are one colour a triangle, as before.
    const coloured = pixel(drawn([1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1], new THREE.MeshBasicMaterial({ vertexColors: true })), 0.45, 0.45);
    expect(coloured[1]).toBeLessThan(40);
  });

  it('lets a see-through thing show what is behind it, hides nothing by it, and adds a glow', () => {
    const wall = named('wall', box(3, surface(0xff0000), -2));
    const glass = named('glass', box(1, surface(0x0000ff, { transparent: true, opacity: 0.5 }), 2));
    const [red, , blue] = middle(draw([glass, wall]));
    expect(red).toBeGreaterThan(60);
    expect(blue).toBeGreaterThan(60);
    const { subjects } = draw([glass, wall]);
    expect(subjects.get('wall')!.hidden).toBe(0);
    expect(subjects.get('glass')!.hidden).toBe(0);
    const bare = middle(draw([wall]));
    const lit = middle(draw([wall, named('glow', box(1, new THREE.MeshBasicMaterial({ color: 0x00a000, transparent: true, blending: THREE.AdditiveBlending }), 2))]));
    expect(lit[0]).toBe(bare[0]);
    expect(lit[1]).toBeGreaterThan(bare[1]! + 100);
  });

  it('draws every copy of an instanced thing in its own colour, and lines, points and unknown materials', () => {
    const crowd = new THREE.InstancedMesh(new THREE.BoxGeometry(0.6, 0.6, 0.6), surface(0xffffff), 2);
    crowd.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-1.5, 0, 0));
    crowd.setMatrixAt(1, new THREE.Matrix4().makeTranslation(1.5, 0, 0));
    crowd.setColorAt(0, new THREE.Color(0xff0000));
    crowd.setColorAt(1, new THREE.Color(0x00ff00));
    const frame = draw([named('crowd', crowd)]);
    const { left, right } = frame.subjects.get('crowd')!.box;
    const [first, second] = [pixel(frame, left + 0.03, 0.5), pixel(frame, right - 0.03, 0.5)];
    expect(first[0]).toBeGreaterThan(first[1]!);
    expect(second[1]).toBeGreaterThan(second[0]!);

    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-1, 0, 0), new THREE.Vector3(1, 0, 0)]), new THREE.LineBasicMaterial({ color: 0xffffff }));
    expect(draw([named('line', line)]).subjects.get('line')!.box.right).toBeGreaterThan(0.6);
    const dust = new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0)]), new THREE.PointsMaterial({ color: 0xffffff }));
    expect(draw([named('dust', dust)]).subjects.get('dust')!.covers).toBeGreaterThan(0);
    const odd = named('odd', box(1, new THREE.ShaderMaterial({ uniforms: { tint: { value: new THREE.Color(0xff0000) } } })), box(1, new THREE.ShaderMaterial(), 0, 2));
    expect(middle(draw([odd]))[0]).toBeGreaterThan(200);
    expect(draw([odd]).subjects.get('odd')!.box.right).toBeGreaterThan(0.7);
  });

  it('darkens what is under a see-through line once, however the line runs and wherever it goes on', () => {
    const plain = middle(draw([named('wall', box(3, surface(0xffffff)))]))[0]!;
    for (const [x, y] of [[1, 0], [0, 1], [1, 0.3], [0.3, 1]] as const) {
      // Forty pieces end to end, as the lines over a face are: no place on it is darker than one line makes it.
      const points = Array.from({ length: 41 }, (_, index) => new THREE.Vector3((index / 20 - 1) * x, (index / 20 - 1) * y, 1.5));
      const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points.slice(1).flatMap((point, index) => [points[index]!, point])), new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3 }));
      const { rgb } = draw([named('wall', box(3, surface(0xffffff)), line)]);
      const inside = Array.from({ length: 20 }, (_, across) => Array.from({ length: 20 }, (__, down) => rgb[((HEIGHT / 2 - 10 + down) * WIDTH + WIDTH / 2 - 10 + across) * 3]!)).flat();
      expect(Math.min(...inside), `${x}, ${y}`).toBeGreaterThanOrEqual(Math.floor(plain * 0.7) - 1);
      expect(Math.min(...inside), `${x}, ${y}`).toBeLessThan(plain * 0.9);
    }
  });

  it('draws what is painted on a surface over it, and over its lines, by the offset it is given', () => {
    const skin = box(1, surface(0x00ff00));
    const paint = (offset: number) => box(1, surface(0xff0000, { polygonOffset: offset !== 0, polygonOffsetFactor: offset, polygonOffsetUnits: offset }));
    expect(middle(draw([named('face', skin, paint(0))]))[1]).toBeGreaterThan(100);
    expect(middle(draw([named('face', skin, paint(-1))]))[0]).toBeGreaterThan(100);
    expect(middle(draw([named('face', paint(1), skin)]))[1]).toBeGreaterThan(100);
    const across = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-1, 0, 0.5), new THREE.Vector3(1, 0, 0.5)]), new THREE.LineBasicMaterial({ color: 0x0000ff }));
    expect(middle(draw([named('face', skin, across)]))[2]).toBeGreaterThan(100);
    expect(middle(draw([named('face', skin, across, paint(-1))]))[2]).toBeLessThan(60);
    // It is as near as before to anything else: what stands in front of it still hides it.
    expect(middle(draw([named('face', skin, paint(-1)), named('hand', box(0.4, surface(0x0000ff), 0.8))]))[2]).toBeGreaterThan(100);
  });

  it('takes the parts of a set above a height away, and no one else’s', () => {
    const lid = (id: string) => {
      const mesh = box(1, surface(0xffffff));
      mesh.position.y = 3;
      return named(id, mesh, box(0.5, surface(0xffffff)));
    };
    const above = new THREE.PerspectiveCamera(60, WIDTH / HEIGHT, 0.05, 100);
    above.position.set(0, 0, 9);
    const bottomOf = (id: string) => draw([lid('set'), lid('actor')], { camera: above, cutAbove: { height: 2, ids: new Set(['set']) } }).subjects.get(id)!.box.top;
    expect(bottomOf('set')).toBeGreaterThan(0.4);
    expect(bottomOf('actor')).toBeLessThan(0.3);
  });

  it('draws the ground, its horizon and its lines where nothing else is, when asked', () => {
    const camera = eye();
    camera.position.y = 1.6;
    const frame = draw([], { camera, floor: true });
    const [sky, floor] = [pixel(frame, 0.5, 0.2), pixel(frame, 0.5, 0.52)];
    expect(sky[0]).toBeGreaterThan(floor[0]!);
    // Level, so the horizon is the middle of the frame.
    expect(pixel(frame, 0.5, 0.48)).toEqual(sky);
    const row = Array.from({ length: WIDTH }, (_, x) => pixel(frame, x / WIDTH, 0.9)[0]!);
    expect(Math.min(...row)).toBeLessThan(floor[0]!);
  });

  it('sees flat through a camera with no perspective, as a plan is drawn', () => {
    const camera = new THREE.OrthographicCamera(-4, 4, 2.25, -2.25, 0.1, 50);
    camera.position.set(0, 0, 10);
    const frame = draw([named('near', box(1, surface(0xffffff), 3, -2)), named('far', box(1, surface(0xffffff), -9, 2))], { camera });
    const [near, far] = ['near', 'far'].map((id) => frame.subjects.get(id)!.box);
    expect(near!.right - near!.left).toBeCloseTo(1 / 8, 2);
    expect(far!.right - far!.left).toBeCloseTo(1 / 8, 2);
  });

  it('draws the same bytes twice', () => {
    const once = () => draw([named('a', box(1, surface(0x3388ff))), named('b', box(1, surface(0xff8833), -1, 0.7))], { floor: true });
    expect(Buffer.from(once().rgb).equals(Buffer.from(once().rgb))).toBe(true);
  });

  it('lays a fog by distance as three.js does, over the floor by its own, and names it for whom it swallows', () => {
    const density = 0.1;
    const haze = { id: 'mist', density, colour: new THREE.Color(1, 1, 1), horizonM: 60, losesAtM: 14 };
    const black = () => new THREE.MeshBasicMaterial({ color: 0 });
    // A face 4 m from the eye: what is left of its black is exp(-(density * metres)^2).
    const near = draw([named('near', box(2, black()))], { haze });
    expect(middle(near)[0]).toBeCloseTo(255 * (1 - Math.exp(-((density * 4) ** 2))), -0.5);
    expect(near.subjects.get('near')).toMatchObject({ hidden: 0, hiddenBy: [] });
    const far = draw([named('far', box(2, black(), -20))], { haze });
    expect(far.subjects.get('far')).toMatchObject({ hidden: 1, hiddenBy: [{ id: 'mist', share: 1 }] });

    const camera = new THREE.PerspectiveCamera(50, WIDTH / HEIGHT, 0.1, 500);
    camera.position.set(0, 2, 0);
    const floor = draw([], { camera, floor: true, haze });
    const bare = draw([], { camera, floor: true });
    const paler = (y: number) => pixel(floor, 0.5, y)[0]! - pixel(bare, 0.5, y)[0]!;
    // The floor at the bottom of the page is about 4.4 m off, and at the horizon it is gone.
    expect(Math.abs(paler(0.98) - (255 - pixel(bare, 0.5, 0.98)[0]!) * (1 - Math.exp(-((density * 4.47) ** 2))))).toBeLessThan(4);
    expect(paler(0.98)).toBeLessThan(paler(0.6));
    expect(pixel(floor, 0.5, 0.52)[0]).toBeGreaterThan(250);
    expect(pixel(floor, 0.5, 0.2)[0]).toBeGreaterThan(250);
  });

  it('lays somebody half there over what is behind them as one, and through a fog as pale as they are', () => {
    // Two boxes of one body, the near before the far: only the near one shows, over the wall behind both.
    const body = named('ana', box(1, new THREE.MeshBasicMaterial({ color: 0xff0000 })));
    const far = box(1, new THREE.MeshBasicMaterial({ color: 0x00ff00 }), -2);
    body.root.add(far);
    const wall = named('wall', box(6, new THREE.MeshBasicMaterial({ color: 0x0000ff }), -8));
    const near = { fades: new Map([['ana', 0.4]]) };
    const alone = middle(draw([wall]));
    const whole = middle(draw([body, wall]));
    const mixed = middle(draw([body, wall], near));
    expect(mixed.map((value, channel) => Math.round(Math.abs(value - (alone[channel]! + (whole[channel]! - alone[channel]!) * 0.4))))).toEqual([0, 0, 0].map(() => expect.toSatisfy((off: number) => off <= 1)));
    expect(mixed[1]).toBeLessThan(alone[1]! + 2);
    // Whichever was listed first, and under a pane of glass too.
    expect(middle(draw([wall, body], near))).toEqual(mixed);

    // What is behind them is as pale as the fog makes it, and what there is of them as pale as it makes them.
    const haze = { id: 'mist', density: 0.1, colour: new THREE.Color(1, 1, 1), horizonM: 60, losesAtM: 14 };
    const [wallInFog, bodyInFog] = [middle(draw([wall], { haze })), middle(draw([body, wall], { haze }))];
    const both = middle(draw([body, wall], { haze, ...near }));
    both.forEach((value, channel) => expect(Math.abs(value - (wallInFog[channel]! * 0.6 + bodyInFog[channel]! * 0.4))).toBeLessThanOrEqual(1.5));
  });

  it('calls nobody hidden by what is behind them, where two who fade are one before the other', () => {
    const wall = named('wall', box(8, surface(0x808080), -8));
    const [ana, ben] = [named('ana', box(1, surface(0xff0000), -1)), named('ben', box(1.4, surface(0x0000ff), 1))];
    const seen = (anas: number, bens: number) => draw([wall, ana, ben], { fades: new Map([['ana', anas], ['ben', bens]]) }).subjects;
    for (const [anas, bens] of [[0.5, 0.5], [0.86, 0.5], [0.2, 0.1]] as const) {
      expect(seen(anas, bens).get('ana')).toMatchObject({ hidden: 0, hiddenBy: [] });
      expect(seen(anas, bens).get('ben')).toMatchObject({ hidden: 0, hiddenBy: [] });
    }
    // One who is all but there does hide who is behind them, and a wall before both hides both.
    expect(seen(0.5, 0.86).get('ana')!.hiddenBy).toEqual([{ id: 'ben', share: 1 }]);
    const before = draw([named('gate', box(3, surface(0x808080), 2)), ana, ben], { fades: new Map([['ana', 0.5], ['ben', 0.5]]) }).subjects;
    expect([before.get('ana')!.hiddenBy, before.get('ben')!.hiddenBy]).toEqual([[{ id: 'gate', share: 1 }], [{ id: 'gate', share: 1 }]]);
  });

  it('names whose copies stand in front, and measures nobody for a veil', () => {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 4, 0.1), new THREE.MeshBasicMaterial({ color: 0xffffff }), 2);
    mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-0.5, 0, 2));
    mesh.setMatrixAt(1, new THREE.Matrix4().makeTranslation(9, 0, 2));
    const ana = named('ana', box(2, surface(0xff0000)));
    const scene = new THREE.Scene();
    scene.add(ana.root, mesh);
    const frame = drawPicture({ scene, subjects: [ana], camera: eye(), width: WIDTH, height: HEIGHT, veils: [{ mesh, parts: [{ id: 'left', upTo: 1 }, { id: 'right', upTo: 2 }] }] });
    expect([...frame.subjects.keys()]).toEqual(['ana']);
    const { hidden, hiddenBy } = frame.subjects.get('ana')!;
    expect(hidden).toBeCloseTo(0.5, 1);
    expect(hiddenBy).toEqual([{ id: 'left', share: hidden }]);
    // The same copies that are nobody's hide nobody.
    expect(drawPicture({ scene, subjects: [ana], camera: eye(), width: WIDTH, height: HEIGHT }).subjects.get('ana')!.hidden).toBe(0);
  });
});

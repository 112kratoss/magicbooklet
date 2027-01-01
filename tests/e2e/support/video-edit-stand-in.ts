import fs from 'node:fs';
import path from 'node:path';

import type { BrowserContext, Page, Route } from '@playwright/test';

/**
 * Stands in for what the video editor reads and writes: the edits' routes, the creator's library, the
 * files of its creations, prices, uploads and the start of a run. Each answers as the real route does,
 * so a spec checks what the page draws and what it sends. Nothing is filmed and nothing is charged.
 */
export const EDITOR_COLD_PAGE = { timeout: 90_000 };

const base64url = (value: string): string => Buffer.from(value).toString('base64url');
const user = {
  id: 'workflow-user', aud: 'authenticated', role: 'authenticated', email: 'e2e@example.test', is_anonymous: false, app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {}, identities: [],
  created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
};
const EXPIRES_AT = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
const session = {
  access_token: [
    base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' })),
    base64url(JSON.stringify({ sub: user.id, aud: 'authenticated', role: 'authenticated', exp: EXPIRES_AT, email: user.email, is_anonymous: false, session_id: 'e2e-session' })),
    'e2e-signature',
  ].join('.'),
  token_type: 'bearer', expires_in: 365 * 24 * 3600, expires_at: EXPIRES_AT, refresh_token: 'e2e-refresh-token', user,
};

/** Signs the browser in with a made-up session, as the creator specs do. */
export async function signInToEditor(context: BrowserContext): Promise<void> {
  await context.addCookies([{ name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' }]);
  const cookie = `sb-example-auth-token=base64-${base64url(JSON.stringify(session))}`;
  await context.addInitScript((value) => {
    document.cookie = `${value}; path=/; SameSite=Lax`;
  }, cookie);
  await context.route('https://example.supabase.co/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const single = (route.request().headers().accept ?? '').includes('vnd.pgrst.object');
    if (pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (pathname === '/auth/v1/token') return route.fulfill({ json: session });
    if (pathname === '/rest/v1/profiles') {
      const row = { display_name: 'E2E Creator', avatar_url: null, credits: 25 };
      return route.fulfill({ json: single ? row : [row] });
    }
    if (pathname.startsWith('/rest/v1/')) return route.fulfill(single ? { status: 406, json: {} } : { json: [] });
    return route.fulfill({ status: 404, json: {} });
  });
}

export interface StandInFile {
  /** Where the file is on this computer. */
  from: string;
  type: string;
}
export interface StandInCreation {
  id: string;
  category: 'video' | 'image' | 'audio';
  title: string;
  prompt?: string;
  model?: string;
  status?: string;
  file: StandInFile | null;
  /** The picture the library shows for it, null where nothing is at its address; a picture shows itself. */
  poster?: StandInFile | null;
  /** The pictures it was filmed with, each a name and the creation whose file stands in for it, and its settings. */
  filmedWith?: { pictures: Array<{ name: string; of: string }>; settings: Json };
}
type Json = Record<string, unknown>;
export interface StoredVersion {
  id: string;
  title: string | null;
  asOf: string;
  doc: StoredEdit['doc'];
}
export interface StoredEdit {
  id: string;
  /** The versions of it that were kept, newest first. */
  versions: StoredVersion[];
  docVersion: number;
  updatedAt: string;
  createdAt: string;
  doc: { name: string; aspect: string; shots: Json[]; layers: Json[]; texts: Json[]; sounds: Json[] } & Json;
}

export interface EditorStandIn {
  edits: StoredEdit[];
  creations: StandInCreation[];
  /** What was sent to `/api/generations` to be filmed, with its key. */
  runs: Array<{ key: string; body: Json }>;
  /** Set, a start is answered only when it settles. */
  startWaits: Promise<void> | null;
  /** What the next start answers; left out, a run that starts. */
  startAnswers: Array<{ status: number; body: Json }>;
  /** The pictures that were uploaded to film from, in the order they arrived. */
  uploads: Array<{ name: string; bytes: Buffer }>;
  saves: number;
  /** What every run costs. The page's own balance is the E2E session's, 25 credits. */
  price: (run: Json) => number;
  /** What the price of a run is refused with; null, it has a price. */
  refusePrice: (run: Json) => { status: number; body: Json } | null;
  /** The credits a start says are left. */
  left: number;
  /** What was sent to `/api/edits/sounds` to be made, with its key. */
  sounds: Array<{ key: string; body: Json }>;
  /** What the next of them answers; left out, a sound that is being made. */
  soundAnswers: Array<{ status: number; body: Json } | 'none'>;
  /** The films that were saved to Studio, with the key of each try. */
  films: Array<{ key: string; edit: string; body: Json }>;
  /** What the next of them answers; left out, it is saved. */
  filmAnswers: Array<{ status: number; body: Json }>;
  /** What an effect costs. A voice costs 11.2 credits for a thousand characters. */
  effectPrice: number;
  /** A voice's sample: a file of the spec's, `outside` where the real one may be fetched, or nothing. */
  samples: StandInFile | 'outside' | null;
}

export const editorCreationId = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MEDIA_HOST = 'https://example.supabase.co/storage/v1/object/sign/creations';
const now = '2026-12-27T00:00:00.000Z';

const summaryOf = (doc: StoredEdit['doc']) => {
  const seconds = doc.shots.reduce((long, shot) => long + (Number(shot.out) - Number(shot.in)) / Number(shot.speed ?? 1), 0);
  const first = doc.shots[0]?.source as { kind: string; id: string } | undefined;
  return { shots: doc.shots.length, seconds, aspect: doc.aspect, cover: first?.kind === 'creation' ? first.id : null };
};

export async function standInForEditor(page: Page, creations: StandInCreation[]): Promise<EditorStandIn> {
  const server: EditorStandIn = {
    edits: [], creations, runs: [], startWaits: null, startAnswers: [], uploads: [], saves: 0, price: () => 12, refusePrice: () => null, left: 13, sounds: [], soundAnswers: [], films: [], filmAnswers: [], effectPrice: 3, samples: null,
  };
  let versionsMade = 0;
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const versionOf = ({ id, title, asOf, doc }: StoredVersion) => ({ id, title, asOf, summary: summaryOf(doc) });
  /** The versions of an edit, as their routes answer: the same document is not kept twice, and takes the name it is given. */
  const answerVersions = (route: Route, edit: StoredEdit, versionId: string | undefined, body: Json | null) => {
    const method = route.request().method();
    const version = edit.versions.find(({ id }) => id === versionId);
    if (versionId && !version) return json(route, 404, { error: 'Version not found.', code: 'EDIT_NOT_FOUND' });
    if (version && method === 'DELETE') {
      edit.versions = edit.versions.filter((known) => known !== version);
      return json(route, 200, { deleted: true });
    }
    if (version) return json(route, 200, { version: { ...versionOf(version), doc: version.doc } });
    if (method === 'GET') return json(route, 200, { versions: edit.versions.map(versionOf), limit: 20 });
    const title = typeof body?.title === 'string' ? body.title : null;
    let kept = edit.versions.find(({ doc }) => JSON.stringify(doc) === JSON.stringify(edit.doc));
    if (kept) kept.title = title ?? kept.title;
    else {
      kept = { id: editorCreationId(700 + ++versionsMade), title, asOf: new Date().toISOString(), doc: edit.doc };
      edit.versions.unshift(kept);
    }
    return json(route, 201, { version: versionOf(kept) });
  };
  /** What sounds cost, and one made: a press sent again under its key is answered with the sound it started. */
  const answerSounds = async (route: Route) => {
    const request = route.request();
    const voice = Array.from({ length: 56 }, (_, at) => ({ characters: Math.min(5000, Math.floor(((at + 1) * 1000) / 11.2)), costCredits: at + 1 }));
    if (request.method() === 'GET') return json(route, 200, { prices: { voice, effect: server.effectPrice } });
    const key = request.headers()['idempotency-key'];
    const body = request.postDataJSON() as Json;
    const before = server.sounds.findIndex((sound) => sound.key === key);
    server.sounds.push({ key, body });
    if (server.startWaits) await server.startWaits;
    const answer = server.soundAnswers.shift();
    if (answer === 'none') return route.abort();
    if (answer) return json(route, answer.status, answer.body);
    const id = editorCreationId(800 + (before === -1 ? server.sounds.length : before + 1));
    const words = String(body.words);
    if (!server.creations.some((creation) => creation.id === id)) server.creations.unshift({ id, category: 'audio', title: '', prompt: words, model: body.kind === 'voice' ? 'elevenlabs/text-to-speech-v4' : 'ai-music-api/sounds', status: 'processing', file: null });
    const cost = body.kind === 'voice' ? voice.find(({ characters }) => words.length <= characters)?.costCredits ?? 0 : server.effectPrice;
    return json(route, 200, { success: true, predictionId: `run-${id}`, generationId: id, status: 'processing', remainingCredits: server.left, cost });
  };
  const listed = (edit: StoredEdit) => ({ id: edit.id, title: edit.doc.name, docVersion: edit.docVersion, summary: summaryOf(edit.doc), createdAt: edit.createdAt, updatedAt: edit.updatedAt });

  await page.route(/\/api\/edits(\/[^?]*)?(\?.*)?$/, async (route) => {
    const request = route.request();
    const [id = null, part, versionId] = new URL(request.url()).pathname.split('/').slice(3);
    if (id === 'sounds') return answerSounds(route);
    const body = request.method() === 'GET' || request.method() === 'DELETE' ? null : (request.postDataJSON() as Json);
    if (!id && request.method() === 'GET') return json(route, 200, { edits: server.edits.map(listed), limit: 50 });
    if (!id) {
      const key = request.headers()['idempotency-key'];
      let edit = server.edits.find((known) => known.id === key);
      if (!edit) {
        edit = { id: key, versions: [], docVersion: 1, doc: body?.doc as StoredEdit['doc'], createdAt: now, updatedAt: now };
        server.edits.unshift(edit);
      }
      return json(route, 201, { edit: { ...listed(edit), doc: edit.doc } });
    }
    const edit = server.edits.find((known) => known.id === id);
    if (!edit) return json(route, 404, { error: 'This edit was not found.', code: 'EDIT_NOT_FOUND' });
    if (part === 'versions') return answerVersions(route, edit, versionId, body);
    if (part === 'films') {
      const key = request.headers()['idempotency-key'];
      const before = server.films.findIndex((film) => film.key === key);
      server.films.push({ key, edit: edit.id, body: body ?? {} });
      const answer = server.filmAnswers.shift();
      if (answer) return json(route, answer.status, answer.body);
      const id = editorCreationId(600 + (before === -1 ? server.films.length : before + 1));
      if (!server.creations.some((creation) => creation.id === id)) server.creations.unshift({ id, category: 'video', title: edit.doc.name, prompt: '', model: 'magicbooklet-edit', file: null });
      return json(route, 201, { film: { id, title: edit.doc.name } });
    }
    if (request.method() === 'GET') return json(route, 200, { edit: { ...listed(edit), doc: edit.doc } });
    if (request.method() === 'DELETE') {
      server.edits = server.edits.filter((known) => known !== edit);
      return json(route, 200, { deleted: true });
    }
    if (body?.docVersion !== edit.docVersion) return json(route, 409, { error: 'This edit was changed in another window.', code: 'EDIT_VERSION_CONFLICT', docVersion: edit.docVersion });
    edit.docVersion += 1;
    if (body?.doc) edit.doc = body.doc as StoredEdit['doc'];
    server.saves += 1;
    return json(route, 200, { edit: listed(edit) });
  });

  const rowOf = (creation: StandInCreation) => {
    const url = creation.file ? `${MEDIA_HOST}/${creation.id}${path.extname(creation.file.from)}` : null;
    return {
      id: creation.id, category: creation.category, title: creation.title, prompt: creation.prompt ?? creation.title, model: creation.model ?? 'kling-4.5-preview', status: creation.status ?? 'succeeded',
      output_url: (creation.status ?? 'succeeded') === 'succeeded' ? url : null, preview_url: creation.poster !== undefined ? `${MEDIA_HOST}/posters/${creation.id}.jpg` : creation.category === 'image' ? url : null, created_at: now, cost: 59, is_public: false,
    };
  };
  await page.route(/\/api\/generations(\?.*)?$/, async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as Json;
      server.runs.push({ key: request.headers()['idempotency-key'], body });
      if (server.startWaits) await server.startWaits;
      const answer = server.startAnswers.shift();
      if (answer) return json(route, answer.status, answer.body);
      const id = editorCreationId(900 + server.runs.length);
      if (!server.creations.some((creation) => creation.id === id)) server.creations.unshift({ id, category: 'video', title: 'New shot', prompt: String(body.prompt ?? ''), status: 'processing', file: null });
      return json(route, 200, { success: true, predictionId: `run-${id}`, generationId: id, status: 'processing', remainingCredits: server.left, cost: server.price(body), catalogRevision: String(body.catalogRevision), modelId: String(body.modelId) });
    }
    const ids = new URL(request.url()).searchParams.get('ids')?.split(',');
    const rows = server.creations.filter((creation) => !ids || ids.includes(creation.id)).map(rowOf);
    return json(route, 200, { generations: rows, pagination: { nextCursor: null } });
  });
  // How a creation was filmed, as Recreate and the editor read it.
  await page.route(/\/api\/remix-source\?/, (route) => {
    const creation = server.creations.find(({ id }) => id === new URL(route.request().url()).searchParams.get('id'));
    if (!creation) return json(route, 404, { error: 'This creation was not found.' });
    const elements = (creation.filmedWith?.pictures ?? []).map(({ name, of }) => ({ id: `el-${name}`, displayName: name, handle: `@${name}`, url: `${MEDIA_HOST}/${of}.png`, storagePath: `generation_inputs/workflow-user/${name}.png` }));
    return json(route, 200, {
      generation: { id: creation.id, title: creation.title, prompt: creation.prompt ?? '', category: 'video', model: creation.model ?? 'kling-4.5-preview' }, result: null,
      inputs: { video: { referenceMode: elements.length > 0 ? 'elements' : 'frames', startFrame: null, endFrame: null, elements } }, workflowSettings: creation.filmedWith?.settings ?? {}, restoreIssues: [],
    });
  });
  await page.route(`${MEDIA_HOST}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    const creation = server.creations.find(({ id }) => id === path.basename(pathname).split('.')[0]);
    const file = pathname.includes('/posters/') ? creation?.poster : creation?.file;
    if (!file) return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' } });
    const body = fs.readFileSync(file.from);
    return route.fulfill({ status: 200, body, headers: { 'content-type': file.type, 'content-length': String(body.length), 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-length' } });
  });

  await page.route('https://static.aiquickdraw.com/**', (route) => {
    if (server.samples === 'outside') return route.continue();
    return server.samples ? route.fulfill({ status: 200, body: fs.readFileSync(server.samples.from), contentType: server.samples.type }) : route.abort();
  });
  await page.route('**/api/uploads/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const body = route.request().postDataJSON() as Json;
    const at = (name: string) => ({ bucket: 'uploads', path: `workflow-user/${name}`, storagePath: `workflow-user/${name}` });
    if (pathname.endsWith('/sign')) {
      const name = String(body.fileName);
      return json(route, 200, { success: true, uploadId: `upload-${name}`, ...at(name), token: 't', signedUploadUrl: `https://example.supabase.co/storage/v1/object/upload/sign/uploads/workflow-user/${name}?token=t`, expiresInSeconds: 600 });
    }
    if (pathname.endsWith('/finalize')) return json(route, 200, { ...at(String(body.uploadId).replace(/^upload-/u, '')), contentType: 'image/png', sizeBytes: 100 });
    if (pathname.endsWith('/read-url')) return json(route, 200, { success: true, signedUrl: `https://example.supabase.co/storage/v1/object/sign/uploads/${String(body.storagePath)}?token=read`, expiresInSeconds: 600 });
    return route.continue();
  });
  await page.route('https://example.supabase.co/storage/v1/object/upload/sign/**', (route) => {
    const name = path.basename(new URL(route.request().url()).pathname);
    server.uploads.push({ name, bytes: route.request().postDataBuffer() ?? Buffer.alloc(0) });
    return route.fulfill({ json: { Key: `uploads/${name}` }, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.route('**/api/generation-models/quote', (route) => {
    const run = route.request().postDataJSON() as Json;
    const refused = server.refusePrice(run);
    if (refused) return json(route, refused.status, refused.body);
    return json(route, 200, { modelId: run.modelId, catalogRevision: run.catalogRevision, normalizedSettings: run.settings ?? {}, costCredits: server.price(run) });
  });
  return server;
}

/**
 * Plays an edit in the browser: one clip element for each shot near the playhead, drawn through the
 * painter the export uses, and every sound through one mixer so it can be louder than it was filmed,
 * faded and brought down under a voice. No React: the page tells it the document and hears the time.
 */
import { editTime, type VideoEditDoc, type VideoEditSource } from './video-edit-doc';
import type { EditPainter, EditPicture } from './video-edit-paint';
import type { EditSources } from './video-edit-sources';
import { planVideoEdit, screenAt, shotAt, shotVolumeAt, soundVolumeAt, sourceTime, type PlacedShot, type VideoEditPlan } from './video-edit-time';

export interface EditPlayerState {
  time: number;
  playing: boolean;
  /** Playing, but held: the clip under the playhead has not arrived. */
  waiting: boolean;
}

export interface EditPlayer {
  setDoc(doc: VideoEditDoc): void;
  /** What is being worked on: seen whole while the film stands still, whatever its way in or out. */
  hold(id: string | null): void;
  /** Draws here from now on, at this size in real pixels. Null while there is nowhere to draw. */
  attach(canvas: HTMLCanvasElement | null): void;
  resize(width: number, height: number): void;
  /** Plays from where it stands; with `until`, only as far as that moment. */
  play(until?: number): void;
  pause(): void;
  seek(time: number): void;
  getState(): EditPlayerState;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

type Media = {
  element: HTMLVideoElement | HTMLAudioElement;
  url: string;
  gain: GainNode | null;
  wanted: number;
};

/** A clip is opened this long before it is needed, so the cut to it does not wait. */
const AHEAD_S = 4;
const BEHIND_S = 0.6;
/** What is this far off is let run and leaned back into step; anything further is moved there. */
const LEAN_S = 0.2;

export function createEditPlayer({ sources, painter }: { sources: EditSources; painter: EditPainter }): EditPlayer {
  let plan: VideoEditPlan = planVideoEdit({ v: 1, name: '', aspect: '16:9', shots: [], layers: [], texts: [], sounds: [] });
  let canvas: HTMLCanvasElement | null = null;
  let state: EditPlayerState = { time: 0, playing: false, waiting: false };
  let stage = { width: 640, height: 360 };
  let held: string | null = null;
  const listeners = new Set<() => void>();
  const media = new Map<string, Media>();
  const pictures = new Map<string, HTMLImageElement>();
  let audio: AudioContext | null = null;
  let frame = 0;
  let last = 0;
  let turns = 0;
  let until: number | null = null;

  const tell = (next: Partial<EditPlayerState>) => {
    const now = { ...state, ...next };
    if (now.time === state.time && now.playing === state.playing && now.waiting === state.waiting) return;
    state = now;
    for (const listener of listeners) listener();
  };

  const picture = (url: string): EditPicture | null => {
    let image = pictures.get(url);
    if (!image) {
      image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => request();
      image.src = url;
      pictures.set(url, image);
      if (pictures.size > 80) pictures.delete(pictures.keys().next().value as string);
    }
    return image.complete && image.naturalWidth > 0 ? { image, width: image.naturalWidth, height: image.naturalHeight } : null;
  };

  const close = (item: Media) => {
    item.element.pause();
    item.gain?.disconnect();
    item.element.removeAttribute('src');
    item.element.load();
  };

  /** The element that plays this item, made when it is first wanted. Null while its file is not here. */
  const elementFor = (key: string, source: VideoEditSource, kind: 'video' | 'audio'): Media | null => {
    const from = sources.get(source);
    if (from.state !== 'ready') return null;
    const now = media.get(key);
    if (now && now.url === from.url) {
      now.wanted = turns;
      return now;
    }
    if (now) close(now);
    const element = document.createElement(kind);
    element.preload = 'auto';
    if (element instanceof HTMLVideoElement) element.playsInline = true;
    element.src = from.url;
    for (const event of ['seeked', 'loadeddata', 'canplay']) element.addEventListener(event, () => request());
    const made: Media = { element, url: from.url, gain: null, wanted: turns };
    connect(made);
    media.set(key, made);
    return made;
  };

  function connect(item: Media): void {
    if (!audio || item.gain) return;
    try {
      item.gain = audio.createGain();
      item.gain.gain.value = 0;
      audio.createMediaElementSource(item.element).connect(item.gain).connect(audio.destination);
    } catch {
      item.gain = null;
    }
  }

  const loudness = (item: Media, volume: number) => {
    if (item.gain && audio) item.gain.gain.setTargetAtTime(volume, audio.currentTime, 0.012);
    else item.element.volume = Math.min(1, Math.max(0, volume));
    item.element.muted = !item.gain && volume <= 0;
  };

  /** Puts an element where the film is, and has it play or wait there. Answers how far off it was. */
  const follow = (item: Media, at: number, speed: number, play: boolean, volume: number, lean: boolean): number => {
    const { element } = item;
    const off = element.currentTime - at;
    if (element.playbackRate !== speed) element.playbackRate = speed;
    loudness(item, play ? volume : 0);
    if (!play) {
      if (!element.paused) element.pause();
      if (Math.abs(off) > 0.012 && !element.seeking) element.currentTime = at;
      return off;
    }
    if (Math.abs(off) > (lean ? LEAN_S * Math.max(1, speed) : 0.12) && !element.seeking) element.currentTime = at;
    if (element.paused) void element.play().catch(() => {});
    return off;
  };

  const drawn = (time: number) => {
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    if (canvas.width !== stage.width || canvas.height !== stage.height) {
      canvas.width = stage.width;
      canvas.height = stage.height;
    }
    const visual = (key: string, source: VideoEditSource, isPicture: boolean): EditPicture | null => {
      const from = sources.get(source);
      if (isPicture) return from.state === 'ready' ? picture(from.url) : from.poster ? picture(from.poster) : null;
      const element = media.get(key)?.element;
      if (element instanceof HTMLVideoElement && element.readyState >= 2 && element.videoWidth > 0) return { image: element, width: element.videoWidth, height: element.videoHeight };
      return from.poster ? picture(from.poster) : null;
    };
    painter.paint(context, plan, time, stage, {
      shot: ({ placed }) => visual(placed.shot.id, placed.shot.source, placed.shot.media === 'picture'),
      layer: ({ item }) => visual(item.id, item.source, item.media === 'picture'),
      held: state.playing ? null : held,
    });
  };

  const near = (placed: { start: number; end: number }, time: number) => placed.end > time - BEHIND_S && placed.start < time + AHEAD_S;

  const step = (now: number) => {
    frame = 0;
    turns += 1;
    const elapsed = Math.min(0.1, (now - last) / 1000);
    last = now;
    let { time } = state;
    const { playing } = state;

    // The clip under the playhead leads: the film waits for it, and leans towards where it really is.
    const here = shotAt(plan, time);
    let waiting = false;
    if (playing && here && here.shot.media === 'clip') {
      const from = sources.get(here.shot.source);
      const lead = elementFor(here.shot.id, here.shot.source, 'video');
      if (from.state === 'loading') waiting = true;
      else if (lead && (lead.element.readyState < 2 || lead.element.seeking)) waiting = true;
      else if (lead && !lead.element.paused) {
        const off = (lead.element.currentTime - sourceTime(here, time)) / here.shot.speed;
        if (Math.abs(off) < LEAN_S) time += off * 0.12;
      }
    }
    if (playing && !waiting) time += elapsed;
    let ended = false;
    const stop = Math.min(plan.length, until ?? plan.length);
    if (playing && time >= stop) {
      time = stop;
      ended = true;
    }
    const run = playing && !waiting && !ended;

    const onScreen = new Set(screenAt(plan, time).shots.map((on) => on.placed));
    const lead = shotAt(plan, time);
    for (const placed of plan.shots) {
      if (placed.shot.media === 'picture' || !(near(placed, time) || onScreen.has(placed))) continue;
      const item = elementFor(placed.shot.id, placed.shot.source, 'video');
      if (!item) continue;
      const on = onScreen.has(placed);
      follow(item, sourceTime(placed, on ? time : Math.max(placed.start, Math.min(placed.end, time))), placed.shot.speed, run && on, shotVolumeAt(plan, placed, time), placed === lead);
    }
    for (const placed of plan.layers) {
      if (placed.item.media === 'picture' || !near(placed, time)) continue;
      const item = elementFor(placed.item.id, placed.item.source, 'video');
      const on = time >= placed.start && time < placed.end;
      if (item) follow(item, placed.item.in + Math.min(placed.end - placed.start, Math.max(0, time - placed.start)), 1, run && on, placed.item.muted ? 0 : placed.item.volume, false);
    }
    for (const placed of plan.sounds) {
      if (!near(placed, time)) continue;
      const from = sources.get(placed.item.source);
      // A clip's sound on its own is played from the clip.
      const item = elementFor(placed.item.id, placed.item.source, from.state === 'ready' && from.width > 0 ? 'video' : 'audio');
      const on = time >= placed.start && time < placed.end;
      if (item) follow(item, placed.item.in + Math.max(0, time - placed.start), 1, run && on, soundVolumeAt(plan, placed, time), false);
    }
    // What is no longer near is closed: a browser gives a page only so many clips at once.
    for (const [key, item] of media) {
      if (turns - item.wanted < 2) continue;
      close(item);
      media.delete(key);
    }

    drawn(time);
    if (ended) tell({ time, playing: false, waiting: false });
    else tell({ time, waiting });
    if (state.playing) request();
  };

  function request(): void {
    if (frame === 0) frame = requestAnimationFrame(step);
  }

  const off = sources.subscribe(() => request());

  return {
    setDoc(doc) {
      const before: PlacedShot | null = shotAt(plan, state.time);
      const into = before ? state.time - before.start : 0;
      plan = planVideoEdit(doc);
      // The playhead stays on the picture it was on where that shot is still there.
      const same = before ? plan.shots.find((placed) => placed.shot.id === before.shot.id) : undefined;
      const time = same && !state.playing ? Math.min(same.end - 0.001, same.start + into) : Math.min(state.time, plan.length);
      tell({ time: Math.max(0, Math.min(plan.length, time)) });
      request();
    },
    hold(id) {
      if (held === id) return;
      held = id;
      request();
    },
    attach(next) {
      canvas = next;
      request();
    },
    resize(width, height) {
      stage = { width: Math.max(2, Math.round(width)), height: Math.max(2, Math.round(height)) };
      request();
    },
    play(to) {
      if (plan.length <= 0) return;
      until = to ?? null;
      // Made in the press itself: a browser starts no sound that a hand did not ask for.
      if (!audio && typeof AudioContext !== 'undefined') {
        audio = new AudioContext();
        for (const item of media.values()) connect(item);
      }
      void audio?.resume();
      last = performance.now();
      tell({ playing: true, time: state.time >= plan.length - 0.02 ? 0 : state.time });
      request();
    },
    pause() {
      tell({ playing: false, waiting: false, time: Math.min(plan.length, editTime(state.time)) });
      request();
    },
    seek(time) {
      last = performance.now();
      // On the document's own grain: a cut made here is then exactly where the playhead stands.
      tell({ time: Math.min(plan.length, Math.max(0, editTime(time))) });
      request();
    },
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      off();
      if (frame !== 0) cancelAnimationFrame(frame);
      for (const item of media.values()) close(item);
      media.clear();
      pictures.clear();
      listeners.clear();
      void audio?.close();
      audio = null;
      canvas = null;
    },
  };
}

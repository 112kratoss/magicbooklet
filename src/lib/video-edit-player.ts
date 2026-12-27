/**
 * Plays an edit in the browser: one clip element for each shot near the playhead, drawn through the
 * painter the export uses, and every sound through one mixer so it can be louder than it was filmed,
 * faded and brought down under a voice. No React: the page tells it the document and hears the time.
 */
import { editTime, type VideoEditDoc, type VideoEditSoundEffect, type VideoEditSource } from './video-edit-doc';
import type { EditPainter, EditPicture } from './video-edit-paint';
import type { EditSources } from './video-edit-sources';
import { pictureStep, pictureTime, planVideoEdit, screenAt, shotAt, shotVolumeAt, soundSourceTime, soundTime, soundVolumeAt, sourceTime, speedAt, type PlacedShot, type VideoEditPlan } from './video-edit-time';
import { EFFECT_TAIL_S, effectNodes } from './video-edit-voice';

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
  /** Plays this part over and over, from the next time it plays. Null plays the film once. */
  loop(part: { start: number; end: number } | null): void;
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
  /** What stands behind its volume: an effect's nodes, or nothing. */
  effect: VideoEditSoundEffect | undefined;
  behind: AudioNode | null;
  wanted: number;
};

/** A clip is opened this long before it is needed, so the cut to it does not wait. */
const AHEAD_S = 4;
const BEHIND_S = 0.6;
/** What is this far off is let run and leaned back into step; anything further is moved there. */
const LEAN_S = 0.2;
/** The slowest and the quickest a browser plays anything. */
const SLOWEST = 0.0625;
const QUICKEST = 16;
/** Where a clip stands still it is put this far past the moment, so a moment on the edge of a picture is that picture. */
const PAST_EDGE_S = 0.002;
/** The pictures of a shot drawn fewer times a second are kept no larger than this. */
const KEPT_ACROSS = 1280;
/** The pace of a shot whose speed changes on the way goes in small steps: a browser starts its sound afresh at every new pace. */
const inSteps = (speed: number): number => Math.max(0.04, Math.round(speed * 25) / 25);

export function createEditPlayer({ sources, painter }: { sources: EditSources; painter: EditPainter }): EditPlayer {
  let plan: VideoEditPlan = planVideoEdit({ v: 1, name: '', aspect: '16:9', shots: [], layers: [], texts: [], sounds: [] });
  let canvas: HTMLCanvasElement | null = null;
  let state: EditPlayerState = { time: 0, playing: false, waiting: false };
  let stage = { width: 640, height: 360 };
  let held: string | null = null;
  const listeners = new Set<() => void>();
  const media = new Map<string, Media>();
  const pictures = new Map<string, HTMLImageElement>();
  /** The drawing a shot stands on, where it is drawn fewer times a second than it was filmed. */
  const kept = new Map<string, { step: number; canvas: HTMLCanvasElement }>();
  let audio: AudioContext | null = null;
  let mixer: AudioNode | null = null;
  let over: { start: number; end: number } | null = null;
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
    item.behind?.disconnect();
    item.element.removeAttribute('src');
    item.element.load();
  };

  /** The element that plays this item, made when it is first wanted. Null while its file is not here. */
  const elementFor = (key: string, source: VideoEditSource, kind: 'video' | 'audio', effect?: VideoEditSoundEffect, pitch?: number): Media | null => {
    const from = sources.get(source);
    if (from.state !== 'ready') return null;
    // At another pitch it is a copy that is heard; until that is made, it is heard as it was.
    const url = (pitch ? sources.voice(source, pitch) : null) ?? from.url;
    const now = media.get(key);
    if (now && now.url === url) {
      now.wanted = turns;
      if (now.effect !== effect) {
        now.effect = effect;
        route(now);
      }
      return now;
    }
    if (now) close(now);
    const element = document.createElement(kind);
    element.preload = 'auto';
    if (element instanceof HTMLVideoElement) element.playsInline = true;
    element.src = url;
    for (const event of ['seeked', 'loadeddata', 'canplay']) element.addEventListener(event, () => request());
    const made: Media = { element, url, gain: null, effect, behind: null, wanted: turns };
    connect(made);
    media.set(key, made);
    return made;
  };

  function connect(item: Media): void {
    if (!audio || item.gain) return;
    try {
      item.gain = audio.createGain();
      item.gain.gain.value = 0;
      audio.createMediaElementSource(item.element).connect(item.gain);
      route(item);
    } catch {
      item.gain = null;
    }
  }

  /** Leads a sound from its volume to the mixer, through its effect where it has one. What rings on after it is quiet still rings. */
  function route(item: Media): void {
    if (!audio || !mixer || !item.gain) return;
    item.gain.disconnect();
    item.behind?.disconnect();
    item.behind = null;
    if (!item.effect) {
      item.gain.connect(mixer);
      return;
    }
    const { in: into, out } = effectNodes(audio, item.effect);
    item.gain.connect(into);
    out.connect(mixer);
    item.behind = out;
  }

  const loudness = (item: Media, volume: number) => {
    if (item.gain && audio) item.gain.gain.setTargetAtTime(volume, audio.currentTime, 0.012);
    else item.element.volume = Math.min(1, Math.max(0, volume));
    item.element.muted = !item.gain && volume <= 0;
  };

  /** Puts an element where the film is, and has it play or wait there. Answers how far off it was. */
  const follow = (item: Media, at: number, speed: number, play: boolean, volume: number, lean: boolean): number => {
    const { element } = item;
    // To the hair: a clip that runs a little faster than its film is pulled back again and again, and the music under it with it.
    const pace = Math.min(QUICKEST, Math.max(SLOWEST, speed));
    if (Math.abs(element.playbackRate - pace) > 1e-4) element.playbackRate = pace;
    loudness(item, play ? volume : 0);
    if (!play) {
      const off = element.currentTime - at - PAST_EDGE_S;
      if (!element.paused) element.pause();
      if (Math.abs(off) > 0.012 && !element.seeking) element.currentTime = at + PAST_EDGE_S;
      return off;
    }
    const off = element.currentTime - at;
    if (Math.abs(off) > (lean ? LEAN_S * Math.max(0.3, speed) : 0.12) && !element.seeking) element.currentTime = at;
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
      shot: ({ placed }) => {
        const { shot } = placed;
        const seen = visual(shot.id, shot.source, shot.media === 'picture' && shot.of === undefined);
        return shot.drawn && shot.media === 'clip' && state.playing && seen ? drawnBy(placed, time, seen) : seen;
      },
      layer: ({ item }) => visual(item.id, item.source, item.media === 'picture'),
      held: state.playing ? null : held,
    });
  };

  /** The drawing that is on: a new one only when its time has come, whatever the clip under it shows by then. */
  const drawnBy = (placed: PlacedShot, time: number, seen: EditPicture): EditPicture => {
    const step = pictureStep(placed, time);
    let now = kept.get(placed.shot.id);
    if (!now) {
      now = { step: -1, canvas: document.createElement('canvas') };
      kept.set(placed.shot.id, now);
    }
    const { canvas: on } = now;
    if (now.step !== step) {
      const less = Math.min(1, KEPT_ACROSS / Math.max(seen.width, seen.height));
      const [width, height] = [Math.round(seen.width * less), Math.round(seen.height * less)];
      if (on.width !== width || on.height !== height) Object.assign(on, { width, height });
      on.getContext('2d')?.drawImage(seen.image, 0, 0, width, height);
      now.step = step;
    }
    return { image: on, width: on.width, height: on.height };
  };

  /** A still picture is loaded before the film comes to it, as a clip is. */
  const ahead = (source: VideoEditSource) => {
    const from = sources.get(source);
    if (from.state === 'ready') picture(from.url);
  };
  const near = (placed: { start: number; end: number }, time: number, after = 0) => placed.end + after > time - BEHIND_S && placed.start < time + AHEAD_S;
  const tailOf = (effect: VideoEditSoundEffect | undefined): number => (effect ? EFFECT_TAIL_S[effect] : 0);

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
    if (playing && here && (here.shot.media === 'clip' || here.shot.of !== undefined)) {
      const from = sources.get(here.shot.source);
      const lead = elementFor(here.shot.id, here.shot.source, 'video', here.shot.pitch ? undefined : here.shot.effect);
      if (from.state === 'loading') waiting = true;
      else if (lead && (lead.element.readyState < 2 || lead.element.seeking)) waiting = true;
      else if (lead && here.shot.of === undefined && !lead.element.paused) {
        const off = (lead.element.currentTime - sourceTime(here, time)) / Math.max(0.25, speedAt(here, time));
        if (Math.abs(off) < LEAN_S) time += off * 0.12;
      }
    }
    if (playing && !waiting) time += elapsed;
    let ended = false;
    const stop = Math.min(plan.length, until ?? plan.length);
    if (playing && time >= stop) {
      const again = over && until === null ? over : null;
      time = again ? Math.min(again.start, stop) : stop;
      ended = !again;
    } else if (playing && over && until === null && time >= over.end) time = Math.min(over.start, plan.length);
    const run = playing && !waiting && !ended;

    const onScreen = new Set(screenAt(plan, time).shots.map((on) => on.placed));
    const lead = shotAt(plan, time);
    for (const placed of plan.shots) {
      const { shot, from, to } = placed;
      const still = shot.media === 'picture';
      if (!(near(placed, time) || onScreen.has(placed) || near({ start: from, end: to }, time, tailOf(shot.effect)))) continue;
      if (still && shot.of === undefined) {
        ahead(shot.source);
        continue;
      }
      const seen = onScreen.has(placed);
      if (still) {
        const item = elementFor(shot.id, shot.source, 'video');
        if (item) follow(item, shot.of ?? 0, 1, false, 0, false);
        continue;
      }
      // Its sound may begin before its picture and end after it: one clip plays both.
      const heard = time >= from && time < to;
      const at = run && (seen || heard) ? soundTime(placed, time) : seen ? pictureTime(placed, time) : soundTime(placed, Math.min(from, placed.start) > time ? Math.min(from, placed.start) : Math.min(Math.max(to, placed.end), time));
      const speed = shot.ramp ? inSteps(speedAt(placed, time)) : shot.speed;
      const volume = shotVolumeAt(plan, placed, time);
      const item = elementFor(shot.id, shot.source, 'video', shot.pitch ? undefined : shot.effect);
      if (item) follow(item, Math.min(shot.long, Math.max(0, at)), speed, run && (seen || (heard && !shot.pitch)), shot.pitch ? 0 : volume, placed === lead);
      if (!shot.pitch) continue;
      const voice = elementFor(`${shot.id}/voice`, shot.source, 'audio', shot.effect, shot.pitch);
      if (voice) follow(voice, Math.min(shot.long, Math.max(0, at)), speed, run && heard, volume, false);
    }
    for (const placed of plan.layers) {
      if (!near(placed, time)) continue;
      if (placed.item.media === 'picture') {
        ahead(placed.item.source);
        continue;
      }
      const item = elementFor(placed.item.id, placed.item.source, 'video');
      const on = time >= placed.start && time < placed.end;
      if (item) follow(item, placed.item.in + Math.min(placed.end - placed.start, Math.max(0, time - placed.start)), 1, run && on, placed.item.muted ? 0 : placed.item.volume, false);
    }
    for (const placed of plan.sounds) {
      const { item: sound, start, end } = placed;
      if (!near(placed, time, tailOf(sound.effect))) continue;
      const from = sources.get(sound.source);
      // A clip's sound on its own is played from the clip.
      const item = elementFor(sound.id, sound.source, from.state === 'ready' && from.width > 0 && !sound.pitch ? 'video' : 'audio', sound.effect, sound.pitch);
      const on = time >= start && time < end;
      if (item) follow(item, soundSourceTime(placed, Math.min(end, Math.max(start, time))), sound.speed ?? 1, run && on, soundVolumeAt(plan, placed, time), false);
    }
    // What is no longer near is closed: a browser gives a page only so many clips at once.
    for (const [key, item] of media) {
      if (turns - item.wanted < 2) continue;
      close(item);
      media.delete(key);
    }
    for (const id of kept.keys()) if (![...onScreen].some((placed) => placed.shot.id === id)) kept.delete(id);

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
        // Where many loud sounds meet, the export brings them down (limitSound); this does it while they play.
        const most = audio.createDynamicsCompressor();
        most.threshold.value = -2;
        most.knee.value = 0;
        most.ratio.value = 20;
        most.attack.value = 0.002;
        most.release.value = 0.08;
        most.connect(audio.destination);
        mixer = most;
        for (const item of media.values()) connect(item);
      }
      void audio?.resume();
      last = performance.now();
      const from = over && until === null && (state.time < over.start || state.time >= over.end - 0.02) ? over.start : state.time >= plan.length - 0.02 ? 0 : state.time;
      tell({ playing: true, time: from });
      request();
    },
    loop(part) {
      over = part && part.end - part.start > 0.05 ? part : null;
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
      kept.clear();
      listeners.clear();
      void audio?.close();
      audio = null;
      canvas = null;
    },
  };
}

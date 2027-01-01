'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Check, Play, Square } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import { Button, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import { openCreditTopUp } from '@/lib/credit-top-up';
import { EDIT_VOICES, editSoundCost, editSoundWordsLimit, editVoiceSample, type EditSoundAsk, type EditVoiceName } from '@/lib/video-edit-made-sounds';
import type { EditMaking, SoundPlace } from '@/lib/video-edit-sound-run';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { useEditMaking, useEditRoom } from '@/lib/use-video-edit';

import { EditTrouble } from './EditFields';
import { AskAgain } from './EditFilm';
import { EDIT_ROW_STYLE, EDIT_STACK_STYLE, EDIT_TEXT_AREA_STYLE, EDIT_TIGHT_STACK_STYLE, FILM_CARD_STYLE, FILM_CHIP_STYLE, PICK_LISTEN_STYLE, PICK_SOUND_STYLE, PICK_STOCK_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.make;
const paid = VIDEO_EDIT_WORDS.ai;

/** One sound heard at a time, before it is taken: pressed again it stops. */
export function useListen<Name extends string>(addressOf: (name: Name) => Promise<string | null>): { playing: Name | null; listen: (name: Name) => Promise<void> } {
  const [playing, setPlaying] = useState<Name | null>(null);
  const heard = useRef<HTMLAudioElement | null>(null);
  const wanted = useRef<Name | null>(null);
  const stop = useCallback(() => {
    heard.current?.pause();
    heard.current = null;
    wanted.current = null;
  }, []);
  useEffect(() => stop, [stop]);
  const listen = async (name: Name) => {
    const again = wanted.current === name;
    stop();
    setPlaying(again ? null : name);
    if (again) return;
    wanted.current = name;
    const over = () => {
      if (wanted.current !== name) return;
      stop();
      setPlaying(null);
    };
    const address = await addressOf(name);
    if (wanted.current !== name) return;
    if (!address) {
      over();
      return;
    }
    const sound = new Audio(address);
    heard.current = sound;
    sound.onended = over;
    await sound.play().catch(over);
  };
  return { playing, listen };
}

export function ListenButton({ name, playing, onPress }: { name: string; playing: boolean; onPress: () => void }) {
  const label = VIDEO_EDIT_WORDS.picker.listen(name);
  return (
    <button type="button" className="ui-focus-ring" style={PICK_LISTEN_STYLE} aria-label={label} aria-pressed={playing} title={label} onClick={onPress}>
      {playing ? <Square className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
    </button>
  );
}

interface WordsProps {
  said: string;
  /** Pressed with nothing written: said until something is. */
  wordless: boolean;
  onSay: (said: string) => void;
  field: RefObject<HTMLTextAreaElement | null>;
}

/** What is asked for, in words. The first thing a hand goes to when the dialog opens. */
function Words({ kind, said, wordless, onSay, field }: WordsProps & { kind: EditSoundAsk['kind'] }) {
  const isVoice = kind === 'voice';
  return (
    <label style={EDIT_TIGHT_STACK_STYLE}>
      <Text as="span" variant="label">{isVoice ? words.voiceWhat : words.effectWhat}</Text>
      <textarea
        ref={field}
        value={said}
        rows={isVoice ? 3 : 2}
        maxLength={editSoundWordsLimit(kind)}
        placeholder={isVoice ? words.voiceExample : words.effectExample}
        aria-invalid={wordless}
        data-edit-first
        className="ui-focus-ring"
        style={EDIT_TEXT_AREA_STYLE}
        onChange={(event) => onSay(event.currentTarget.value)}
      />
      {wordless ? <EditTrouble>{isVoice ? words.needsLine : words.needsSound}</EditTrouble> : null}
    </label>
  );
}

const WAYS = Object.keys(words.ways) as Array<keyof typeof words.ways>;
const sampleOf = async (name: EditVoiceName): Promise<string | null> => {
  const voice = EDIT_VOICES.find((candidate) => candidate.name === name);
  return voice ? editVoiceSample(voice) : null;
};

/** A line, how it is said, and who says it. */
export function VoiceForm({ said, wordless, onSay, field, speaker, onSpeaker }: WordsProps & { speaker: EditVoiceName; onSpeaker: (name: EditVoiceName) => void }) {
  const { playing, listen } = useListen<EditVoiceName>(sampleOf);
  /** Writes how the next words are said, where the hand was. */
  const say = (way: string) => {
    const at = Math.min(field.current?.selectionStart ?? said.length, said.length);
    const [before, after] = [said.slice(0, at), said.slice(at).replace(/^\s/u, '')];
    const tagged = `${before}${before === '' || /\s$/u.test(before) ? '' : ' '}[${way}] `;
    // Where there is no room for it, the end of the line would go for it.
    if (tagged.length + after.length > editSoundWordsLimit('voice')) {
      pushToast({ tone: 'info', message: words.noRoomForWay });
      return;
    }
    onSay(`${tagged}${after}`);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(tagged.length, tagged.length);
    });
  };
  return (
    <div style={EDIT_STACK_STYLE} data-edit-make="voice">
      <Words kind="voice" said={said} wordless={wordless} onSay={onSay} field={field} />
      <div style={EDIT_TIGHT_STACK_STYLE} role="group" aria-label={words.how}>
        <Text as="span" variant="label">{words.how}</Text>
        <div style={{ ...EDIT_ROW_STYLE, flexWrap: 'wrap' }}>
          {WAYS.map((way) => <button key={way} type="button" className="ui-focus-ring" style={FILM_CHIP_STYLE} onClick={() => say(way)}>{words.ways[way]}</button>)}
        </div>
        <Text variant="bodySm">{words.howAbout}</Text>
      </div>
      <div style={EDIT_TIGHT_STACK_STYLE} role="group" aria-label={words.who}>
        <Text as="span" variant="label">{words.who}</Text>
        <ul style={PICK_STOCK_STYLE}>
          {EDIT_VOICES.map(({ name }) => {
            const chosen = name === speaker;
            return (
              <li key={name} style={EDIT_ROW_STYLE}>
                <ListenButton name={name} playing={playing === name} onPress={() => void listen(name)} />
                <button
                  type="button"
                  className="ui-focus-ring"
                  aria-pressed={chosen}
                  data-edit-voice={name}
                  style={{ ...PICK_SOUND_STYLE, padding: '0.375rem 1rem', justifyContent: 'space-between', borderColor: chosen ? 'var(--ui-primary)' : 'transparent' }}
                  onClick={() => onSpeaker(name)}
                >
                  <span className="min-w-0">
                    <Text as="span" variant="label" className="block">{name}</Text>
                    <Text as="span" variant="bodySm" className="block">{words.voices[name]}</Text>
                  </span>
                  {chosen ? <Check className="h-4 w-4 shrink-0 text-[var(--ui-primary)]" aria-hidden /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

export function EffectForm(props: WordsProps) {
  return (
    <div style={EDIT_TIGHT_STACK_STYLE} data-edit-make="effect">
      <Words kind="effect" {...props} />
      <Text variant="bodySm">{words.effectAbout}</Text>
    </div>
  );
}

/** Asks again about a sound that nobody answered. What came of one asked for in another place than `place` is said, since it has none to stand in. */
async function checkSound(making: EditMaking, place: SoundPlace | null): Promise<boolean> {
  const placed = await making.again();
  const left = making.getState().trouble;
  if (!placed && left && left.why !== 'unsure' && !(place && left.place.insteadOf === place.insteadOf)) {
    pushToast({ tone: 'error', message: 'message' in left && left.message ? left.message : words.trouble.notStarted });
    making.forget();
  }
  return placed;
}

/** A sound that may be on its way already, said on the page itself: after the page was loaded again no dialog is open to say it. */
export function UnansweredSound() {
  const { making } = useEditRoom();
  const state = useEditMaking();
  return state.trouble?.why === 'unsure' ? (
    <div style={FILM_CARD_STYLE} role="alert" data-edit-unanswered="sound">
      <Text variant="bodySm">{words.trouble.unsure}</Text>
      <AskAgain state={state} onCheck={() => void checkSound(making, null)} onLeave={making.leave} />
    </div>
  ) : null;
}

/** What it costs, the press for it, and what stands in its way: always in sight under the form. */
export function MakeFoot({ ask, place, onWordless, onMade }: { ask: EditSoundAsk; place: SoundPlace; onWordless: () => void; onMade: () => void }) {
  const { making } = useEditRoom();
  const { credits: balance } = useAuth();
  const state = useEditMaking();
  const { starting, trouble, prices } = state;
  useEffect(() => {
    making.readPrices();
    making.forget();
  }, [making]);
  const cost = prices && prices !== 'failed' ? editSoundCost(prices, ask) : null;
  const busy = starting !== null;
  // A start with no answer is settled before anything else is sent, whichever sound is being asked for now.
  const here = trouble && (trouble.why === 'unsure' || trouble.place.insteadOf === place.insteadOf) ? trouble : null;

  const start = async () => {
    if (cost === null) return;
    if (ask.words.trim() === '') {
      onWordless();
      return;
    }
    if (await making.make(place, ask, cost)) onMade();
    else if (making.getState().trouble?.why === 'price') making.readPrices(true);
  };
  const check = async () => {
    const asked = making.getState().trouble?.place;
    const placed = await checkSound(making, place);
    if (placed && asked?.insteadOf === place.insteadOf) onMade();
  };

  if (here?.why === 'unsure') {
    return (
      <>
        <div className="min-w-0 flex-1" role="alert" data-edit-unanswered="sound"><Text variant="bodySm">{words.trouble.unsure}</Text></div>
        <AskAgain state={state} onCheck={() => void check()} onLeave={making.leave} />
      </>
    );
  }
  if (prices === 'failed') {
    return (
      <>
        <div className="min-w-0 flex-1" role="alert"><Text variant="bodySm">{paid.noPrice}</Text></div>
        <Button variant="secondary" onClick={() => making.readPrices()}>{paid.askAgain}</Button>
      </>
    );
  }
  const short = cost !== null && balance !== null && balance < cost;
  const topUp = short || here?.why === 'credits';
  return (
    <>
      <div className="min-w-0 flex-1">
        {here ? <EditTrouble>{here.why === 'room' ? VIDEO_EDIT_WORDS.refused[here.refusal] : here.why === 'price' ? paid.trouble.priced : here.message}</EditTrouble>
          : <Text variant="bodySm">{short ? paid.short(cost, balance) : paid.back}</Text>}
      </div>
      {topUp ? <Button variant={short ? 'primary' : 'secondary'} onClick={() => openCreditTopUp(cost !== null && balance !== null ? { cost, balance } : null)}>{paid.topUp}</Button> : null}
      {short ? null : (
        <Button variant="primary" pending={busy} disabled={cost === null} onClick={() => void start()}>
          {busy ? paid.sending : cost === null ? paid.asking : ask.kind === 'voice' ? words.speak(cost) : words.make(cost)}
        </Button>
      )}
    </>
  );
}

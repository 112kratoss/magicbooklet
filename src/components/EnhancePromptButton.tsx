'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Sparkles, Loader2, AlertCircle, Undo2, ChevronDown } from 'lucide-react';
import {
    ENHANCE_WRITER_OPTIONS,
    FAST_ENHANCE_WRITER,
    enhanceButtonWords,
    enhanceWriterPriceLabel,
    readEnhanceWriterChoice,
    type EnhanceWriterId,
} from '../../ugc-mobile/lib/enhance-writers/enhance-writers';
import type { EnhancerContext, Medium, PromptEnhancementLevel } from '@/lib/prompt-enhancer';
import {
    PROMPT_ENHANCE_FAILED_MESSAGE,
    PromptEnhancementError,
    type PromptEnhancementResult,
    requestPromptEnhancement,
} from '@/components/enhancePromptClient';
import { useAuth } from '@/components/AuthProvider';
import { SegmentedControl } from '@/components/DesignSystem';
import { useUnmountSignal } from '@/lib/use-unmount-signal';
import { useFieldValueBeforeHydration } from '@/lib/use-field-value-before-hydration';

/**
 * Where this browser keeps the writer last chosen beside Enhance. Each press still shows its price
 * on the button, so an Advanced choice kept from an earlier visit is never a hidden charge.
 */
export const ENHANCE_WRITER_STORAGE_KEY = 'magicbooklet.enhanceWriter';

// Enhance's faces, shared by both variants so the creators never show two Enhances:
// ready, and waiting for a prompt; then its price beside the word.
const ENHANCE_READY_CLASS = 'border border-brand-coral/30 bg-brand-coral/10 text-[#ffb09c] hover:border-brand-coral/50 hover:bg-brand-coral/15 active:scale-[0.97]';
const ENHANCE_IDLE_CLASS = 'bg-zinc-900/30 text-zinc-600 border border-white/5 cursor-not-allowed';
const PRICE_READY_CLASS = 'bg-black/25 text-[#ffc1b2]';
const PRICE_IDLE_CLASS = 'bg-zinc-800 text-zinc-600';

/**
 * After this long, a press says it is still being written: a long video brief takes the writer a
 * minute or more, which a spinner alone would leave looking stuck.
 */
export const ENHANCE_LONG_WAIT_NOTE_AFTER_MS = 15_000;
export const ENHANCE_LONG_WAIT_NOTE = 'Still writing. A long brief can take a minute or two.';
// The level, in the app's words: Full rewrites with the model's craft, Light keeps the creator's.
const ENHANCEMENT_LEVEL_OPTIONS = [
    { value: 'cinematic', label: 'Full' },
    { value: 'faithful', label: 'Light' },
] as const;

// What each level does, drawn under the toggle for the choice a mouse rests on or the keyboard is on
// (owner, 2026-12-20: "show the difference when the mouse hover over them"). Light is an
// instruction to the writer, so it stays close to the creator's words rather than keeping every one.
export const LEVEL_HINT_DELAY_MS = 300;
export const ENHANCEMENT_LEVEL_HINTS: Record<PromptEnhancementLevel, string> = {
    cinematic: 'Rewrites your whole prompt the way this model works best, adding the detail it needs.',
    faithful: 'Stays close to your words: fixes what’s unclear and fills in what’s missing, like camera, light or sound.',
};

interface EnhancePromptButtonProps {
    prompt: string;
    onEnhanced: (enhancedPrompt: string, result?: PromptEnhancementResult) => void;
    onCreditsUpdate: (remainingCredits: number) => void;
    onResult?: (result: PromptEnhancementResult) => void;
    medium: Medium;
    selectedModel: string;
    context?: EnhancerContext;
    /**
     * Optional async context builder that runs right before the request — used
     * to upload attached frames so the enhancer can see them. Falls back to
     * `context` when it resolves to undefined or throws.
     */
    prepareContext?: () => Promise<EnhancerContext | undefined>;
    disabled?: boolean;
    label?: string;
    helperText?: string;
    showWarnings?: boolean;
    /** Hide the Full/Light level toggle (e.g. append-only element mode). */
    showLevelToggle?: boolean;
    /**
     * `toolbar` draws Enhance as a tile, as the app's composer does, with the level
     * and Undo on a row under it; `inline` (the default) keeps them all on one line.
     */
    variant?: 'inline' | 'toolbar';
    /** A tile drawn before Enhance in the toolbar's row: the creators' Templates. */
    leading?: ReactNode;
    /**
     * Signed out: Enhance spends credits, so a press asks for an account
     * through this instead of sending the prompt.
     */
    onRequireAccount?: () => void;
    /**
     * The account whose form this is (the creators' `formAccount`): a press goes out only under its
     * session. Left out, the account the page has signed in (the workflow editor's), and with none,
     * the one its first ask finds.
     */
    account?: string | null;
}

// Full and Light, and under their row the line of the one a mouse rests on or the keyboard is on,
// that one alone (owner, 2026-12-20: "give only full's details when its over full not light"). A
// mouse opens it after a beat, so one passing over doesn't flash it; once it is open, moving to the
// other choice changes it at once. It goes the moment the mouse or the focus leaves, or on Escape,
// and lets the pointer through to the Inputs under it. A touch has no hover, so on a phone it stays
// shut; each choice is read with its line by a screen reader. Its own component, so a toggle the
// creator page hides (a prompt naming an @reference) takes an open card with it.
function EnhancementLevelToggle({
    level,
    onChange,
}: {
    level: PromptEnhancementLevel;
    onChange: (level: PromptEnhancementLevel) => void;
}) {
    const hintId = useId();
    // The choice the card describes, and whether it shows: it keeps its choice while it fades out,
    // so the words don't go before the card does.
    const [hint, setHint] = useState<{ level: PromptEnhancementLevel; open: boolean }>({ level: 'cinematic', open: false });
    const openTimerRef = useRef<number | undefined>(undefined);

    useEffect(() => {
        if (!hint.open) return;
        // Escape puts it away without moving the mouse or the focus.
        const putAwayOnEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setHint((shown) => ({ ...shown, open: false }));
        };
        document.addEventListener('keydown', putAwayOnEscape);
        return () => document.removeEventListener('keydown', putAwayOnEscape);
    }, [hint.open]);

    // The level a pointer or the focus is on: the choice under it, named by the line that describes it.
    const levelAt = (target: EventTarget): PromptEnhancementLevel | undefined => {
        const describedBy = target instanceof Element ? target.closest('[role="radio"]')?.getAttribute('aria-describedby') : null;
        return ENHANCEMENT_LEVEL_OPTIONS.find((option) => describedBy === `${hintId}-${option.value}`)?.value;
    };
    const show = (shownLevel: PromptEnhancementLevel) => {
        window.clearTimeout(openTimerRef.current);
        setHint({ level: shownLevel, open: true });
    };
    const putAway = () => {
        window.clearTimeout(openTimerRef.current);
        setHint((shown) => (shown.open ? { ...shown, open: false } : shown));
    };

    return (
        <div
            onPointerOver={(event) => {
                const hovered = levelAt(event.target);
                if (!hovered || event.pointerType === 'touch') return;
                if (hint.open) {
                    show(hovered);
                    return;
                }
                window.clearTimeout(openTimerRef.current);
                openTimerRef.current = window.setTimeout(() => show(hovered), LEVEL_HINT_DELAY_MS);
            }}
            onPointerLeave={putAway}
            onFocus={(event) => {
                const focused = levelAt(event.target);
                if (focused && event.target instanceof Element && event.target.matches(':focus-visible')) show(focused);
            }}
            onBlur={(event) => {
                if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) putAway();
            }}
        >
            <SegmentedControl
                fill={false}
                size="compact"
                ariaLabel="Enhancement level"
                options={ENHANCEMENT_LEVEL_OPTIONS.map((option) => ({ ...option, describedBy: `${hintId}-${option.value}` }))}
                value={level}
                onChange={onChange}
            />
            <div
                className={`pointer-events-none absolute left-0 top-full z-[90] mt-2 w-max max-w-full rounded-3xl border border-white/10 bg-[var(--ui-surface-1)] px-4 py-3 shadow-[var(--ui-shadow-panel)] transition duration-150 ease-out ${hint.open ? 'visible opacity-100' : 'invisible opacity-0'}`}
            >
                {ENHANCEMENT_LEVEL_OPTIONS.map((option) => (
                    <p key={option.value} hidden={option.value !== hint.level} className="text-xs leading-5 text-zinc-400">
                        <span className="font-semibold text-zinc-100">{option.label}</span>{' '}
                        <span id={`${hintId}-${option.value}`}>{ENHANCEMENT_LEVEL_HINTS[option.value]}</span>
                    </p>
                ))}
            </div>
        </div>
    );
}

export default function EnhancePromptButton({
    prompt,
    onEnhanced,
    onCreditsUpdate,
    onResult,
    medium,
    selectedModel,
    context,
    prepareContext,
    disabled = false,
    label = 'Enhance',
    helperText,
    showWarnings = true,
    showLevelToggle = true,
    variant = 'inline',
    leading,
    onRequireAccount,
    account,
}: EnhancePromptButtonProps) {
    const [isEnhancing, setIsEnhancing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [warnings, setWarnings] = useState<PromptEnhancementResult['warnings']>(undefined);
    const [level, setLevel] = useState<PromptEnhancementLevel>('cinematic');
    const [undoState, setUndoState] = useState<{ previous: string; enhanced: string } | null>(null);
    // Who writes the next press (ugc-mobile/lib/enhance-writers/). Read from storage after the first
    // draw, so the server's HTML and the first draw agree.
    const [writer, setWriter] = useState<EnhanceWriterId>(FAST_ENHANCE_WRITER);
    useEffect(() => {
        try {
            setWriter(readEnhanceWriterChoice(window.localStorage.getItem(ENHANCE_WRITER_STORAGE_KEY)));
        } catch {
            // Storage refused (a private window): Fast, chosen again on each visit.
        }
    }, []);
    const chooseWriter = (next: EnhanceWriterId) => {
        setWriter(next);
        try {
            window.localStorage.setItem(ENHANCE_WRITER_STORAGE_KEY, next);
        } catch {
            // Kept for this page only.
        }
    };
    // A writer picked before the page's script ran is the page's choice, not lost to the next draw.
    const writerFieldRef = useRef<HTMLSelectElement>(null);
    useFieldValueBeforeHydration(writerFieldRef, {
        drawn: FAST_ENHANCE_WRITER,
        onValue: (value) => chooseWriter(readEnhanceWriterChoice(value)),
    });
    // An Advanced press Fast finished: which model could not answer, and the credits given back.
    const [fellBackNote, setFellBackNote] = useState<string | null>(null);
    // An answer that came back after the prompt was typed over, kept beside the words it found there.
    const [offer, setOffer] = useState<{ result: PromptEnhancementResult; kept: string } | null>(null);
    const loadingLabel = label === 'Polish' ? 'Polishing...' : 'Enhancing...';
    // Whether the press has been out long enough to say it is still being written.
    const [longWait, setLongWait] = useState(false);
    useEffect(() => {
        if (!isEnhancing) {
            setLongWait(false);
            return;
        }
        const timeoutId = window.setTimeout(() => setLongWait(true), ENHANCE_LONG_WAIT_NOTE_AFTER_MS);
        return () => window.clearTimeout(timeoutId);
    }, [isEnhancing]);
    // The prompt and the parent's callbacks as they are now. The box stays open while
    // the enhancer works, so an answer is applied only to the words it was asked about,
    // and through the newest callback: the one drawn at the press would write a shot
    // list as it stood then, over edits made to the other shots during the wait.
    const latest = useRef({ prompt, onEnhanced, onResult, onCreditsUpdate });
    useLayoutEffect(() => {
        latest.current = { prompt, onEnhanced, onResult, onCreditsUpdate };
    });
    // A button gone with its shot, its node or its owner's form has no words for a late answer to
    // go in, and its last callbacks would still write back the shot list as it stood then, or set
    // the balance an earlier account's answer brings. Its press asks no more once it has gone.
    const unmountSignal = useUnmountSignal();
    const { session } = useAuth();
    const pressAccount = account ?? session?.user?.id ?? null;

    const canEnhance = prompt.trim().length > 0 && !isEnhancing && !disabled;
    // The undo chip only makes sense while the textbox still holds the enhancement.
    const canUndo = undoState !== null && undoState.enhanced === prompt && !isEnhancing;
    // The offer stands while the words it found stand: written on or over, they are no longer what it was offered beside.
    const canUseOffer = offer !== null && offer.kept === prompt && offer.result.enhancedPrompt !== prompt && !isEnhancing;

    const applyEnhancement = (result: PromptEnhancementResult, previous: string) => {
        setUndoState({ previous, enhanced: result.enhancedPrompt });
        latest.current.onEnhanced(result.enhancedPrompt, result);
        latest.current.onResult?.(result);
        setWarnings(result.warnings?.filter((warning) => warning.severity !== 'blocking'));
        setFellBackNote(result.fellBackNote ?? null);
    };

    // A press that ends after its button has gone may still have been paid for, or refunded. The
    // balance it brings is the pressing account's, which need not hold the session any more, so
    // whoever does reads their own (a plain event, unlike the figure `updateCredits` sends). No ask
    // goes with it, so it can charge nothing.
    const readBalanceAgain = () => {
        window.dispatchEvent(new Event('credits_updated'));
    };

    const handleEnhance = async () => {
        if (!canEnhance) return;
        if (onRequireAccount) {
            onRequireAccount();
            return;
        }

        const sentPrompt = prompt;
        const gone = unmountSignal.current;
        setIsEnhancing(true);
        setError(null);
        setWarnings(undefined);
        setOffer(null);
        setFellBackNote(null);

        try {
            let requestContext = context;
            if (prepareContext) {
                try {
                    requestContext = (await prepareContext()) ?? context;
                } catch {
                    requestContext = context;
                }
                // Gone while its frames went up: its answer would have nowhere to go, so nothing is paid for.
                if (gone.aborted) return;
            }

            const result = await requestPromptEnhancement({
                medium,
                selectedModel,
                prompt: sentPrompt,
                context: { ...requestContext, enhancementLevel: level },
                writer,
            }, {
                account: pressAccount,
                signal: gone,
                // The balance after the hold, shown while the prompt is written (max review of PR 1133).
                onBalance: (remainingCredits) => {
                    if (!gone.aborted) latest.current.onCreditsUpdate(remainingCredits);
                },
            });

            if (gone.aborted) {
                readBalanceAgain();
                return;
            }
            if (result.remainingCredits !== undefined) {
                latest.current.onCreditsUpdate(result.remainingCredits);
            }
            const current = latest.current.prompt;
            if (current === sentPrompt) {
                applyEnhancement(result, sentPrompt);
            } else {
                setOffer({ result, kept: current });
            }
        } catch (err) {
            if (gone.aborted) {
                readBalanceAgain();
                // Left running on the server: its charge or refund lands later, so read once more then.
                if (err instanceof PromptEnhancementError && err.settlesBy !== undefined) {
                    window.setTimeout(readBalanceAgain, Math.max(0, err.settlesBy - Date.now()));
                }
                return;
            }
            console.error('Enhance prompt error:', err);
            if (err instanceof PromptEnhancementError) {
                if (err.remainingCredits !== undefined) {
                    latest.current.onCreditsUpdate(err.remainingCredits);
                }
                // Given up on while the server may still be working on it: its charge or refund
                // lands later, so the balance is read once more then, as for a press whose button went.
                if (err.settlesBy !== undefined) {
                    window.setTimeout(readBalanceAgain, Math.max(0, err.settlesBy - Date.now()));
                }
                setError(err.message);
            } else {
                setError(PROMPT_ENHANCE_FAILED_MESSAGE);
            }
        } finally {
            setIsEnhancing(false);
        }
    };

    // Undo then goes back to the words typed meanwhile, not to the ones sent.
    const handleUseOffer = () => {
        if (!canUseOffer || !offer) return;
        applyEnhancement(offer.result, prompt);
        setOffer(null);
    };

    const handleUndo = () => {
        if (!canUndo || !undoState) return;
        onEnhanced(undoState.previous);
        setUndoState(null);
        setWarnings(undefined);
    };

    useEffect(() => {
        if (!error) return;

        const timeoutId = window.setTimeout(() => setError(null), 5000);
        return () => window.clearTimeout(timeoutId);
    }, [error]);

    const isToolbar = variant === 'toolbar';
    // The service debits by the same list, so the price on the button is the charge.
    const priceLabel = enhanceWriterPriceLabel(writer);
    // The button names who writes the press, "Enhance · Fast", as the app's does, so the picker
    // beside it reads as the writer (owner, 2026-12-20: "in the text here say, enhance, fast 2 credits").
    const buttonWords = isEnhancing ? loadingLabel : enhanceButtonWords(label, writer);
    // The price as a phrase of its own: the two spans can run together ("Enhance2 credits").
    const enhanceLabel = `${buttonWords}, ${priceLabel}`;

    // Who writes it, beside Full and Light, which say how much it rewrites. A native select: the
    // browser's own list, keyboard and screen-reader reading, with each writer's price in it.
    const writerPicker = (
        <label className="relative flex min-h-9 items-center">
            <span className="sr-only">Enhance writer</span>
            <select
                ref={writerFieldRef}
                value={writer}
                onChange={(event) => chooseWriter(readEnhanceWriterChoice(event.target.value))}
                disabled={isEnhancing}
                title="Who writes your Enhance"
                className="ui-focus-ring min-h-9 cursor-pointer appearance-none rounded-full border border-white/10 bg-zinc-900/40 py-1.5 pl-3 pr-7 text-xs font-medium text-zinc-300 transition-colors hover:border-white/20 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-60"
            >
                {ENHANCE_WRITER_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                        {`${option.label} · ${enhanceWriterPriceLabel(option.id)}`}
                    </option>
                ))}
            </select>
            <ChevronDown aria-hidden className="pointer-events-none absolute right-2.5 h-3 w-3 text-zinc-500" />
        </label>
    );

    const levelToggle = showLevelToggle ? <EnhancementLevelToggle level={level} onChange={setLevel} /> : null;

    const undoButton = canUndo ? (
        <button
            type="button"
            onClick={handleUndo}
            className="flex min-h-9 items-center gap-1 rounded-full border border-white/10 bg-zinc-900/40 font-medium text-zinc-400 transition-colors hover:border-white/20 hover:text-zinc-200 px-3 text-xs"
        >
            <Undo2 className="w-3 h-3" />
            <span>Undo</span>
        </button>
    ) : null;

    const offerButton = canUseOffer ? (
        <button
            type="button"
            onClick={handleUseOffer}
            className="flex min-h-9 items-center gap-1 rounded-full border border-brand-coral/30 bg-brand-coral/10 font-medium text-[#ffb09c] transition-colors hover:border-brand-coral/50 hover:bg-brand-coral/15 px-3 text-xs"
        >
            <Sparkles className="w-3 h-3" />
            <span>Use enhanced</span>
        </button>
    ) : null;

    const notes = (
        <>
            {isEnhancing && longWait && (
                <p className="px-1 text-xs text-zinc-500" role="status">{ENHANCE_LONG_WAIT_NOTE}</p>
            )}

            {!isEnhancing && fellBackNote && (
                <p className="px-1 text-xs text-zinc-500" role="status">{fellBackNote}</p>
            )}

            {canUseOffer && (
                <p className="px-1 text-xs text-zinc-500" role="status">Your edits were kept.</p>
            )}

            {!error && helperText && (
                <p className="px-1 text-xs text-zinc-500">{helperText}</p>
            )}

            {showWarnings && !error && warnings && warnings.length > 0 && (
                <div className="rounded-2xl border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                    <p className="font-semibold">Prompt quality notes</p>
                    <ul className="mt-1 space-y-1">
                        {warnings.slice(0, 3).map((warning) => (
                            <li key={warning.code}>{warning.message}</li>
                        ))}
                    </ul>
                </div>
            )}

            {error && (
                <div className="flex items-center gap-1.5 px-3 py-1.5 bg-red-500/10 border border-red-500/20 rounded-2xl animate-in fade-in slide-in-from-top-1 duration-200">
                    <AlertCircle className="w-3 h-3 text-red-400 shrink-0" />
                    <span className="text-xs text-red-400">{error}</span>
                </div>
            )}
        </>
    );

    if (isToolbar) {
        return (
            <div className="flex flex-col gap-2">
                {/* The tile takes its own width and Enhance the rest, which an Advanced writer's name needs. */}
                <div className="flex gap-2">
                    {leading}
                    <button
                        type="button"
                        onClick={handleEnhance}
                        disabled={!canEnhance}
                        aria-label={enhanceLabel}
                        className={`ui-focus-ring flex min-h-12 min-w-0 flex-1 flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-full px-3 py-1.5 text-sm font-semibold transition-[background-color,border-color,transform] duration-150 ${
                            canEnhance ? ENHANCE_READY_CLASS : ENHANCE_IDLE_CLASS
                        }`}
                    >
                        <span className="flex items-center gap-2">
                            {isEnhancing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                            {buttonWords}
                        </span>
                        {/* The price keeps to one line: where the tile is too narrow for both it takes the next. */}
                        {isEnhancing ? null : (
                            <span className={`whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] ${canEnhance ? PRICE_READY_CLASS : PRICE_IDLE_CLASS}`}>
                                {priceLabel}
                            </span>
                        )}
                    </button>
                </div>
                <div className="relative flex flex-wrap items-center gap-2">
                    {levelToggle}
                    {writerPicker}
                    {undoButton}
                    {offerButton}
                </div>
                {notes}
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-1.5 mb-2">
            {/* One height for the row, the level control's 36px, and it wraps where a shot card is narrow. */}
            <div className="relative flex flex-wrap items-center gap-2">
                <button
                    onClick={handleEnhance}
                    disabled={!canEnhance}
                    aria-label={enhanceLabel}
                    className={`group flex min-h-9 items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all duration-300 ${
                        canEnhance ? ENHANCE_READY_CLASS : ENHANCE_IDLE_CLASS
                    }`}
                >
                    {isEnhancing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                        <Sparkles className={`w-3.5 h-3.5 transition-all ${canEnhance ? 'group-hover:scale-110' : ''}`} />
                    )}
                    <span>{buttonWords}</span>
                    <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${canEnhance ? PRICE_READY_CLASS : PRICE_IDLE_CLASS}`}>
                        {priceLabel}
                    </span>
                </button>

                {levelToggle}

                {writerPicker}

                {undoButton}

                {offerButton}
            </div>

            {notes}
        </div>
    );
}

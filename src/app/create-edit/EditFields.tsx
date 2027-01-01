'use client';

import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, X, type LucideIcon } from 'lucide-react';

import { SegmentedControl, Text } from '@/components/DesignSystem';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';

import { EDIT_BETWEEN_STYLE, EDIT_FIELD_STYLE, EDIT_SMALL_ICON_STYLE, EDIT_STACK_STYLE, EDIT_SWITCH_KNOB_STYLE, EDIT_SWITCH_STYLE, EDIT_TIGHT_STACK_STYLE } from './edit-styles';

export const percent = (value: number) => `${Math.round(value * 100)}%`;
export const signed = (value: number) => (value > 0 ? `+${Math.round(value)}` : `${Math.round(value)}`);
export const times = (value: number) => `${Math.round(value * 100) / 100}×`;
export const optionsOf = <T extends string>(values: readonly T[], names: Record<T, string>) => values.map((value) => ({ value, label: names[value] }));

/** For a button of the panel that takes itself away as it is pressed: whoever pressed it with a key is still in the panel, and does not begin again at the top of the page. */
export const stayInPanel = (): void => void requestAnimationFrame(() => {
  if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-edit-side]')?.focus({ preventScroll: true });
});

/** What the panel is about. `onClose`: chooses nothing, so the panel is about the whole film again. */
export function PanelTitle({ title, about, onClose }: { title: string; about?: string; onClose?: () => void }) {
  return (
    <div style={EDIT_BETWEEN_STYLE}>
      <Text as="h2" variant="cardTitle" className="min-w-0 flex-1">{title}</Text>
      {about ? <Text as="span" variant="bodySm">{about}</Text> : null}
      {onClose ? (
        <EditIconButton
          icon={X}
          label={VIDEO_EDIT_WORDS.panel.close}
          small
          onClick={() => {
            onClose();
            stayInPanel();
          }}
        />
      ) : null}
    </div>
  );
}

/** Work that takes a while, one piece at a time: the button that began it says so. It ends where it was asked for, whatever is chosen meanwhile. */
export function useEditWork<Name extends string>(): { busy: Name | null; run: (name: Name, work: () => Promise<void>, failed: () => void) => void } {
  const [busy, setBusy] = useState<Name | null>(null);
  const going = useRef(false);
  const run = useCallback((name: Name, work: () => Promise<void>, failed: () => void) => {
    if (going.current) return;
    going.current = true;
    setBusy(name);
    void work().catch(failed).finally(() => {
      going.current = false;
      setBusy(null);
    });
  }, []);
  return { busy, run };
}

/** The design system's icon button, for one that can be off, pressed in, or in a narrow place. */
export function EditIconButton({ icon: Icon, label, onClick, disabled = false, pressed, small = false }: { icon: LucideIcon; label: string; onClick: () => void; disabled?: boolean; pressed?: boolean; small?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className="ui-icon-button ui-focus-ring shrink-0"
      style={{ ...(small ? EDIT_SMALL_ICON_STYLE : {}), ...(disabled ? { opacity: 0.4, cursor: 'default' } : pressed ? { color: 'var(--ui-primary)' } : {}) }}
    >
      <Icon className="h-4 w-4" aria-hidden />
    </button>
  );
}

/** A slider with its value beside its name. Moved, it says each value; let go, that it is done. */
export function EditSlider({ label, value, min, max, step, show, onChange, onDone, disabled = false }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** The value as it is read: "1.5×". */
  show: (value: number) => string;
  onChange: (value: number) => void;
  onDone: () => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div style={EDIT_TIGHT_STACK_STYLE}>
      <div style={EDIT_BETWEEN_STYLE}>
        <label htmlFor={id}>
          <Text as="span" variant="bodySm">{label}</Text>
        </label>
        <Text as="span" variant="bodySm" className="text-[var(--ui-text-primary)]">
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>{show(value)}</span>
        </Text>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={show(value)}
        className="ui-focus-ring w-full"
        style={{ accentColor: 'var(--ui-primary)', height: '1.5rem', opacity: disabled ? 0.45 : 1 }}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
        onPointerUp={onDone}
        onKeyUp={onDone}
        onBlur={onDone}
      />
    </div>
  );
}

/** What went wrong, said where it was pressed. */
export function EditTrouble({ children }: { children: ReactNode }) {
  return <p role="alert" style={{ color: 'var(--ui-accent-danger)', fontSize: '0.875rem', lineHeight: '1.375rem' }}>{children}</p>;
}

/** On or off, with what it means under it. */
export function EditSwitch({ label, about, value, onChange }: { label: string; about?: string; value: boolean; onChange: (value: boolean) => void }) {
  const id = useId();
  return (
    <div style={{ ...EDIT_BETWEEN_STYLE, minHeight: '2.25rem' }}>
      {/* All that is written beside it turns it as well: the switch alone is a small thing to hit. */}
      <label htmlFor={`${id}-switch`} className="min-w-0 flex-1 cursor-pointer">
        <span id={id}><Text as="span" variant="bodySm" className="text-[var(--ui-text-primary)]">{label}</Text></span>
        {about ? <Text as="span" variant="bodySm" className="block">{about}</Text> : null}
      </label>
      <button id={`${id}-switch`} type="button" role="switch" aria-checked={value} aria-labelledby={id} className="ui-focus-ring shrink-0" style={{ ...EDIT_SWITCH_STYLE, backgroundColor: value ? 'var(--ui-primary)' : 'var(--ui-surface-inset)' }} onClick={() => onChange(!value)}>
        <span aria-hidden style={{ ...EDIT_SWITCH_KNOB_STYLE, transform: value ? 'translateX(18px)' : undefined }} />
      </button>
    </div>
  );
}

/** One of a few, as buttons in a line. */
export function EditChoice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<{ value: T; label: string }>; onChange: (value: T) => void }) {
  return (
    <div style={EDIT_TIGHT_STACK_STYLE}>
      <Text as="span" variant="bodySm">{label}</Text>
      <SegmentedControl<T> options={options} value={value} onChange={onChange} ariaLabel={label} size="compact" />
    </div>
  );
}

/** One of many, in a list that opens. */
export function EditSelect<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<{ value: T; label: string }>; onChange: (value: T) => void }) {
  const id = useId();
  return (
    <div style={EDIT_TIGHT_STACK_STYLE}>
      <label htmlFor={id}>
        <Text as="span" variant="bodySm">{label}</Text>
      </label>
      <select id={id} value={value} className="ui-focus-ring" style={EDIT_FIELD_STYLE} onChange={(event) => onChange(event.currentTarget.value as T)}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  );
}

export function EditColour({ label, value, onChange, onDone }: { label: string; value: string; onChange: (value: string) => void; onDone: () => void }) {
  const id = useId();
  return (
    <div style={EDIT_BETWEEN_STYLE}>
      <label htmlFor={id}>
        <Text as="span" variant="bodySm">{label}</Text>
      </label>
      <input
        id={id}
        type="color"
        value={value}
        className="ui-focus-ring"
        style={{ width: '3.5rem', height: '2.75rem', padding: '4px', borderRadius: 'var(--ui-radius-md)', border: '1px solid var(--ui-border-default)', backgroundColor: 'var(--ui-surface-inset)', cursor: 'pointer' }}
        onChange={(event) => onChange(event.currentTarget.value.toLowerCase())}
        onBlur={onDone}
      />
    </div>
  );
}

/** A number of seconds, typed. Written when the field is left or Enter is pressed. */
export function EditSeconds({ label, value, onCommit }: { label: string; value: number; onCommit: (value: number) => void }) {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const shown = String(Math.round(value * 100) / 100);
  const commit = () => {
    if (typed === null) return;
    const next = Number(typed.replace(',', '.'));
    setTyped(null);
    if (typed.trim() !== '' && Number.isFinite(next) && typed !== shown) onCommit(next);
  };
  return (
    <div style={{ ...EDIT_TIGHT_STACK_STYLE, gap: '0.25rem' }}>
      <label htmlFor={id}>
        <Text as="span" variant="bodySm">{label}</Text>
      </label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={typed ?? shown}
        className="ui-focus-ring"
        style={{ ...EDIT_FIELD_STYLE, fontVariantNumeric: 'tabular-nums' }}
        onChange={(event) => setTyped(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') setTyped(null);
        }}
      />
    </div>
  );
}

/** A part of the panel that opens and closes, and says so. */
export function EditSection({ title, open: first = false, children }: { title: string; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(first);
  const id = useId();
  return (
    <div style={{ borderTop: '1px solid var(--ui-border-subtle)' }}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        className="ui-focus-ring w-full"
        style={{ ...EDIT_BETWEEN_STYLE, height: '3rem', color: 'var(--ui-text-primary)' }}
        onClick={() => setOpen(!open)}
      >
        <Text as="span" variant="label">{title}</Text>
        <ChevronDown className="h-4 w-4" aria-hidden style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform var(--ui-duration-fast) var(--ui-ease-standard)' }} />
      </button>
      <div id={id} hidden={!open}>
        {open ? <div style={{ ...EDIT_STACK_STYLE, paddingBottom: '1rem' }}>{children}</div> : null}
      </div>
    </div>
  );
}

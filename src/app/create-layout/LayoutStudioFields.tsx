'use client';

import { useId, useLayoutEffect, useRef, type CSSProperties, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

import { Text } from '@/components/DesignSystem';
import { agentClipIsDrawing } from '@/lib/layout-studio-store';
import { useLayoutStudio, useLayoutStudioActions } from '@/lib/use-layout-studio';

import { STUDIO_DISABLED_STYLE, STUDIO_FIELD_STYLE, STUDIO_PRESSED_STYLE, STUDIO_TEXT_AREA_STYLE } from './layout-studio-styles';

/** A label over what it names. `children` is given the id the label points at. */
export function StudioField({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id}>
        <Text as="span" variant="label" className="text-[var(--ui-text-secondary)]">
          {label}
        </Text>
      </label>
      {children(id)}
    </div>
  );
}

/**
 * For a field that is written to the layout when it is left. While an agent's clip is drawn no
 * edit goes through, so it takes no typing: what was typed would be turned down as it is left, and
 * gone. It keeps its place and its focus, which a disabled field would lose.
 */
export function useHeldField(): { readOnly: boolean; style: CSSProperties } {
  const readOnly = useLayoutStudio(agentClipIsDrawing);
  return { readOnly, style: readOnly ? { ...STUDIO_FIELD_STYLE, ...STUDIO_DISABLED_STYLE } : STUDIO_FIELD_STYLE };
}

/**
 * A number that is written to the layout when the field is left or Enter is pressed, not on every
 * keystroke: "1" on the way to "12" is not a place to put anyone. An undo, or an edit made in
 * another field, puts the new number in it, unless something is being typed there. It is the same
 * field all along: a new one in its place would lose the focus that Tab was bringing it.
 */
export function StudioNumberField({
  label,
  value,
  min,
  max,
  step,
  onCommit,
  dataName,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onCommit: (value: number) => void;
  dataName?: string;
}) {
  const shown = String(Math.round(value * 100) / 100);
  const held = useHeldField();
  const input = useRef<HTMLInputElement>(null);
  const wrote = useRef(shown);
  useLayoutEffect(() => {
    const field = input.current;
    if (field && (field.value === wrote.current || document.activeElement !== field)) field.value = shown;
    wrote.current = shown;
  }, [shown]);
  return (
    <StudioField label={label}>
      {(id) => (
        <input
          ref={input}
          id={id}
          type="number"
          inputMode="decimal"
          defaultValue={shown}
          // The arrow keys count their steps from the least value: one that is no step of its own
          // (0.02 with steps of 0.1) would take 1 to 1.02. The layout refuses what is under it.
          min={min !== undefined && step !== undefined && Math.abs(min / step - Math.round(min / step)) > 1e-6 ? undefined : min}
          max={max}
          step={step ?? 'any'}
          className="ui-focus-ring"
          {...held}
          data-layout-studio-field={dataName}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
          onBlur={(event) => {
            const field = event.currentTarget;
            const typed = field.value.trim();
            const next = Number(typed);
            // Back to what the layout holds, which is all there is to show when the edit is turned
            // down. One that is made writes the new number.
            field.value = shown;
            if (typed !== '' && Number.isFinite(next) && typed !== shown) onCommit(next);
          }}
        />
      )}
    </StudioField>
  );
}

/** Words as a layout holds them: on one line, whatever was pasted. */
export const inOneLine = (typed: string): string => typed.replace(/\s+/gu, ' ').trim();

/** Not the Enter that accepts an input method's conversion: that one belongs to the words being typed. */
export const isEnter = (event: KeyboardEvent): boolean => event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229;

/**
 * Text that is written to the layout when the field is left or Enter is pressed. Every text of a
 * layout is one line: with `rows` it wraps in a taller field, and lines pasted into it are joined.
 * Emptied, it is taken out where it may be (`onClear`), and is what it was again where it may not.
 * Words that were turned down (`onCommit` answers false) stay in the field, to be put right.
 */
export function StudioTextField({
  label,
  value,
  max,
  rows,
  placeholder,
  onCommit,
  onClear,
  dataName,
}: {
  label: string;
  value: string;
  max: number;
  rows?: number;
  placeholder?: string;
  onCommit: (text: string) => boolean | void;
  onClear?: () => void;
  dataName: string;
}) {
  const held = useHeldField();
  return (
    <StudioField label={label}>
      {(id) => {
        const field = {
          id,
          defaultValue: value,
          maxLength: max,
          placeholder,
          className: 'ui-focus-ring',
          readOnly: held.readOnly,
          'data-layout-studio-field': dataName,
          onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
            if (!isEnter(event)) return;
            event.preventDefault();
            event.currentTarget.blur();
          },
          onBlur: (event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
            const field = event.currentTarget;
            const typed = inOneLine(field.value);
            if (typed === '' && value !== '') onClear?.();
            else if (typed !== '' && typed !== value && onCommit(typed) === false) return;
            // As a number field does: what the layout holds. An edit that was made draws a new field.
            field.value = value;
          },
        };
        // Keyed by what it shows: an undo, or words given elsewhere, puts the new ones in it.
        return rows ? (
          <textarea key={value} {...field} rows={rows} style={{ ...held.style, ...STUDIO_TEXT_AREA_STYLE }} />
        ) : (
          <input key={value} {...field} type="text" style={held.style} />
        );
      }}
    </StudioField>
  );
}

const SLIDER_STYLE = { accentColor: 'var(--ui-primary)', width: '100%' } as const;

/** A slider whose every step is drawn (`onChange` makes a live edit), and whose whole drag is one undo. */
export function StudioSlider({
  label,
  value,
  min,
  max,
  valueText,
  onChange,
  dataName,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  /** What a screen reader hears for the value. */
  valueText: string;
  onChange: (value: number) => void;
  dataName: string;
}) {
  const { controller } = useLayoutStudioActions();
  return (
    <StudioField label={label}>
      {(id) => (
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          // One unit a step, so a heading set by a drag in the view is shown as it is.
          step={1}
          value={value}
          aria-valuetext={valueText}
          className="ui-focus-ring h-12 cursor-pointer rounded-full"
          style={SLIDER_STYLE}
          data-layout-studio-field={dataName}
          onChange={(event) => onChange(Number(event.currentTarget.value))}
          // A drag let go outside the slider sends the slider no pointerup, so its end is heard
          // on the window: the next drag is then a step of its own, not more of this one.
          onPointerDown={() => {
            const end = () => {
              controller.endLive();
              window.removeEventListener('pointerup', end);
              window.removeEventListener('pointercancel', end);
            };
            window.addEventListener('pointerup', end);
            window.addEventListener('pointercancel', end);
          }}
          onPointerUp={() => controller.endLive()}
          onKeyUp={() => controller.endLive()}
          onBlur={() => controller.endLive()}
        />
      )}
    </StudioField>
  );
}

export interface StudioSelectOption {
  value: string;
  label: string;
  group?: string;
}

export function StudioSelect({
  label,
  value,
  options,
  placeholder,
  onChange,
  dataName,
}: {
  label: string;
  value: string;
  options: readonly StudioSelectOption[];
  /** A first, empty choice: "Choose". */
  placeholder?: string;
  onChange: (value: string) => void;
  dataName?: string;
}) {
  const groups = [...new Set(options.map((option) => option.group ?? ''))];
  return (
    <StudioField label={label}>
      {(id) => (
        <select
          id={id}
          value={value}
          className="ui-focus-ring"
          style={STUDIO_FIELD_STYLE}
          data-layout-studio-field={dataName}
          onChange={(event) => onChange(event.currentTarget.value)}
        >
          {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
          {groups.map((group) => {
            const members = options
              .filter((option) => (option.group ?? '') === group)
              .map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ));
            return group ? (
              <optgroup key={group} label={group}>
                {members}
              </optgroup>
            ) : (
              members
            );
          })}
        </select>
      )}
    </StudioField>
  );
}

/** The design system's icon button, with the two states its component does not take. */
export function StudioIconButton({
  label,
  icon: Icon,
  onClick,
  disabled = false,
  pressed,
  dataName,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  dataName?: string;
}) {
  return (
    <button
      type="button"
      className="ui-icon-button ui-focus-ring"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      // aria-disabled, not disabled: the button keeps the focus when the last undo empties the list.
      aria-disabled={disabled || undefined}
      style={disabled ? STUDIO_DISABLED_STYLE : pressed ? STUDIO_PRESSED_STYLE : undefined}
      data-layout-studio-action={dataName}
      onClick={() => {
        if (!disabled) onClick();
      }}
    >
      <Icon className="h-4 w-4" aria-hidden />
    </button>
  );
}

/** The design system's secondary button for a step that can run out while it has the focus: it stays where it is and does nothing, where a disabled one would drop the focus to the page. */
export function StudioStepButton({ onClick, disabled, children }: { onClick: () => void; disabled: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      className="ui-button ui-focus-ring ui-button-secondary"
      aria-disabled={disabled || undefined}
      style={disabled ? STUDIO_DISABLED_STYLE : undefined}
      onClick={() => {
        if (!disabled) onClick();
      }}
    >
      {children}
    </button>
  );
}

export function StudioSectionTitle({ children }: { children: ReactNode }) {
  return (
    <Text as="h2" variant="label" className="px-3 pb-2 pt-1">
      {children}
    </Text>
  );
}

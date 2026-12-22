'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowUp, X } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import { LAYOUT_ASSISTANT_LIMITS } from '@/lib/layout-assistant';
import { layoutAssistantExamples } from '@/lib/layout-assistant-examples';
import type { LayoutAssistantEntry, LayoutStudioAssistant } from '@/lib/layout-studio-assistant';
import { agentClipIsDrawing } from '@/lib/layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioActions } from '@/lib/use-layout-studio';

import {
  STUDIO_ASSISTANT_COMPOSER_STYLE,
  STUDIO_ASSISTANT_ENTRY_STYLE,
  STUDIO_ASSISTANT_EXAMPLE_STYLE,
  STUDIO_ASSISTANT_FIELD_STYLE,
  STUDIO_ASSISTANT_LOG_STYLE,
  STUDIO_ASSISTANT_OWN_ENTRY_STYLE,
  STUDIO_ASSISTANT_PANEL_STYLE,
  STUDIO_REFUSED_STYLE,
} from './layout-studio-styles';

const WORDS = LAYOUT_STUDIO_WORDS.assistant;

function Entry({
  entry,
  assistant,
  canUndo,
  onUndo,
  onActed,
}: {
  entry: LayoutAssistantEntry;
  assistant: LayoutStudioAssistant;
  canUndo: boolean;
  onUndo: () => void;
  /** A button of the entry was pressed and is gone with the press: the focus needs somewhere to be. */
  onActed: () => void;
}) {
  const own = entry.role === 'user';
  return (
    <li style={own ? STUDIO_ASSISTANT_OWN_ENTRY_STYLE : STUDIO_ASSISTANT_ENTRY_STYLE} data-layout-assistant-entry={entry.role} data-tone={entry.tone}>
      <Text as="p" variant="caption" className="text-[var(--ui-text-muted)]">
        {own ? WORDS.you : WORDS.it}
      </Text>
      {/* A model's words and a creator's are text, never markup: React writes them as text. */}
      <Text as="p" variant="bodySm" className="whitespace-pre-wrap break-words">
        <span style={entry.tone === 'refused' ? STUDIO_REFUSED_STYLE : undefined}>{entry.text}</span>
      </Text>
      {entry.applied ? (
        <details className="mt-1">
          <summary className="ui-focus-ring cursor-pointer">
            <Text as="span" variant="caption" className="text-[var(--ui-text-secondary)]">
              {WORDS.whatChanged(entry.applied.length)}
            </Text>
          </summary>
          <ul className="mt-1 list-disc pl-5">
            {entry.applied.map((line, index) => (
              <li key={index}>
                <Text as="span" variant="caption" className="break-words text-[var(--ui-text-secondary)]">
                  {line}
                </Text>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {entry.problems ? (
        <div className="mt-1" data-layout-assistant-problems>
          <Text as="p" variant="caption" className="text-[var(--ui-text-secondary)]">
            {WORDS.toCheck}
          </Text>
          <ul className="list-disc pl-5">
            {entry.problems.map((line, index) => (
              <li key={index}>
                <Text as="span" variant="caption" className="break-words text-[var(--ui-text-secondary)]">
                  {line}
                </Text>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {entry.credits !== undefined || (entry.undoable && canUndo) || entry.retry || entry.topUp || entry.link ? (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {entry.credits !== undefined ? (
            <Text as="span" variant="caption" className="text-[var(--ui-text-muted)]">
              {/* The design system's text takes no attribute of ours: the mark is on a span of its own. */}
              <span data-layout-assistant-cost>{WORDS.cost(entry.credits)}</span>
            </Text>
          ) : null}
          {entry.undoable && canUndo ? (
            <Button
              variant="ghost"
              onClick={() => {
                onUndo();
                onActed();
              }}
            >
              {WORDS.undo}
            </Button>
          ) : null}
          {entry.retry ? (
            <Button
              variant="secondary"
              onClick={() => {
                assistant.retry();
                onActed();
              }}
            >
              {WORDS.retry}
            </Button>
          ) : null}
          {entry.topUp ? (
            <Button variant="ghost" onClick={() => assistant.topUp()}>
              {WORDS.topUp}
            </Button>
          ) : null}
          {entry.link ? (
            <Button variant="secondary" href={entry.link.href}>
              {entry.link.label}
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/**
 * The ways to begin, of the layout that is open: who is in the shot's scene, by name. A component
 * of its own, drawn only while nothing has been said: it reads the document, so it is drawn again
 * at every step of a drag, and the conversation is not.
 */
function Examples({ onPick }: { onPick: (example: string) => void }) {
  const doc = useLayoutStudio((state) => state.doc);
  const sceneId = useLayoutStudio((state) => state.sceneId);
  const shotId = useLayoutStudio((state) => state.shotId);
  return layoutAssistantExamples({ doc, sceneId, shotId }).map((example) => (
    // The app's secondary button with a look only this panel has (a sentence over two lines, set
    // left): an inline style, as the studio's other own looks are, so that no utility is added
    // to the signed-in sheet for it.
    <button key={example} type="button" className="ui-button ui-button-secondary ui-focus-ring" style={STUDIO_ASSISTANT_EXAMPLE_STYLE} onClick={() => onPick(example)}>
      {example}
    </button>
  ));
}

/**
 * The chat with the assistant: a panel over a corner of the 3D view, not a dialog, so the shot can
 * be watched and worked on beside it. What is said is a log a screen reader hears as it grows; the
 * field keeps the focus after a message is sent; Escape closes the panel.
 */
export default function LayoutAssistantPanel({ onClose }: { onClose: () => void }) {
  const { assistant, controller } = useLayoutStudioActions();
  const titleId = useId();
  const fieldId = useId();
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState('');
  const canUndo = useLayoutStudio((state) => state.canUndo && !state.assistantBusy);

  useEffect(() => {
    fieldRef.current?.focus();
  }, []);

  if (!assistant) return null;
  return <Panel assistant={assistant} {...{ titleId, fieldId, fieldRef, logRef, draft, setDraft, canUndo, onClose }} onUndo={() => controller.undo()} />;
}

function Panel({
  assistant,
  titleId,
  fieldId,
  fieldRef,
  logRef,
  draft,
  setDraft,
  canUndo,
  onClose,
  onUndo,
}: {
  assistant: LayoutStudioAssistant;
  titleId: string;
  fieldId: string;
  fieldRef: React.RefObject<HTMLTextAreaElement | null>;
  logRef: React.RefObject<HTMLDivElement | null>;
  draft: string;
  setDraft: (value: string) => void;
  canUndo: boolean;
  onClose: () => void;
  onUndo: () => void;
}) {
  const { entries, pending } = useSyncExternalStore(assistant.subscribe, assistant.getState, assistant.getState);

  // The newest line is in sight as it arrives.
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [entries.length, pending, logRef]);

  const said = draft.trim();
  const tooLong = [...said].length > LAYOUT_ASSISTANT_LIMITS.messageCharacters;
  // While an agent's clip is drawn nothing changes the layout, and the box takes no typing, as
  // the studio's other fields do: it keeps its place and its focus, and says why.
  const clipDrawn = useLayoutStudio(agentClipIsDrawing);
  const send = () => {
    // Read-only means Enter too: what was typed stays in the box until the clip's frames are drawn.
    if (!clipDrawn && assistant.send(draft)) setDraft('');
    fieldRef.current?.focus();
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    send();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // An input method that is composing owns its keys: Enter picks a candidate, Escape drops one.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'Enter' && !event.shiftKey && event.target === fieldRef.current) {
      event.preventDefault();
      send();
    }
  };

  return (
    <section aria-labelledby={titleId} style={STUDIO_ASSISTANT_PANEL_STYLE} onKeyDown={onKeyDown} data-layout-studio-assistant={pending ? 'working' : 'idle'}>
      <div className="flex items-center justify-between gap-2 px-3 pt-2">
        <Text as="h2" variant="cardTitle" id={titleId}>
          {WORDS.title}
        </Text>
        <button type="button" className="ui-icon-button ui-focus-ring shrink-0" aria-label={WORDS.close} title={WORDS.close} onClick={onClose}>
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <div ref={logRef} style={STUDIO_ASSISTANT_LOG_STYLE} role="log" aria-live="polite" aria-labelledby={titleId} tabIndex={0} className="ui-focus-ring" data-layout-assistant-log>
        {entries.length === 0 ? (
          <div className="flex flex-col gap-2">
            <Text variant="bodySm" className="text-[var(--ui-text-secondary)]">
              {WORDS.intro}
            </Text>
            <Text variant="caption" className="text-[var(--ui-text-muted)]">
              <span data-layout-assistant-price>{WORDS.price}</span>
            </Text>
            <Examples
              onPick={(example) => {
                setDraft(example);
                fieldRef.current?.focus();
              }}
            />
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {entries.map((entry) => (
              // "Undo this" and "Try again" take themselves away when pressed: the focus goes to the
              // field, not to the page's body, where the studio's single keys are heard.
              <Entry key={entry.id} entry={entry} assistant={assistant} canUndo={canUndo} onUndo={onUndo} onActed={() => fieldRef.current?.focus()} />
            ))}
          </ul>
        )}
        {pending ? (
          <Text as="p" variant="caption" className="mt-2 text-[var(--ui-text-muted)]">
            <span data-layout-assistant-working>{WORDS.working}</span>
          </Text>
        ) : null}
      </div>
      {tooLong ? (
        // The design system's text takes no attribute of ours: the role and the id are on a box of their own.
        <div id={`${fieldId}-limit`} role="status" className="px-3 pb-1" data-layout-assistant-too-long>
          <Text as="p" variant="caption" className="text-[var(--ui-text-secondary)]">
            {WORDS.tooLong(LAYOUT_ASSISTANT_LIMITS.messageCharacters)}
          </Text>
        </div>
      ) : null}
      {clipDrawn ? (
        <div id={`${fieldId}-held`} role="status" className="px-3 pb-1" data-layout-assistant-held>
          <Text as="p" variant="caption" className="text-[var(--ui-text-secondary)]">
            {LAYOUT_STUDIO_WORDS.agentExport.wait}
          </Text>
        </div>
      ) : null}
      <form onSubmit={onSubmit} style={STUDIO_ASSISTANT_COMPOSER_STYLE}>
        <label htmlFor={fieldId} className="sr-only">
          {WORDS.field}
        </label>
        <textarea
          ref={fieldRef}
          id={fieldId}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={WORDS.placeholder}
          rows={2}
          className="ui-focus-ring"
          style={STUDIO_ASSISTANT_FIELD_STYLE}
          aria-invalid={tooLong || undefined}
          aria-describedby={clipDrawn ? `${fieldId}-held` : tooLong ? `${fieldId}-limit` : undefined}
          readOnly={clipDrawn}
        />
        <Button type="submit" variant="primary" disabled={pending || said === '' || tooLong || clipDrawn}>
          <ArrowUp className="h-4 w-4" aria-hidden />
          <span className="sr-only">{WORDS.send}</span>
        </Button>
      </form>
    </section>
  );
}

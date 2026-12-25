import { readFileSync } from 'node:fs';
import path from 'node:path';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LayoutStudioClient from '@/app/create-layout/LayoutStudioClient';
import { layoutFieldTakesTyping, layoutStudioHearsKey } from '@/lib/layout-studio-keymap';

// The bar's way back to the list asks for the router; nothing here goes anywhere.
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

// Where the studio's keys are heard from. A key pressed with nothing focused goes to the page's
// body, which is not inside the studio: a creator who opens the page and presses K, or clicks a
// gap between two panels first, is still in the studio.

// jsdom has no WebGL; the panels reach the view only through the store.
vi.mock('@/app/create-layout/LayoutViewport', () => ({ default: () => <div data-testid="view" tabIndex={0} /> }));

afterEach(cleanup);

const playing = () => screen.queryByRole('button', { name: 'Pause' }) !== null;

describe('where the layout studio hears its keys', () => {
  it('plays on K with nothing focused, as the page opens', () => {
    render(<LayoutStudioClient open={{ kind: 'new', from: 'sample' }} />);
    expect(document.activeElement).toBe(document.body);
    expect(playing()).toBe(false);
    fireEvent.keyDown(document.body, { key: 'k' });
    expect(playing()).toBe(true);
    fireEvent.keyDown(document.body, { key: ' ' });
    expect(playing()).toBe(false);
  });

  it('hears a key from anything inside the studio', () => {
    render(<LayoutStudioClient open={{ kind: 'new', from: 'sample' }} />);
    const view = screen.getByTestId('view');
    view.focus();
    fireEvent.keyDown(view, { key: 'k' });
    expect(playing()).toBe(true);
  });

  it('leaves a key pressed in another part of the app alone', () => {
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    render(<LayoutStudioClient open={{ kind: 'new', from: 'sample' }} />);
    elsewhere.focus();
    const pressed = fireEvent.keyDown(elsewhere, { key: 'k' });
    expect(playing()).toBe(false);
    // Not taken from the app either: the event was not cancelled.
    expect(pressed).toBe(true);
    elsewhere.remove();
  });

  it('hears nothing while Help is open, whose own keys are its dialog’s', () => {
    render(<LayoutStudioClient open={{ kind: 'new', from: 'sample' }} />);
    fireEvent.keyDown(document.body, { key: '?' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    // The dialog holds the focus; a key that reaches the body all the same plays nothing.
    fireEvent.keyDown(document.body, { key: 'k' });
    expect(playing()).toBe(false);
  });

  it('stops hearing when the studio is gone', () => {
    const { unmount } = render(<LayoutStudioClient open={{ kind: 'new', from: 'sample' }} />);
    unmount();
    const pressed = fireEvent.keyDown(document.body, { key: 'k' });
    expect(pressed).toBe(true);
  });
});

describe('layoutStudioHearsKey', () => {
  it('is true for the studio, what is in it, and the page’s body; false for the rest of the app', () => {
    const root = document.createElement('div');
    const inside = document.createElement('button');
    const outside = document.createElement('input');
    root.append(inside);
    document.body.append(root, outside);
    expect(layoutStudioHearsKey(root, root)).toBe(true);
    expect(layoutStudioHearsKey(inside, root)).toBe(true);
    expect(layoutStudioHearsKey(document.body, root)).toBe(true);
    expect(layoutStudioHearsKey(outside, root)).toBe(false);
    expect(layoutStudioHearsKey(document.documentElement, root)).toBe(false);
    expect(layoutStudioHearsKey(null, root)).toBe(false);
    expect(layoutStudioHearsKey(window, root)).toBe(false);
    // The chat is inside the root and its keys are its own: Space in its log does not play the shot.
    const chat = document.createElement('section');
    chat.setAttribute('data-layout-studio-assistant', 'idle');
    const log = document.createElement('div');
    chat.append(log);
    root.append(chat);
    expect(layoutStudioHearsKey(log, root)).toBe(false);
    expect(layoutStudioHearsKey(chat, root)).toBe(false);
    root.remove();
    outside.remove();
  });
});

describe("the studio's \"the creator is at work\"", () => {
  // The rule above is only worth something where the page asks it. The page's own function is not
  // exported from its client component, so its lines are read: with the old ones back (any focused
  // text area counts), an agent's clip is again never begun while the assistant's panel is open.
  it('asks layoutFieldTakesTyping about the focused field, and decides nothing about text areas itself', () => {
    const page = readFileSync(path.join(process.cwd(), 'src/app/create-layout/LayoutStudioClient.tsx'), 'utf8');
    const body = page.match(/function creatorIsAtWork\(\): boolean \{([\s\S]*?)\n\}/)?.[1];
    expect(body, 'creatorIsAtWork is in LayoutStudioClient.tsx').toBeTruthy();
    expect(body).toContain('return layoutFieldTakesTyping(document.activeElement);');
    expect(body).not.toMatch(/HTMLTextAreaElement|HTMLInputElement/);
    // And it is what an agent's clip waits on, with a selection the keyboard is holding.
    expect(page).toContain('isBusy: () => creatorIsAtWork() || modal.active || controller.gizmoHeld || assistant.isAtWork(),');
    // A document somebody else made is not put under a held selection either.
    // Nor under one the view's handles hold by the pointer.
    expect(page).toContain('isBusy: () => creatorIsMidGesture() || modal.active || controller.gizmoHeld,');
  });

  it('acts once on a key held down, but for the keys that step, turn and undo', () => {
    // The rule is layoutCommandRepeats (layout-studio-keymap.test.ts); this is the page asking it,
    // after the key is taken from the browser and before anything runs.
    const page = readFileSync(path.join(process.cwd(), 'src/app/create-layout/LayoutStudioClient.tsx'), 'utf8');
    const handler = page.slice(page.indexOf('const onKeyDown = (event: KeyboardEvent) => {'));
    const asked = handler.indexOf('if (event.repeat && !layoutCommandRepeats(command)) return;');
    expect(asked).toBeGreaterThan(handler.indexOf('event.preventDefault();'));
    expect(asked).toBeLessThan(handler.indexOf('isLayoutStudioPageCommand(command)'));
    // A hold is told of a repeat too, so a held axis letter is one press.
    expect(handler).toContain('repeat: event.repeat');
  });

  it('puts a hold back before it sends what is unsaved as the page is left', () => {
    const page = readFileSync(path.join(process.cwd(), 'src/app/create-layout/LayoutStudioClient.tsx'), 'utf8');
    const leaving = page.slice(page.indexOf('const onLeave = () => {'));
    const putBack = leaving.indexOf('studio.modal.cancel();');
    expect(putBack).toBeGreaterThan(-1);
    expect(putBack).toBeLessThan(leaving.indexOf('saves.flush({ leaving: true })'));
  });
});

describe('layoutFieldTakesTyping', () => {
  // Page review of 1153, round two: the assistant's box has the focus whenever its panel is open,
  // and counted as typing, so an agent's clip was never begun and its request ran out unseen.
  it('is true for the studio\'s own fields, and never for the assistant\'s box, typed in or not', () => {
    const name = Object.assign(document.createElement('input'), { type: 'text' });
    const seconds = Object.assign(document.createElement('input'), { type: 'number' });
    const search = Object.assign(document.createElement('input'), { type: 'search' });
    const slider = Object.assign(document.createElement('input'), { type: 'range' });
    const notes = document.createElement('textarea');
    const button = document.createElement('button');
    for (const field of [name, seconds, search, notes]) expect(layoutFieldTakesTyping(field)).toBe(true);
    for (const other of [slider, button, document.body, null]) expect(layoutFieldTakesTyping(other)).toBe(false);

    const chat = document.createElement('section');
    chat.setAttribute('data-layout-studio-assistant', 'idle');
    const box = document.createElement('textarea');
    chat.append(box);
    expect(layoutFieldTakesTyping(box)).toBe(false);
    box.value = 'Move June to the kerb';
    expect(layoutFieldTakesTyping(box)).toBe(false);
  });
});

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DayChart } from '@/app/admin/(console)/insights/DayChart';

const BLUE = 'rgb(51, 140, 237)';
const RED = 'rgb(224, 86, 107)';
const ONE = [{ name: 'New accounts', color: '#338ced' }];
const TWO = [{ name: 'Delivered or running', color: '#338ced' }, { name: 'Failed', color: '#e0566b' }];

/** `rows` holds each day's values; the days are called Day 1, Day 2 and so on, D1 and D2 on the axis. */
function chart(rows: number[][], { inPart = [] as number[], series = rows[0].length > 1 ? TWO : ONE } = {}) {
  return (
    <DayChart
      title={series === TWO ? 'Creations' : 'New accounts'}
      series={series}
      days={rows.map((values, index) => ({
        key: `day-${index}`,
        label: `Day ${index + 1}`,
        shortLabel: `D${index + 1}`,
        inPart: inPart.includes(index),
        values,
      }))}
    />
  );
}

const quiet = (days: number) => Array.from({ length: days }, () => [0]);
const plot = () => screen.getByRole('group');
/** The figures up the side, from the top down. */
const axis = () => [...plot().previousElementSibling!.children].map((tick) => tick.textContent).reverse();
const slots = () => [...plot().children].filter((node): node is HTMLElement => (
  node instanceof HTMLElement && node.role !== 'status' && node.style.bottom === ''
));
/** What stands on the axis for each day, from the bottom up; null where nothing does. */
const columns = () => slots().map((slot) => {
  const column = slot.querySelector<HTMLElement>(':scope > div');
  return column && {
    height: Number.parseFloat(column.style.height),
    pieces: [...column.children].map((piece) => {
      const { backgroundColor, flexGrow, borderRadius } = (piece as HTMLElement).style;
      return { color: backgroundColor, value: Number(flexGrow), rounded: borderRadius !== '' };
    }),
  };
});
const readout = () => [...screen.getByRole('status').querySelectorAll('p')].map((line) => line.textContent);

function placePlot(left: number, width: number) {
  vi.spyOn(plot(), 'getBoundingClientRect').mockReturnValue({ left, width } as DOMRect);
}
const move = (clientX: number, pointerType = 'mouse') => fireEvent.pointerMove(plot(), { clientX, pointerType });
const tap = (clientX: number) => {
  fireEvent.pointerDown(plot(), { clientX, pointerType: 'touch' });
  fireEvent.pointerUp(plot(), { clientX, pointerType: 'touch' });
  fireEvent.pointerLeave(plot(), { clientX, pointerType: 'touch' });
};
const press = (key: string, held = {}) => fireEvent.keyDown(plot(), { key, ...held });

/** jsdom never says `:focus-visible`: the ring a browser draws for the keyboard's focus, not for a press's. */
function focusComesFrom(source: 'keyboard' | 'press') {
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
    return selector === ':focus-visible' ? source === 'keyboard' : matches.call(this, selector);
  });
}

describe('the Insights day chart', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('counts from zero in two to four even whole steps that hold the highest day', () => {
    for (const highest of [...Array.from({ length: 131 }, (_, index) => index), 999, 1000, 1001, 4999, 23456, 1000001]) {
      const { unmount } = render(chart([[highest]]));
      const ticks = axis().map((tick) => Number(tick!.replaceAll(',', ''))).reverse();
      const step = ticks[1];
      const top = ticks[ticks.length - 1];

      expect(ticks.length, `ticks for ${highest}`).toBeGreaterThanOrEqual(2);
      expect(ticks.length, `ticks for ${highest}`).toBeLessThanOrEqual(4);
      expect(ticks, `ticks for ${highest}`).toEqual(ticks.map((_, index) => index * step));
      expect(String(step), `step for ${highest}`).toMatch(/^[125]0*$/);
      expect(top, `top for ${highest}`).toBeGreaterThanOrEqual(highest);
      expect(top - step, `an empty step above ${highest}`).toBeLessThan(Math.max(highest, 1));
      unmount();
    }
  });

  it('draws each day as tall as its figure on the axis, and nothing for a day without any', () => {
    render(chart([[5], [7], [0], [2]]));
    expect(axis()).toEqual(['10', '5', '0']);
    expect(columns().map((column) => column?.height ?? null)).toEqual([50, 70, null, 20]);
  });

  it('stands what failed on what did not, and rounds only the top of the column', () => {
    render(chart([[3, 1], [0, 2], [4, 0], [0, 0]]));
    expect(columns()).toEqual([
      { height: 100, pieces: [{ color: BLUE, value: 3, rounded: false }, { color: RED, value: 1, rounded: true }] },
      { height: 50, pieces: [{ color: RED, value: 2, rounded: true }] },
      { height: 100, pieces: [{ color: BLUE, value: 4, rounded: true }] },
      null,
    ]);
  });

  it('draws a period without anything as an empty axis, and says so', () => {
    const { container } = render(chart(quiet(8)));
    expect(axis()).toEqual(['1', '0']);
    expect(columns()).toEqual(Array(8).fill(null));
    expect(container.innerHTML).not.toMatch(/NaN|Infinity/);
    expect(screen.getByRole('group', { name: 'New accounts by day, none in this period.' })).toBeInTheDocument();
  });

  it('sums itself up in its name: what it counts, the highest day and its figure', () => {
    render(chart([[3], [1200], [40]]));
    expect(screen.getByRole('group', { name: 'New accounts by day, highest on Day 2 with 1,200.' })).toBeInTheDocument();
  });

  it.each([
    [8, ['D1', 'D3', 'D5', 'D7']],
    [31, ['D1', 'D8', 'D15', 'D22', 'D29']],
    [91, ['D1', 'D22', 'D43', 'D64', 'D85']],
  ])('dates a few of %i days, each date under its own column', (count, dates) => {
    render(chart(quiet(count)));
    const under = slots().map((slot) => slot.textContent);
    expect(under).toHaveLength(count);
    expect(under.filter(Boolean)).toEqual(dates);
    dates.forEach((date) => expect(under.indexOf(date)).toBe(Number(date.slice(1)) - 1));
  });

  it('names the colours when there are two of them, and not when there is one', () => {
    const { rerender } = render(chart([[3, 1]]));
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Delivered or running', 'Failed']);
    rerender(chart([[3]]));
    expect(screen.queryByRole('list')).toBeNull();
  });

  // At 91 days on a phone a day is three pixels wide, and its column narrower still.
  it('reads out the day the pointer is over, wherever in its slot, to the last of 91', () => {
    render(chart(Array.from({ length: 91 }, (_, index) => [index])));
    placePlot(40, 273);
    for (let index = 0; index < 91; index += 1) {
      move(40 + index * 3 + [0.1, 1.5, 2.9][index % 3]);
      expect(readout()).toEqual([`Day ${index + 1}`, `${index} New accounts`]);
    }
    // A pointer the browser rounds past either edge is still on the nearest day.
    move(39);
    expect(readout()[0]).toBe('Day 1');
    move(313);
    expect(readout()[0]).toBe('Day 91');
  });

  it('keeps the readout inside the chart at both edges', () => {
    render(chart(quiet(8)));
    placePlot(0, 800);
    move(10);
    expect(screen.getByRole('status').style.transform).toContain('100cqw - 100%');
    move(790);
    expect(screen.getByRole('status').style.transform).toMatch(/^translateX\(max\(.*0px\)\)$/);
  });

  it('says each figure before its name, what failed included, and that a day is only part of one', () => {
    render(chart([[1203, 25], [4, 0]], { inPart: [0] }));
    placePlot(0, 200);
    move(50);
    expect(readout()).toEqual(['Day 1', '1,203 Delivered or running', '25 Failed', 'Part of a day']);
    move(150);
    expect(readout()).toEqual(['Day 2', '4 Delivered or running', '0 Failed']);
  });

  it('puts the readout away when the mouse leaves', () => {
    render(chart([[3], [4]]));
    placePlot(0, 200);
    move(50);
    fireEvent.pointerLeave(plot(), { pointerType: 'mouse' });
    expect(readout()).toEqual([]);
  });

  it('opens at a tap and stays, until the next tap or the focus goes elsewhere', () => {
    render(chart([[3], [4]]));
    placePlot(0, 200);
    tap(50);
    expect(readout()).toEqual(['Day 1', '3 New accounts']);
    tap(150);
    expect(readout()).toEqual(['Day 2', '4 New accounts']);
    tap(150);
    expect(readout()).toEqual([]);

    tap(50);
    fireEvent.blur(plot());
    expect(readout()).toEqual([]);
  });

  it('does not take a finger scrolling past for a question', () => {
    render(chart([[3], [4]]));
    placePlot(0, 200);
    fireEvent.pointerDown(plot(), { clientX: 50, pointerType: 'touch' });
    move(52, 'touch');
    fireEvent.pointerCancel(plot(), { pointerType: 'touch' });
    expect(readout()).toEqual([]);
  });

  it('is one stop for the keyboard, which moves through the days and stops at either end', () => {
    focusComesFrom('keyboard');
    const { container } = render(chart([[3], [4], [5]]));
    expect(container.querySelectorAll('[tabindex], a, button')).toHaveLength(1);

    act(() => plot().focus());
    expect(readout()[0]).toBe('Day 3');
    const heard = ['ArrowRight', 'ArrowLeft', 'Home', 'ArrowLeft', 'ArrowRight', 'End'].map((key) => {
      // A key it takes must not scroll the page as well.
      expect(press(key), key).toBe(false);
      return readout()[0];
    });
    expect(heard).toEqual(['Day 3', 'Day 2', 'Day 1', 'Day 1', 'Day 2', 'Day 3']);

    press('Escape');
    expect(readout()).toEqual([]);
    press('ArrowRight');
    expect(readout()[0]).toBe('Day 1');
    press('Escape');
    press('ArrowLeft');
    expect(readout()[0]).toBe('Day 3');
  });

  it('leaves the browser its own keys', () => {
    render(chart([[3], [4]]));
    // Alt+← and Cmd+← go back a page.
    for (const held of [{ altKey: true }, { metaKey: true }, { ctrlKey: true }]) {
      expect(press('ArrowLeft', held)).toBe(true);
    }
    expect(press('Tab')).toBe(true);
    expect(readout()).toEqual([]);
  });

  it('does not read out a day because a press landed on the chart', () => {
    focusComesFrom('press');
    render(chart([[3], [4]]));
    act(() => plot().focus());
    expect(readout()).toEqual([]);
  });

  // `toLocaleString()` writes 12,34,567 in a browser set to India's English and 1,234,567 on the server.
  it('draws the same in the browser as on the server, whatever language the browser is set to', async () => {
    const drawn = chart([[1234567, 3], [20, 0]], { inPart: [1] });
    const page = document.body.appendChild(document.createElement('div'));
    page.innerHTML = renderToString(drawn);
    expect(page.textContent).toContain('1,500,000');

    const write = Number.prototype.toLocaleString;
    vi.spyOn(Number.prototype, 'toLocaleString').mockImplementation(function (this: number, language, options) {
      return write.call(this, language ?? 'en-IN', options);
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onRecoverableError = vi.fn();
    const root = await act(async () => hydrateRoot(page, drawn, { onRecoverableError }));
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();

    act(() => root.unmount());
    page.remove();
  });
});

'use client';

import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import clsx from 'clsx';

import { Surface, Text } from '@/components/DesignSystem';

type ChartDay = {
  key: string;
  /** With its weekday, for the readout. */
  label: string;
  /** Without it, for the axis. */
  shortLabel: string;
  /** The period starts or ends inside it. */
  inPart: boolean;
  /** One for each series. */
  values: number[];
};

type ChartSeries = { name: string; color: string };

// Two pixels between columns, until that would leave more gap than column: 91 days on a phone.
const COLUMN_WIDTH = 'min(24px, max(100% - 2px, 60%))';

/** The server and the browser write the same figure, whatever language either is set to. */
function figure(value: number): string {
  return value.toLocaleString('en-US');
}

/** From 0 up in steps of 1, 2 or 5 times a power of ten: two to four of them. */
function axisTicks(highest: number): number[] {
  let step = 1;
  for (let turn = 0; highest / step > 3; turn += 1) step *= turn % 3 === 1 ? 2.5 : 2;
  return Array.from({ length: Math.max(Math.ceil(highest / step), 1) + 1 }, (_, index) => index * step);
}

/** How many days apart the dates under the axis are, so they never run into each other. */
function labelEvery(days: number): number {
  if (days <= 10) return 2;
  return days <= 35 ? 7 : 21;
}

/** One column a day, its series stacked in the order given. */
export function DayChart({ title, days, series }: { title: string; days: ChartDay[]; series: ChartSeries[] }) {
  const [shown, setShown] = useState<number | null>(null);

  const totals = days.map((day) => day.values.reduce((sum, value) => sum + value, 0));
  const highest = Math.max(0, ...totals);
  const ticks = axisTicks(highest);
  const top = ticks[ticks.length - 1];
  const every = labelEvery(days.length);

  const day = shown === null ? undefined : days[shown];
  const centre = (((shown ?? 0) + 0.5) / days.length) * 100;

  // The whole of a day's slot answers, not only its column.
  function dayUnder(event: PointerEvent<HTMLDivElement>): number {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const slot = width > 0 ? Math.floor(((event.clientX - left) / width) * days.length) : 0;
    return Math.min(Math.max(slot, 0), days.length - 1);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Alt+← and Cmd+← are the browser's.
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const last = days.length - 1;
    const moves: Record<string, number | null> = {
      ArrowLeft: Math.max((shown ?? days.length) - 1, 0),
      ArrowRight: Math.min((shown ?? -1) + 1, last),
      Home: 0,
      End: last,
      Escape: null,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    setShown(moves[event.key]);
  }

  return (
    <Surface>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <Text as="h3" variant="label">{title}</Text>
        {series.length > 1 ? (
          <ul className="flex flex-wrap gap-x-3 gap-y-1">
            {series.map((one) => (
              <li key={one.name} className="flex items-center gap-1.5 text-xs text-[var(--ui-text-muted)]">
                <span aria-hidden className="h-2 w-2 rounded-full" style={{ backgroundColor: one.color }} />
                {one.name}
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="mt-5 flex gap-2 pb-5">
        <div aria-hidden className="flex flex-col-reverse justify-between text-[11px] tabular-nums text-[var(--ui-text-faint)]">
          {ticks.map((tick) => (
            <span key={tick} className="flex h-0 items-center justify-end">{figure(tick)}</span>
          ))}
        </div>

        <div
          role="group"
          aria-label={highest > 0
            ? `${title} by day, highest on ${days[totals.indexOf(highest)].label} with ${figure(highest)}.`
            : `${title} by day, none in this period.`}
          tabIndex={0}
          className="ui-focus-ring @container relative flex h-40 min-w-0 flex-1 select-none rounded-lg"
          onPointerMove={(event) => {
            // A finger on its way down the page is not asking about a day.
            if (event.pointerType !== 'touch') setShown(dayUnder(event));
          }}
          onPointerLeave={(event) => {
            if (event.pointerType !== 'touch') setShown(null);
          }}
          onPointerUp={(event) => {
            if (event.pointerType !== 'touch') return;
            const tapped = dayUnder(event);
            setShown((current) => (current === tapped ? null : tapped));
          }}
          onFocus={(event) => {
            if (event.currentTarget.matches(':focus-visible')) setShown((current) => current ?? days.length - 1);
          }}
          onBlur={() => setShown(null)}
          onKeyDown={handleKeyDown}
        >
          {ticks.map((tick) => (
            <div
              key={tick}
              className="absolute inset-x-0 border-t border-[var(--ui-border-subtle)]"
              style={{ bottom: `${(tick / top) * 100}%` }}
            />
          ))}

          {days.map((one, index) => (
            <div
              key={one.key}
              className={clsx(
                'relative flex min-w-0 flex-1 items-end justify-center',
                index === shown && 'bg-[var(--ui-surface-2)]',
              )}
            >
              {totals[index] > 0 ? (
                <div
                  className={clsx('flex flex-col-reverse gap-0.5', one.inPart && 'opacity-70')}
                  style={{
                    width: COLUMN_WIDTH,
                    height: `${(totals[index] / top) * 100}%`,
                    minHeight: 2,
                    filter: index === shown ? 'brightness(1.2)' : undefined,
                  }}
                >
                  {series.map(({ name, color }, place) => (one.values[place] > 0 ? (
                    <div
                      key={name}
                      style={{
                        flexGrow: one.values[place],
                        minHeight: 2,
                        backgroundColor: color,
                        borderRadius: one.values.slice(place + 1).some((above) => above > 0) ? undefined : '4px 4px 0 0',
                      }}
                    />
                  ) : null))}
                </div>
              ) : null}
              {index % every === 0 ? (
                <span
                  aria-hidden
                  className="absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap text-[11px] leading-none text-[var(--ui-text-faint)]"
                >
                  {one.shortLabel}
                </span>
              ) : null}
            </div>
          ))}

          <div
            role="status"
            className="pointer-events-none absolute left-0 top-0"
            style={{
              // Beside the column, on the side with more room, and never past the plot's edge.
              transform: centre < 50
                ? `translateX(min(${centre}cqw + 20px, 100cqw - 100%))`
                : `translateX(max(${centre}cqw - 100% - 20px, 0px))`,
            }}
          >
            {day ? (
              <div className="whitespace-nowrap rounded-lg border border-[var(--ui-border-default)] bg-[var(--ui-surface-raised)] px-2.5 py-2 text-xs text-[var(--ui-text-muted)] shadow-lg">
                <p>{day.label}</p>
                {series.map(({ name, color }, place) => (
                  <p key={name} className="mt-1 flex items-center gap-1.5">
                    {series.length > 1 ? (
                      <span aria-hidden className="h-0.5 w-3 rounded-full" style={{ backgroundColor: color }} />
                    ) : null}
                    <strong className="font-bold text-[var(--ui-text-primary)]">{figure(day.values[place])}</strong> {name}
                  </p>
                ))}
                {day.inPart ? <p className="mt-1 text-[var(--ui-text-faint)]">Part of a day</p> : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </Surface>
  );
}

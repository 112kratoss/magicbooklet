import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import CreatorModelPickerRows, { CreatorModelPickerFoot, type PickerModelRow } from '@/components/CreatorModelPickerRows';
import { getAccentClasses } from '@/components/DesignSystem';
import StudioModelPicker from '@/components/StudioModelPicker';
import { MORE_MODELS_FROM, OLDER_MODELS_FROM } from '../../ugc-mobile/lib/model-list-sections/model-list-sections';

/**
 * The model list of the video and image creators (owner, 2026-12-25): the panel and its rows, put
 * together as the creators do. The split itself is the shared module's (`model-list-sections.test.ts`).
 */
function model(name: string, sortOrder: number, rest: Partial<PickerModelRow> = {}): PickerModelRow {
  return {
    id: name, name, sortOrder, recommended: sortOrder < MORE_MODELS_FROM, word: null,
    description: `About ${name}`, price: { status: 'pending' }, summary: null, keeps: null, ...rest,
  };
}

const LIST = [
  model('Seedance 2 Mini', 0, { word: 'Start here' }),
  model('Kling 4.5 Preview', 1, { word: 'Anime' }),
  model('MAGI-2', MORE_MODELS_FROM + 100, { word: 'New' }),
  model('Kling 4.0', MORE_MODELS_FROM + 200),
  model('Kling 3.0 Turbo', OLDER_MODELS_FROM + 100),
  model('Kling 3.0', OLDER_MODELS_FROM + 200),
];
const CURRENT = [
  'Recommended', 'Seedance 2 Mini Start here', 'Kling 4.5 Preview Anime',
  'More models, newest first', 'MAGI-2 New', 'Kling 4.0',
];
const FOLDED = [...CURRENT, 'Older versions (2)'];
const UNFOLDED = [...FOLDED, 'Kling 3.0 Turbo', 'Kling 3.0'];

const onSelect = vi.fn();

function Picker({ rows = LIST, query = '', isOpen = true, selectedId = 'Seedance 2 Mini', balance = 22 }: {
  rows?: PickerModelRow[];
  query?: string;
  isOpen?: boolean;
  selectedId?: string;
  balance?: number | null;
}) {
  const results = rows.filter((row) => row.name.toLowerCase().includes(query));
  return (
    <StudioModelPicker
      isOpen={isOpen}
      query={query}
      onQueryChange={() => {}}
      onDismiss={() => {}}
      searchLabel="Search video models"
      searchPlaceholder="Search video models..."
      resultCount={results.length}
      accent="rose"
      footer={<CreatorModelPickerFoot />}
    >
      <CreatorModelPickerRows
        label="Video models"
        rows={results}
        searching={query !== ''}
        selectedId={selectedId}
        balance={balance}
        accent="video"
        onSelect={onSelect}
      />
    </StudioModelPicker>
  );
}

const nameLine = (option: HTMLElement) => option.querySelector<HTMLElement>('span span')!;

/** The list from top to bottom: each heading, each row's name with its word, and the fold. */
function fromTheTop() {
  return [...document.querySelectorAll<HTMLElement>('[role="group"] > :first-child, [role="option"], [aria-controls]')]
    .map((node) => (node.getAttribute('role') === 'option' ? nameLine(node) : node).textContent);
}

const fold = () => screen.getByRole('button', { name: /^Older versions/ });
const row = (name: RegExp) => screen.getByRole('option', { name });

describe('the parts of a model list', () => {
  it('draws the recommended models, the others newest first, and the older versions folded away', () => {
    render(<Picker />);

    expect(fromTheTop()).toEqual(FOLDED);
    expect(within(screen.getByRole('group', { name: 'Recommended' })).getAllByRole('option')).toHaveLength(2);
    expect(within(screen.getByRole('group', { name: 'More models, newest first' })).getAllByRole('option')).toHaveLength(2);
    expect(fold()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('listbox', { name: 'Older versions' })).toBeNull();
  });

  it('folds and unfolds the older versions, leaving the focus on the button', () => {
    render(<Picker />);
    fold().focus();

    fireEvent.click(fold());
    expect(fromTheTop()).toEqual(UNFOLDED);
    expect(fold()).toHaveAttribute('aria-expanded', 'true');
    expect(fold()).toHaveFocus();
    fireEvent.click(row(/^Kling 3\.0 Turbo/));
    expect(onSelect).toHaveBeenLastCalledWith('Kling 3.0 Turbo');

    fireEvent.click(fold());
    expect(fromTheTop()).toEqual(FOLDED);
    expect(fold()).toHaveFocus();
  });

  // A listbox may own options and groups of options alone, so the fold stands between two of them.
  it('keeps the fold out of both listboxes, and names the one it opens', () => {
    render(<Picker />);
    fireEvent.click(fold());

    const older = screen.getByRole('listbox', { name: 'Older versions' });
    expect(within(older).getAllByRole('option')).toHaveLength(2);
    expect(within(screen.getByRole('listbox', { name: 'Video models' })).getAllByRole('option')).toHaveLength(4);
    expect(fold().closest('[role="listbox"]')).toBeNull();
    expect(document.getElementById(fold().getAttribute('aria-controls')!)).toBe(older);
    const owned = screen.getAllByRole('listbox').flatMap((list) => [...list.children]);
    expect(new Set(owned.map((child) => child.getAttribute('role')))).toEqual(new Set(['group', 'option']));
    expect(fold()).toHaveClass('min-h-11', 'ui-focus-ring');
  });

  it('opens unfolded on an older version in use, whichever page of the catalog brings it, until the creator folds it', () => {
    const view = render(<Picker rows={LIST.slice(0, 5)} selectedId="Kling 3.0" />);
    expect(fold()).toHaveTextContent('Older versions (1)');
    expect(fold()).toHaveAttribute('aria-expanded', 'false');

    view.rerender(<Picker selectedId="Kling 3.0" />);
    expect(fromTheTop()).toEqual(UNFOLDED);
    expect(row(/^Kling 3\.0(?! Turbo)/)).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(fold());
    expect(fromTheTop()).toEqual(FOLDED);
  });

  // The fold ends the list: its rows open below what shows, and nothing would seem to have happened.
  it('goes to the older versions when they are pressed open, and nowhere when they open by themselves', () => {
    const scrolledTo: Element[] = [];
    const scrollIntoView = vi.fn(function scrolls(this: Element) { scrolledTo.push(this); });
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const view = render(<Picker selectedId="Kling 3.0" />);
      expect(fromTheTop()).toEqual(UNFOLDED);
      expect(scrollIntoView).not.toHaveBeenCalled();
      view.unmount();

      render(<Picker />);
      fireEvent.click(fold());
      expect(scrolledTo).toEqual([screen.getByRole('listbox', { name: 'Older versions' })]);
      expect(scrollIntoView).toHaveBeenLastCalledWith(expect.objectContaining({ block: 'nearest' }));
      fireEvent.click(fold());
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('shows a search from its first result, wherever the list was scrolled to', () => {
    const view = render(<Picker />);
    const scroller = screen.getByRole('listbox', { name: 'Video models' }).closest<HTMLElement>('.overflow-y-auto')!;
    const field = screen.getByRole('searchbox', { name: 'Search video models' });
    scroller.scrollTop = 900;
    fireEvent.change(field, { target: { value: 'kling' } });
    expect(scroller.scrollTop).toBe(0);

    view.rerender(<Picker query="kling" />);
    scroller.scrollTop = 120;
    fireEvent.click(screen.getByRole('button', { name: 'Clear search video models' }));
    expect(scroller.scrollTop).toBe(0);
  });

  it('starts the fold afresh each time the list opens', async () => {
    const view = render(<Picker />);
    fireEvent.click(fold());
    expect(fromTheTop()).toEqual(UNFOLDED);

    view.rerender(<Picker isOpen={false} />);
    await waitFor(() => expect(screen.queryByTestId('studio-model-picker')).toBeNull());
    view.rerender(<Picker />);
    expect(fromTheTop()).toEqual(FOLDED);
  });

  it('draws a list no release has arranged as it comes, with no heading and no fold', () => {
    render(<Picker rows={[model('Kling 3.0 Motion', 0), model('Kling 2.6', 10, { recommended: false, word: 'Stable' })]} />);

    expect(fromTheTop()).toEqual(['Kling 3.0 Motion', 'Kling 2.6 Stable']);
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Older versions/ })).toBeNull();
  });
});

describe('a search of the model list', () => {
  it('shows its results in one flat list, the older versions among them', () => {
    const view = render(<Picker query="kling" />);

    expect(fromTheTop()).toEqual(['Kling 4.5 Preview Anime', 'Kling 4.0', 'Kling 3.0 Turbo', 'Kling 3.0']);
    expect(within(screen.getByRole('listbox', { name: 'Video models' })).getAllByRole('option')).toHaveLength(4);
    expect(screen.queryByRole('group')).toBeNull();

    view.rerender(<Picker />);
    expect(fromTheTop()).toEqual(FOLDED);
  });

  it('says when it finds nothing, and gives the list back as the creator left it', () => {
    const view = render(<Picker />);
    fireEvent.click(fold());

    view.rerender(<Picker query="sora" />);
    expect(screen.getByText('No models found').closest('[hidden]')).toBeNull();
    expect(screen.getByText('0 models')).toBeInTheDocument();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.queryByText(/^Each price is for the settings under it/)).toBeNull();

    view.rerender(<Picker />);
    expect(screen.queryByText('No models found')).toBeNull();
    expect(fromTheTop()).toEqual(UNFOLDED);
  });
});

describe('a row of the model list', () => {
  const COSTS = [59, 19, 7, 140, 3, 500];
  const priced = LIST.map((listed, index): PickerModelRow => ({ ...listed, price: { status: 'ready', costCredits: COSTS[index] }, summary: '480P · 5s' }));

  // Owner, 2026-12-20 and 2026-12-25: price, balance and usage never decide the order.
  it('keeps its place whatever the prices, the balance and the model in use', () => {
    const view = render(<Picker />);
    const places = [
      <Picker key="part-priced" rows={priced.map((listed, index) => (index % 2 ? listed : LIST[index]))} />,
      <Picker key="refused" rows={priced.map((listed, index) => (index === 1 ? { ...listed, price: { status: 'refused', message: 'Takes one picture.' } } : listed))} />,
      ...[null, 0, 22, 1000].map((balance) => <Picker key={String(balance)} rows={priced} balance={balance} />),
      <Picker key="another-in-use" rows={priced} selectedId="Kling 4.0" />,
    ];
    expect(fromTheTop()).toEqual(FOLDED);
    for (const place of places) {
      view.rerender(place);
      expect(fromTheTop()).toEqual(FOLDED);
    }
  });

  it('names the price with the settings it is for, dimmer past the balance, and ticks the model in use alone', () => {
    render(<Picker rows={priced} selectedId="Kling 4.5 Preview" />);

    const inUse = row(/^Kling 4\.5 Preview/);
    expect(inUse).toHaveTextContent('19 credits480P · 5s');
    expect(within(inUse).getByTestId('model-row-price')).toHaveClass('text-white');
    expect(inUse.querySelector('.lucide-check')).not.toBeNull();
    const past = row(/^Seedance 2 Mini/);
    expect(past).toHaveTextContent('59 credits480P · 5s');
    expect(within(past).getByTestId('model-row-price')).toHaveClass('text-zinc-400');
    expect(document.querySelectorAll('.lucide-check')).toHaveLength(1);
  });

  it('draws the word in the tool\'s accent, and nothing at all where there is none', () => {
    render(<Picker />);

    expect(within(row(/^Seedance 2 Mini/)).getByText('Start here')).toHaveClass(getAccentClasses('video').mark);
    expect(nameLine(row(/^Kling 4\.0/)).children).toHaveLength(1);
    expect(row(/^Kling 4\.0/)).toHaveTextContent('About Kling 4.0');
  });
});

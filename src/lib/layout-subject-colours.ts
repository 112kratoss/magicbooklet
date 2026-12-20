// The eight colours a labelled subject can take in Layout Studio. Fixed on purpose: the layout clip
// paints a labelled subject in its label's colour, all of it, so the colours have to stay far apart
// from each other and from the grey set, and the prompt can then say "the red figure".
// A colour's name is a word a creator reads, so it belongs in layout-studio-words.ts with the rest.
export interface LayoutSubjectColour {
  id: string;
  hex: string;
}

export const LAYOUT_SUBJECT_COLOURS: readonly LayoutSubjectColour[] = [
  { id: 'red', hex: '#d8453a' },
  { id: 'blue', hex: '#2f6fd6' },
  { id: 'green', hex: '#2fa35a' },
  { id: 'yellow', hex: '#d9a21b' },
  { id: 'purple', hex: '#8b4fd1' },
  { id: 'teal', hex: '#1aa6a6' },
  { id: 'orange', hex: '#e0772b' },
  { id: 'pink', hex: '#d6409f' },
];

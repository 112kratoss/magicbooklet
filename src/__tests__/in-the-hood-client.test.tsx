import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import InTheHoodClient from '@/components/templates/InTheHoodClient';
import { PRESET_CONSENT_LINE } from '../../ugc-mobile/lib/preset-policy/preset-policy';

/** What In the Hood's own box does; the run around it is `studio-template-page.test.tsx`'s. */
const mocks = vi.hoisted(() => ({ requests: [] as { url: string; body: Record<string, unknown> | null }[] }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/AuthProvider', () => {
  const auth = { session: { user: { id: 'user-1' } }, credits: 500 };
  return { useAuth: () => auth };
});
vi.mock('@/components/CreditTopUpSheet', () => ({ CreditTopUpHost: () => null }));
vi.mock('@/components/InlineMediaVideo', () => ({ default: () => null }));
vi.mock('@/components/templates/TemplatePrimitives', () => ({
  TemplatePageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'token', user: { id: 'user-1' } } } }) } } }));
vi.mock('@/lib/temporary-media-upload', () => ({
  uploadMediaToTemporaryStorage: async (file: File) => ({ signedUrl: `https://cdn.test/${file.name}`, storagePath: `user-1/${file.name}` }),
}));

const RUN = { id: 'run-1', template: 'in-the-hood', aspectRatio: '9:16', status: 'writing', idea: '', settings: { durationSeconds: 10, quality: '480p' }, quotedCredits: 100 };
const make = () => screen.getByRole('button', { name: /^Make it/ });
const priced = () => waitFor(() => expect(make()).toHaveTextContent('100 credits'));
const addPicture = () => fireEvent.change(screen.getByLabelText('Add a picture'), { target: { files: [new File(['x'], 'me.png', { type: 'image/png' })] } });
async function started() {
  await act(async () => { fireEvent.click(make()); });
  await waitFor(() => expect(mocks.requests.some(({ body }) => body?.idempotencyKey)).toBe(true));
  return mocks.requests.find(({ body }) => body?.idempotencyKey)!;
}

describe('In the Hood on the web', () => {
  beforeEach(() => {
    mocks.requests = [];
    URL.createObjectURL = (file) => `blob:${(file as File).name}`;
    URL.revokeObjectURL = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      mocks.requests.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
      const body = url.includes('/quote') ? { quote: { total: 100 } } : init.method === 'POST' ? { run: RUN } : { runs: [] };
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    render(<InTheHoodClient />);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('makes one from a name alone', async () => {
    await priced();
    expect(make()).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Character'), { target: { value: ' a jackal   god ' } });
    const { url, body } = await started();
    expect(url).toBe('/api/anime-studio/runs?template=in-the-hood');
    expect(body).toMatchObject({ idea: 'a jackal god', expectedCostCredits: 100 });
    expect(body).not.toHaveProperty('pictures');
  });

  it('makes one from a picture alone, and says whose photo may be used', async () => {
    expect(screen.queryByText(PRESET_CONSENT_LINE)).not.toBeInTheDocument();
    addPicture();
    expect(screen.getByText(PRESET_CONSENT_LINE)).toBeInTheDocument();
    await priced();
    expect((await started()).body).toMatchObject({ idea: '', pictures: [{ url: 'https://cdn.test/me.png', storagePath: 'user-1/me.png' }] });
    expect(screen.queryByAltText('Your picture')).not.toBeInTheDocument();
  });

  it('is back to asking once the picture is taken out', async () => {
    addPicture();
    await priced();
    fireEvent.click(screen.getByRole('button', { name: 'Remove the picture' }));
    await priced();
    expect(make()).toBeDisabled();
    expect(screen.getByLabelText('Add a picture')).toBeInTheDocument();
  });
});

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import McpGuide from '@/app/mcp/McpGuide';
import { PROMPTS } from '@/app/mcp/PromptCards';
import { CHATGPT_PLUGINS_URL, PLUGIN_SKILLS } from '@/app/mcp/client-setups';
import { MCP_CLIENT_TABS } from '@/app/mcp/mcp-clients';
import { mcpPageMetadata } from '@/app/mcp/mcp-page-copy';
import McpPage, { metadata } from '@/app/mcp/page';
import {
  MCP_CLIENT_IDS,
  MCP_CODEX_PLUGIN_INSTALL_COMMAND,
  MCP_CODEX_PLUGIN_MARKETPLACE_ADD_COMMAND,
  MCP_CURSOR_SKILLS_ADD_COMMAND,
  MCP_FORMER_PAGE_PATH,
  MCP_PAGE_PATH,
  MCP_PLUGIN_INSTALL_COMMAND,
  MCP_PLUGIN_MARKETPLACE_ADD_COMMAND,
  MCP_PLUGIN_REPOSITORY,
  MCP_PLUGIN_SERVER_LABEL,
  MCP_SERVER_URL,
  PENDING_CLIENT_ID_PREFIX,
  type McpClientIds,
  type McpClientSurface,
} from '@/lib/mcp-client-directory';

/** Two clients registered, three still waiting: the page draws both states at once. */
const MIXED_IDS: McpClientIds = {
  claude: 'claude-web-client-id',
  claudeCode: 'claude-code-client-id',
  chatgpt: `${PENDING_CLIENT_ID_PREFIX}CHATGPT`,
  codex: `${PENDING_CLIENT_ID_PREFIX}CODEX`,
  cursor: `${PENDING_CLIENT_ID_PREFIX}CURSOR`,
};

const ALL_REGISTERED: McpClientIds = {
  claude: 'claude-web-client-id',
  claudeCode: 'claude-code-client-id',
  chatgpt: 'chatgpt-client-id',
  codex: 'codex-client-id',
  cursor: 'cursor-client-id',
};

const CLAUDE_CODE_COMMAND =
  `claude mcp add --transport http --scope user --client-id claude-code-client-id --callback-port 8976 magicbooklet ${MCP_SERVER_URL}`;
const COPY_BLOCKED = 'Copying is blocked here. Select the text and copy it yourself.';
const SKILLS_DIR = path.join(process.cwd(), 'plugins/magicbooklet/skills');

/** An app's part of its panel, shown or not. */
function setup(surface: McpClientSurface): HTMLElement {
  const wrapper = document.querySelector<HTMLElement>(`[data-client="${surface}"]`);
  if (!wrapper) throw new Error(`no setup for ${surface}`);
  return wrapper;
}

const words = (element: HTMLElement) => (element.textContent ?? '').replace(/\s+/gu, ' ');
const tab = (name: string) => screen.getByRole('tab', { name });
const shownPanels = () => screen.getAllByRole('tabpanel').map((panel) => panel.id);
/** The values an app's setup gives to copy, in order, folded parts included. */
const copyLabels = (surface: McpClientSurface) =>
  within(setup(surface)).getAllByRole('region', { hidden: true }).map((code) => code.getAttribute('aria-label'));

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'clipboard');
  window.history.replaceState(null, '', '/');
});

describe('/mcp', () => {
  it('is indexable at its own canonical path, and its first address redirects to it for good', () => {
    expect(metadata.alternates?.canonical).toBe(MCP_PAGE_PATH);
    expect(MCP_PAGE_PATH).toBe('/mcp');
    expect(metadata.robots).toBeUndefined();

    // The config cannot import the constants, so they are held together here. The path is exact:
    // the posting connector's page under it stays where Claude's directory links to it.
    const config = readFileSync(path.join(process.cwd(), 'next.config.ts'), 'utf8');
    expect(config).toContain(`{ source: "${MCP_FORMER_PAGE_PATH}", destination: "${MCP_PAGE_PATH}", permanent: true }`);
    expect(MCP_FORMER_PAGE_PATH).toBe('/developers/mcp');
  });

  it('has a tab for each app, its setup drawn exactly when its client id is registered', () => {
    render(<McpPage />);

    expect(screen.getAllByRole('tab').map((element) => element.textContent)).toEqual(MCP_CLIENT_TABS.map((client) => client.name));
    expect(new Set(MCP_CLIENT_TABS.map((client) => client.surface))).toEqual(new Set(Object.keys(MCP_CLIENT_IDS)));
    for (const { surface } of MCP_CLIENT_TABS) {
      const pending = MCP_CLIENT_IDS[surface].startsWith(PENDING_CLIENT_ID_PREFIX);
      expect(setup(surface), surface).toHaveAttribute('data-client-state', pending ? 'pending' : 'available');
    }
    // A placeholder is never printed, in a command or anywhere else.
    expect(document.body.textContent).not.toContain(PENDING_CLIENT_ID_PREFIX);
  });

  it('opens on Claude, and a press shows another app’s setup, names it in the headline and keeps it in the address', () => {
    render(<McpGuide clientIds={ALL_REGISTERED} />);

    expect(screen.getByRole('heading', { level: 1, name: 'Create images and videos inside Claude' })).toBeInTheDocument();
    expect(tab('Claude')).toHaveAttribute('aria-selected', 'true');
    expect(shownPanels()).toEqual(['setup-claude']);
    expect(screen.getByRole('heading', { level: 2, name: 'Set up Claude' })).toBeInTheDocument();

    fireEvent.click(tab('Codex'));

    expect(screen.getByRole('heading', { level: 1, name: 'Create images and videos inside Codex' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(shownPanels()).toEqual(['setup-codex']);
    expect(screen.queryByRole('heading', { level: 2, name: 'Set up Claude' })).toBeNull();
    expect(window.location.hash).toBe('#codex');
    // Each tab names its panel and each panel its tab.
    for (const { anchor, name } of MCP_CLIENT_TABS) {
      expect(tab(name)).toHaveAttribute('aria-controls', `setup-${anchor}`);
      expect(document.getElementById(`setup-${anchor}`)).toHaveAttribute('aria-labelledby', `tab-${anchor}`);
    }
  });

  it('opens on the app its address names, follows the address, and falls back to Claude', () => {
    window.history.replaceState(null, '', '/mcp#claude-code');
    render(<McpGuide clientIds={ALL_REGISTERED} />);
    expect(shownPanels()).toEqual(['setup-claude-code']);

    act(() => {
      window.history.replaceState(null, '', '/mcp#cursor');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(shownPanels()).toEqual(['setup-cursor']);

    act(() => {
      window.history.replaceState(null, '', '/mcp#nothing-here');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(shownPanels()).toEqual(['setup-claude']);
    // A hash that opens a tab is no element's id: the browser would scroll the page to it.
    for (const { anchor } of MCP_CLIENT_TABS) expect(document.getElementById(anchor), anchor).toBeNull();

    // The server never sees the hash, so its HTML is Claude's, whatever the address says.
    window.history.replaceState(null, '', '/mcp#codex');
    expect(renderToString(<McpGuide clientIds={ALL_REGISTERED} />)).toMatch(/inside<!-- --> <span[^>]*>Claude<\/span>/u);
  });

  it('is one stop in the tab order, and the side arrows, Home and End move between the apps', () => {
    render(<McpGuide clientIds={ALL_REGISTERED} />);
    const stops = () => screen.getAllByRole('tab').filter((element) => element.tabIndex === 0).map((element) => element.textContent);

    tab('Claude').focus();
    fireEvent.keyDown(tab('Claude'), { key: 'ArrowRight' });
    expect(tab('ChatGPT')).toHaveFocus();
    expect(shownPanels()).toEqual(['setup-chatgpt']);
    expect(stops()).toEqual(['ChatGPT']);

    fireEvent.keyDown(tab('ChatGPT'), { key: 'End' });
    expect(tab('Cursor')).toHaveFocus();
    fireEvent.keyDown(tab('Cursor'), { key: 'ArrowRight' });
    expect(tab('Claude')).toHaveFocus();

    // Up and Down still scroll the page.
    fireEvent.keyDown(tab('Claude'), { key: 'ArrowDown' });
    expect(tab('Claude')).toHaveAttribute('aria-selected', 'true');
  });

  it('sets Claude up in three steps: the id, Claude’s own window already filled in, and where the id goes', () => {
    render(<McpGuide clientIds={ALL_REGISTERED} />);
    const claude = setup('claude');

    expect(within(claude).getByText('claude-web-client-id')).toBeInTheDocument();
    const add = within(claude).getByRole('link', { name: /^Add to Claude/u });
    const url = new URL(add.getAttribute('href') ?? '');
    expect(`${url.origin}${url.pathname}`).toBe('https://claude.ai/customize/connectors');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      modal: 'add-custom-connector',
      connectorName: 'Magic Booklet',
      connectorUrl: MCP_SERVER_URL,
    });
    expect(add).toHaveAttribute('target', '_blank');
    expect(add).toHaveAttribute('rel', 'noopener noreferrer');
    // The link has no field for the id, so the page says where to paste it, in both wordings of Claude's window.
    expect(words(claude)).toMatch(/Open Advanced settings \(or, .* choose Use your own OAuth client\), paste the client ID and leave the secret blank\./u);
    expect(words(claude)).toContain('Choose Add, then Connect, and allow Claude on Magic Booklet.');
    // The way by hand is folded under it, with the server's address.
    expect(copyLabels('claude')).toEqual(['the Claude client ID', 'the Claude server URL']);
    expect(words(claude)).toContain('open Customize → Connectors and choose Add custom connector');
    expect(words(claude)).toContain('also works in Claude Desktop and the Claude mobile apps');
  });

  it('gives ChatGPT the steps its sign-in needs', () => {
    render(<McpGuide clientIds={ALL_REGISTERED} />);
    const chatgpt = setup('chatgpt');

    expect(within(chatgpt).getByRole('link', { name: /^Open ChatGPT Plugins/u, hidden: true })).toHaveAttribute('href', CHATGPT_PLUGINS_URL);
    expect(copyLabels('chatgpt')).toEqual(['the ChatGPT server URL', 'the ChatGPT client ID']);
    expect(within(chatgpt).getByText('chatgpt-client-id')).toBeInTheDocument();
    // The client id goes under Advanced OAuth settings, with no secret and token method none.
    expect(words(chatgpt)).toContain('choose OAuth, open Advanced OAuth settings and enter this client ID. Leave the client secret empty and the token endpoint auth method on none.');
    expect(words(chatgpt)).toContain('choose Create as a plugin');
    expect(words(chatgpt)).toContain('In a workspace, its settings decide whether custom servers are allowed.');
    // The app's own authorization server offers ChatGPT only the scope mcp, so there is no
    // offline_access left to untick, as there was under Supabase's (runbook, "Registered clients").
    expect(words(chatgpt)).not.toContain('offline_access');
  });

  it('leads Claude Code with the plugin, and folds the server alone under it', () => {
    render(<McpGuide clientIds={ALL_REGISTERED} />);
    const claudeCode = setup('claudeCode');

    const [steps] = within(claudeCode).getAllByRole('list', { hidden: true });
    expect(within(steps).getAllByRole('region', { hidden: true }).map((code) => code.textContent))
      .toEqual([MCP_PLUGIN_MARKETPLACE_ADD_COMMAND, MCP_PLUGIN_INSTALL_COMMAND]);
    expect(within(steps).getAllByText(/^\d$/u).map((number) => number.textContent)).toEqual(['1', '2', '3']);
    // /mcp lists the plugin's server under the plugin's name, so the step gives that label whole.
    expect(MCP_PLUGIN_SERVER_LABEL).toBe('plugin:magicbooklet:magicbooklet');
    expect(words(steps)).toContain('run /mcp, pick plugin:magicbooklet:magicbooklet and choose Authenticate.');

    const alone = within(claudeCode).getByText('Add the server alone').closest('details');
    expect(alone).not.toHaveAttribute('open');
    // User scope: the server is there in every project, not only the folder the command ran in.
    expect(within(alone!).getByText(CLAUDE_CODE_COMMAND)).toBeInTheDocument();
    // A lone step is not numbered.
    expect(within(alone!).queryByText(/^\d$/u)).toBeNull();
    // With both installed Claude Code keeps one server, the command's, so no second sign-in is claimed.
    expect(words(alone!)).toContain('there it is listed as magicbooklet, beside the plugin too. Skip this if you have the plugin, which already carries the server.');
    expect(words(claudeCode)).not.toMatch(/not both|sign in again/u);
    expect(words(claudeCode)).toContain('port 8976');
  });

  it('leads Codex with the plugin too, whose port is pinned, and folds the server and its config under it', () => {
    render(<McpGuide clientIds={ALL_REGISTERED} />);
    const codex = setup('codex');

    const [steps] = within(codex).getAllByRole('list', { hidden: true });
    expect(within(steps).getAllByRole('region', { hidden: true }).map((code) => code.textContent))
      .toEqual([MCP_CODEX_PLUGIN_MARKETPLACE_ADD_COMMAND, MCP_CODEX_PLUGIN_INSTALL_COMMAND, 'codex mcp login magicbooklet']);
    expect(MCP_CODEX_PLUGIN_MARKETPLACE_ADD_COMMAND).toBe(MCP_PLUGIN_MARKETPLACE_ADD_COMMAND.replace(/^claude /u, 'codex '));

    const alone = within(codex).getByText('Add the server without the plugin').closest('details')!;
    expect(within(alone).getByText(`codex mcp add magicbooklet --url ${MCP_SERVER_URL} --oauth-client-id codex-client-id`)).toBeInTheDocument();
    expect(within(alone).getByText(/callback_port = 8977/u)).toBeInTheDocument();
    expect(words(alone)).toContain('Use this or the plugin, not both');
    expect(words(codex)).toContain('port 8977');
  });

  it('gives Cursor its config with a static client id, and the skills by themselves', () => {
    render(<McpGuide clientIds={ALL_REGISTERED} />);
    const cursor = setup('cursor');

    expect(within(cursor).getByText(/"CLIENT_ID": "cursor-client-id"/u)).toBeInTheDocument();
    // -y adds them all: a subset would leave one skill's hand-over to another with nothing to follow.
    expect(MCP_CURSOR_SKILLS_ADD_COMMAND).toBe(`npx skills add ${MCP_PLUGIN_REPOSITORY} -a cursor -y`);
    expect(within(cursor).getByText(MCP_CURSOR_SKILLS_ADD_COMMAND)).toBeInTheDocument();
    expect(words(cursor)).toContain('run this in a project, or add -g to it to have them in every project');
  });

  it('says what each of the plugin’s skills does, for the apps that get them', () => {
    // The page counts them in words ("six ready-made skills"), so a seventh fails here first.
    expect(PLUGIN_SKILLS).toHaveLength(6);
    expect(PLUGIN_SKILLS.map((skill) => skill.name).sort()).toEqual(readdirSync(SKILLS_DIR).sort());

    render(<McpGuide clientIds={ALL_REGISTERED} />);
    for (const surface of ['claudeCode', 'codex', 'cursor'] as const) {
      const skills = within(setup(surface)).getByText('What the six skills do').closest('details')!;
      for (const { name, does } of PLUGIN_SKILLS) expect(words(skills), `${surface} ${name}`).toContain(`${name}: ${does}`);
      expect(words(setup(surface))).toContain('six ready-made skills');
    }
    for (const surface of ['claude', 'chatgpt'] as const) expect(words(setup(surface))).not.toMatch(/skill/u);
  });

  it('shows a waiting app as coming, with no command and no example, and never as connectable in the snippet', () => {
    render(<McpGuide clientIds={MIXED_IDS} />);

    for (const surface of ['chatgpt', 'codex', 'cursor'] as const) {
      const waiting = setup(surface);
      expect(waiting, surface).toHaveAttribute('data-client-state', 'pending');
      expect(within(waiting).getByText('Coming soon')).toBeInTheDocument();
      expect(within(waiting).queryAllByRole('button', { hidden: true }), surface).toEqual([]);
      expect(within(waiting).queryAllByRole('link', { hidden: true }), surface).toEqual([]);
      expect(words(waiting)).not.toMatch(/codex mcp|mcpServers|OAuth|Then ask/u);
    }
    expect(document.body.textContent).not.toContain(PENDING_CLIENT_ID_PREFIX);

    const mixed = mcpPageMetadata({ ...ALL_REGISTERED, chatgpt: `${PENDING_CLIENT_ID_PREFIX}CHATGPT` });
    expect(mixed.description).toMatch(/^Connect Claude, Codex or Cursor \(ChatGPT soon\) to Magic Booklet’s MCP server: /u);
    expect(mixed.keywords).not.toContain('ChatGPT MCP connector');
    expect(mixed.keywords).toEqual(expect.arrayContaining(['Claude custom connector', 'Claude Code MCP', 'Codex MCP', 'Cursor MCP']));
    expect(metadata.description).toBe(mcpPageMetadata(MCP_CLIENT_IDS).description);
  });

  it('shows an example in each app that asks the price, waits for the yes and only then makes it', () => {
    render(<McpGuide clientIds={ALL_REGISTERED} />);

    for (const { surface, name } of MCP_CLIENT_TABS) {
      const example = words(setup(surface));
      // The chat stops at the finished clip; the terminal's yes was to post it too.
      const where = ['claude', 'chatgpt'].includes(surface) ? 'In your library' : 'On your profile';
      const order = [`Then ask ${name}`, 'Example', 'credit', 'Shall I make it?', 'Yes', where].map((part) => example.indexOf(part));
      expect(order.every((at) => at >= 0), `${name}: ${order.join(' ')}`).toBe(true);
      expect([...order].sort((a, b) => a - b), name).toEqual(order);
    }
  });

  it('gives six prompts that ask before anything is spent or posted, and none that leans on what is not in a new chat', () => {
    render(<McpGuide clientIds={ALL_REGISTERED} />);

    expect(PROMPTS).toHaveLength(6);
    for (const { title, prompt } of PROMPTS) {
      expect(screen.getByRole('heading', { level: 3, name: title })).toBeInTheDocument();
      expect(screen.getByText(prompt)).toBeInTheDocument();
      // Each names the product, so an agent with many tools knows whose to use.
      expect(prompt, title).toContain('Magic Booklet');
      // Not every app can hand a server a file dropped into the conversation.
      expect(prompt, title).not.toMatch(/attach(?:ed)? (?:photo|picture|image|file)|this (?:photo|picture|image)/iu);
      // Nor has anything been said yet: its button opens an empty chat.
      expect(prompt, title).not.toMatch(/\b(?:we|just|above|earlier|again|this chat)\b/iu);
      if (/\b(?:make|plan)\b/iu.test(title)) expect(prompt, title).toMatch(/Tell me the price (?:first|before you make anything)\.$/u);
      if (/\b(?:post|share)\b/iu.test(title)) expect(prompt, title).toMatch(/before you post\.$/u);
    }
    // The video card's title does not say "make", so it is named here.
    expect(PROMPTS.find((entry) => entry.title === 'Turn a picture into a video')?.prompt).toMatch(/Tell me the price first\.$/u);
    // Staging spends nothing, so it asks for the link instead of a price.
    expect(PROMPTS.find((entry) => entry.title === 'Stage a shot in 3D')?.prompt).toMatch(/Give me the link to watch it move\.$/u);
  });

  it('opens a prompt in the chosen app where it has a page for it, and copies it everywhere', async () => {
    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);
    render(<McpGuide clientIds={ALL_REGISTERED} />);
    const { title, prompt } = PROMPTS[0];

    const inClaude = screen.getByRole('link', { name: new RegExp(`^Try in Claude: ${title}`, 'u') });
    expect(new URL(inClaude.getAttribute('href') ?? '').searchParams.get('q')).toBe(prompt);
    expect(inClaude.getAttribute('href')).toMatch(/^https:\/\/claude\.ai\/new\?q=/u);
    expect(inClaude).toHaveAttribute('rel', 'noopener noreferrer');

    fireEvent.click(tab('ChatGPT'));
    const inChatGpt = screen.getByRole('link', { name: new RegExp(`^Try in ChatGPT: ${title}`, 'u') });
    expect(inChatGpt.getAttribute('href')).toMatch(/^https:\/\/chatgpt\.com\/\?q=/u);
    expect(new URL(inChatGpt.getAttribute('href') ?? '').searchParams.get('q')).toBe(prompt);

    // An app on the person's own computer has no such page, so its cards only copy.
    fireEvent.click(tab('Claude Code'));
    expect(screen.queryAllByRole('link', { name: /^Try in/u })).toEqual([]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: `Copy prompt: ${title}` }));
    });
    expect(writeText).toHaveBeenCalledWith(prompt);
    expect(screen.getByRole('button', { name: `Copied: ${title}` })).toBeInTheDocument();
    expect(screen.getByText(`Copied the prompt “${title}” to your clipboard.`)).toBeInTheDocument();
  });

  it('copies from the icon beside the link too, under the name the button has in words', async () => {
    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);
    render(<McpGuide clientIds={ALL_REGISTERED} />);
    const { title, prompt } = PROMPTS[0];

    const copy = screen.getByRole('button', { name: `Copy prompt: ${title}` });
    expect(copy).toHaveTextContent('');
    await act(async () => {
      fireEvent.click(copy);
    });
    expect(writeText).toHaveBeenCalledWith(prompt);
    expect(screen.getByRole('button', { name: `Copied: ${title}` })).toBe(copy);
  });

  it('names every copy button and code scroller apart, and lets the keyboard reach each scroller', () => {
    render(<McpGuide clientIds={ALL_REGISTERED} />);

    const buttons = screen.getAllByRole('button', { name: /^Copy /u, hidden: true }).map((button) => button.getAttribute('aria-label') ?? button.textContent);
    expect(new Set(buttons).size, 'two copy buttons read the same').toBe(buttons.length);
    expect(buttons).toEqual(expect.arrayContaining(['Copy the server URL', 'Copy the Claude server URL', 'Copy the ChatGPT server URL']));

    const scrollers = screen.getAllByRole('region', { hidden: true }).filter((region) => region.tagName === 'PRE');
    expect(scrollers).toHaveLength(buttons.length - PROMPTS.length);
    for (const scroller of scrollers) {
      expect(scroller).toHaveAttribute('tabindex', '0');
      expect(scroller.getAttribute('aria-label')).toBeTruthy();
    }
  });

  it('copies a command, says so, and returns to Copy after two seconds', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);
    window.history.replaceState(null, '', '/mcp#claude-code');
    render(<McpGuide clientIds={MIXED_IDS} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy the plugin install command' }));
    });

    expect(writeText).toHaveBeenCalledWith(MCP_PLUGIN_INSTALL_COMMAND);
    expect(screen.getByRole('button', { name: 'Copied the plugin install command' })).toBeInTheDocument();
    expect(screen.getByText('Copied the plugin install command to your clipboard.')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole('button', { name: 'Copy the plugin install command' })).toBeInTheDocument();
  });

  it('keeps the copy-by-hand message until the focus leaves the block or the next press', async () => {
    vi.useFakeTimers();
    stubClipboard(async () => {
      throw new Error('NotAllowedError');
    });
    render(<McpGuide clientIds={MIXED_IDS} />);
    const button = screen.getByRole('button', { name: 'Copy the server URL' });

    await act(async () => {
      fireEvent.click(button);
    });
    expect(screen.getByText(COPY_BLOCKED)).toBeInTheDocument();

    // It does not time out, and selecting the text in the scroller keeps it.
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    fireEvent.blur(button, { relatedTarget: screen.getByRole('region', { name: 'the server URL' }) });
    expect(screen.getByText(COPY_BLOCKED)).toBeInTheDocument();

    // Moving on to anything outside the block clears it.
    fireEvent.blur(button, { relatedTarget: document.body });
    expect(screen.queryByText(COPY_BLOCKED)).toBeNull();
  });

  it('says what stays in the creator’s hands: the price, the yes to each app, and the one charge with no price step', () => {
    render(<McpGuide clientIds={ALL_REGISTERED} />);

    const controls = screen.getByRole('heading', { level: 3, name: 'You approve each app' }).closest('article')!.parentElement!;
    expect(within(controls).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent))
      .toEqual(['The price comes first', 'You approve each app', 'Disconnect any time', 'A one-hour sign-in']);
    expect(words(controls)).toContain('The run is never charged more than that, and one that fails gives its credits back by itself.');
    expect(within(controls).getByRole('link', { name: 'Connected apps' })).toHaveAttribute('href', '/profile/edit');
    // Prompt enhancement is a fixed charge without a quote, which the page has to say.
    expect(screen.getByText(/or enhances a prompt, a fixed 2 credits a call\.$/u)).toBeInTheDocument();
    // A price for a resource is never the agent's to set.
    expect(screen.getByText(/free or at a price you approve\. It never chooses a price for you\.$/u)).toBeInTheDocument();
    // Media made elsewhere: a link from every app, a file only from those that run commands on the computer.
    expect(screen.getByText(/^Yes\. Give it the link of a picture or a video .* Claude Code, Codex and Cursor can also send a file from your computer\.$/u)).toBeInTheDocument();
  });

  it('describes the FAQ it shows in its structured data', () => {
    const { container } = render(<McpGuide clientIds={MIXED_IDS} />);

    const scripts = [...container.querySelectorAll('script[type="application/ld+json"]')]
      .map((script) => JSON.parse(script.textContent ?? 'null') as unknown);
    const faq = scripts.flat().find((entry) => (entry as { '@type'?: string })['@type'] === 'FAQPage') as
      | { mainEntity: Array<{ name: string }> }
      | undefined;
    expect(faq?.mainEntity.map((question) => question.name)).toEqual(
      screen.getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent)
        .filter((text) => text?.endsWith('?')),
    );
  });
});

import { MessageCircle, MousePointer2, SquareTerminal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import type { McpClientSurface } from '@/lib/mcp-client-directory';

/**
 * An app's tile: a drawing of what the app is (a chat, a terminal, an editor's pointer) on its
 * maker's colour, never its logo, as the Made With tiles stand for a tool by its colour and
 * initials (`ugc-mobile/lib/source-tool-brand/`, where ChatGPT's green comes from).
 */
const MARKS: Readonly<Record<McpClientSurface, { icon: LucideIcon; fill: string }>> = {
  claude: { icon: MessageCircle, fill: '#D97757' },
  chatgpt: { icon: MessageCircle, fill: '#10A37F' },
  claudeCode: { icon: SquareTerminal, fill: '#D97757' },
  codex: { icon: SquareTerminal, fill: '#10A37F' },
  cursor: { icon: MousePointer2, fill: '#3A3A40' },
};

export default function ClientMark({ surface }: { surface: McpClientSurface }) {
  const { icon: Icon, fill } = MARKS[surface];

  return (
    <span
      aria-hidden
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white"
      style={{ backgroundColor: fill }}
    >
      <Icon className="h-4 w-4" />
    </span>
  );
}

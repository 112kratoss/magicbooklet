'use client';

import { useState } from 'react';
import { TriangleAlert } from 'lucide-react';

import { Button, StatusCallout } from '@/components/DesignSystem';
import { LAYOUT_STUDIO_WORDS, layoutSaveNotice, type LayoutSaveNoticeAction } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioActions } from '@/lib/use-layout-studio';

import { STUDIO_CONFLICT_STYLE } from './layout-studio-styles';

/**
 * Over the 3D view, why the layout is not stored and what can be done: a newer version on the
 * server, a layout deleted elsewhere, a save the server refused. A save that only failed is the
 * bar's to say. A button is held while its request is on its way, so a second press asks nothing.
 */
export default function LayoutSaveNotice() {
  const { saves } = useLayoutStudioActions();
  const saveState = useLayoutStudio((state) => state.saveState);
  const saveProblem = useLayoutStudio((state) => state.saveProblem);
  const [newer, setNewer] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [busy, setBusy] = useState<LayoutSaveNoticeAction | null>(null);

  const notice = layoutSaveNotice({ saveState, saveProblem }, newer);
  if (!notice) return null;

  const run = async (action: LayoutSaveNoticeAction): Promise<void> => {
    if (busy) return;
    setBusy(action);
    try {
      if (action === 'loadNewer') {
        setNewer('loading');
        setNewer((await saves.loadNewer()) === 'failed' ? 'failed' : 'idle');
      } else if (action === 'keepMine') {
        setNewer('idle');
        await saves.keepMineAsCopy();
      } else await saves.retry();
    } finally {
      setBusy(null);
    }
  };

  const labels: Record<LayoutSaveNoticeAction, string> = {
    loadNewer: LAYOUT_STUDIO_WORDS.changedElsewhere.loadNewer,
    keepMine: LAYOUT_STUDIO_WORDS.changedElsewhere.keepMine,
    saveAgain: LAYOUT_STUDIO_WORDS.bar.saveAgain,
  };
  const kind = saveState === 'conflict' ? 'conflict' : saveProblem?.kind === 'missing' ? 'missing' : 'refused';

  return (
    <div style={STUDIO_CONFLICT_STYLE} data-layout-studio-save-notice={kind} {...(kind === 'conflict' ? { 'data-layout-studio-conflict': '' } : {})}>
      <StatusCallout
        tone={notice.tone}
        icon={TriangleAlert}
        title={notice.title}
        body={notice.body}
        action={
          notice.actions.length > 0 ? (
            <div className="flex items-center gap-2">
              {notice.actions.map((action, index) => (
                <Button
                  key={action}
                  variant={index === 0 ? 'primary' : 'secondary'}
                  disabled={busy !== null}
                  pending={busy === action}
                  onClick={() => void run(action)}
                >
                  {labels[action]}
                </Button>
              ))}
            </div>
          ) : undefined
        }
      />
    </div>
  );
}

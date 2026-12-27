import { Text } from '@/components/DesignSystem';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';

import EditDialog from './EditDialog';
import { EDIT_BETWEEN_STYLE, EDIT_KEY_STYLE, EDIT_TIGHT_STACK_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.keys;

export default function EditKeys({ onClose }: { onClose: () => void }) {
  return (
    <EditDialog name="keys" title={words.title} closeLabel={words.close} onClose={onClose}>
      <dl style={{ ...EDIT_TIGHT_STACK_STYLE, paddingBottom: '0.5rem' }}>
        {words.list.map(([key, what]) => (
          <div key={key} style={{ ...EDIT_BETWEEN_STYLE, flexDirection: 'row-reverse' }}>
            <dt style={EDIT_KEY_STYLE}>{key}</dt>
            <dd><Text as="span" variant="bodySm" className="text-[var(--ui-text-primary)]">{what}</Text></dd>
          </div>
        ))}
      </dl>
    </EditDialog>
  );
}

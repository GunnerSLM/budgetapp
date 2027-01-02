import { Modal } from './ui';
import { KEYBOARD_SHORTCUTS } from '../lib/keyboardShortcuts';

export function ShortcutsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Keyboard Shortcuts"
      subtitle="Navigate faster without leaving the keyboard"
      maxWidth="max-w-md"
    >
      <ul className="divide-y divide-border-soft">
        {KEYBOARD_SHORTCUTS.map((shortcut) => (
          <li
            key={shortcut.key}
            className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0"
          >
            <div className="min-w-0">
              <div className="text-sm font-medium text-ink">{shortcut.description}</div>
              <div className="text-xs text-ink-muted">{shortcut.scope}</div>
            </div>
            <kbd className="inline-flex min-w-[2rem] shrink-0 items-center justify-center rounded-lg border border-border-soft bg-surface-subtle px-2 py-1 font-mono text-xs font-semibold text-ink">
              {shortcut.key}
            </kbd>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

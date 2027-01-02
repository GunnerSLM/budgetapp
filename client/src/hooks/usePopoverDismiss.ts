import { useEffect, useRef, type RefObject } from 'react';
import { registerEscapeLayer } from '../lib/escapeStack';

/**
 * Registers an Escape-key dismiss layer while `active` is true.
 * Layers dismiss in LIFO order before underlying modals/drawers.
 */
export function useEscapeLayer(active: boolean, onDismiss: () => void) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (!active) return;
    return registerEscapeLayer(() => onDismissRef.current());
  }, [active]);
}

/**
 * Dismisses a popover on outside pointer down or Escape key press.
 */
export function usePopoverDismiss(
  isOpen: boolean,
  containerRef: RefObject<HTMLElement | null>,
  onClose: () => void,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEscapeLayer(isOpen, onClose);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        onCloseRef.current();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isOpen, containerRef]);
}

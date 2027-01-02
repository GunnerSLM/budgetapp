export interface EscapeKeyEventLike {
  key: string;
  preventDefault: () => void;
  stopPropagation: () => void;
}

interface EscapeLayer {
  onDismiss: () => void;
}

const escapeLayers: EscapeLayer[] = [];
let listenerAttached = false;

export function handleEscapeKeyDown(event: EscapeKeyEventLike): boolean {
  if (event.key !== 'Escape') return false;
  const top = escapeLayers[escapeLayers.length - 1];
  if (!top) return false;
  event.preventDefault();
  event.stopPropagation();
  top.onDismiss();
  return true;
}

function onWindowKeyDown(event: KeyboardEvent) {
  handleEscapeKeyDown(event);
}

/**
 * Registers a LIFO Escape-key dismiss handler on the shared capture-phase
 * window listener so nested popovers/listboxes dismiss before parent modals.
 */
export function registerEscapeLayer(onDismiss: () => void): () => void {
  const layer: EscapeLayer = { onDismiss };
  escapeLayers.push(layer);

  if (!listenerAttached && typeof window !== 'undefined') {
    window.addEventListener('keydown', onWindowKeyDown, true);
    listenerAttached = true;
  }

  return () => {
    const idx = escapeLayers.lastIndexOf(layer);
    if (idx !== -1) {
      escapeLayers.splice(idx, 1);
    }
    if (escapeLayers.length === 0 && listenerAttached && typeof window !== 'undefined') {
      window.removeEventListener('keydown', onWindowKeyDown, true);
      listenerAttached = false;
    }
  };
}

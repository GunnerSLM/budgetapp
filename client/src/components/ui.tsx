import React, { useEffect, useId, useRef } from 'react';
import { AlertCircle, RefreshCw, X } from 'lucide-react';
import { registerEscapeLayer } from '../lib/escapeStack';
export { DEFAULT_CATEGORY_COLOR } from '../lib/donutChart';

export function Card({
  className = '',
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-2xl border border-border-soft bg-surface shadow-[0_1px_2px_rgba(31,30,28,0.03)] ${className}`}
    >
      {children}
    </div>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
}) {
  const variants: Record<ButtonVariant, string> = {
    primary: 'bg-sage text-white hover:opacity-92 disabled:opacity-50',
    secondary:
      'border border-border-soft bg-surface text-ink hover:bg-surface-subtle disabled:opacity-50',
    ghost: 'text-ink-muted hover:text-ink hover:bg-surface-subtle disabled:opacity-50',
    danger: 'bg-terracotta-soft text-terracotta hover:opacity-90 disabled:opacity-50',
  };
  const sizes = {
    sm: 'px-3 py-1.5 text-xs rounded-xl',
    md: 'px-4 py-2 text-sm rounded-xl',
  };

  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 font-medium transition-colors cursor-pointer disabled:cursor-not-allowed ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    />
  );
}

export function Input({
  className = '',
  ...props
}: React.ComponentProps<'input'>) {
  return (
    <input
      className={`w-full rounded-xl border border-border-soft bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted/70 focus:border-sage focus:outline-none focus:ring-2 focus:ring-sage/15 ${className}`}
      {...props}
    />
  );
}

export function Select({
  className = '',
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`w-full rounded-xl border border-border-soft bg-surface px-3 py-2 text-sm text-ink focus:border-sage focus:outline-none focus:ring-2 focus:ring-sage/15 ${className}`}
      {...props}
    >
      {children}
    </select>
  );
}

export function Label({
  className = '',
  children,
  htmlFor,
}: {
  className?: string;
  children: React.ReactNode;
  htmlFor?: string;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className={`block text-xs font-medium text-ink-muted mb-1.5 ${className}`}
    >
      {children}
    </label>
  );
}

export function Badge({
  tone = 'neutral',
  className = '',
  children,
}: {
  tone?: 'neutral' | 'sage' | 'amber' | 'terracotta';
  className?: string;
  children: React.ReactNode;
}) {
  const tones = {
    neutral: 'bg-surface-subtle text-ink-muted',
    sage: 'bg-sage-soft text-sage',
    amber: 'bg-amber-soft text-amber',
    terracotta: 'bg-terracotta-soft text-terracotta',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

// Shared overlay stack so Escape only closes the topmost modal/drawer
// and body scroll lock is restored cleanly when the last overlay closes.
const overlayStack: symbol[] = [];

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function useAccessibleOverlay(
  open: boolean,
  onClose: () => void,
  containerRef: React.RefObject<HTMLDivElement | null>,
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    const token = Symbol('overlay');
    const previouslyFocused = document.activeElement as HTMLElement | null;
    overlayStack.push(token);

    const prevOverflow = document.body.style.overflow;
    if (overlayStack.length === 1) {
      document.body.style.overflow = 'hidden';
    }

    // Move focus inside dialog if focus is not already inside
    const frame = window.requestAnimationFrame(() => {
      const el = containerRef.current;
      if (el && !el.contains(document.activeElement)) {
        const focusables = el.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
        if (focusables.length > 0) {
          focusables[0].focus();
        } else {
          el.focus();
        }
      }
    });

    const unregisterEscape = registerEscapeLayer(() => onCloseRef.current());

    const onKeyDown = (e: KeyboardEvent) => {
      const isTopmost = overlayStack[overlayStack.length - 1] === token;
      if (!isTopmost) return;

      if (e.key === 'Tab' && containerRef.current) {
        const focusables = Array.from(
          containerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((node) => node.offsetParent !== null);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !containerRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !containerRef.current.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);

    return () => {
      window.cancelAnimationFrame(frame);
      unregisterEscape();
      window.removeEventListener('keydown', onKeyDown, true);
      const idx = overlayStack.lastIndexOf(token);
      if (idx !== -1) overlayStack.splice(idx, 1);
      if (overlayStack.length === 0) {
        document.body.style.overflow = prevOverflow;
      }
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
      }
    };
  }, [open, containerRef]);
}

export function QueryErrorState({
  title = 'Unable to load data',
  error,
  onRetry,
}: {
  title?: string;
  error?: unknown;
  onRetry?: () => void;
}) {
  const message =
    error instanceof Error ? error.message : 'Something went wrong while fetching data.';
  return (
    <Card className="p-8 text-center">
      <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-terracotta-soft text-terracotta">
        <AlertCircle className="h-5 w-5" />
      </div>
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      <p className="mt-1 text-sm text-ink-muted">{message}</p>
      {onRetry && (
        <div className="mt-4">
          <Button variant="secondary" size="sm" onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" />
            Try again
          </Button>
        </div>
      )}
    </Card>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = 'max-w-lg',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  useAccessibleOverlay(open, onClose, containerRef);

  if (!open) return null;

  return (
    <div
      data-overlay-open="true"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 p-0 backdrop-blur-[2px] md:items-center md:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`flex w-full ${maxWidth} max-md:max-w-none max-h-[92dvh] md:max-h-[90dvh] flex-col rounded-t-2xl rounded-b-none border-t border-border-soft bg-surface shadow-2xl focus:outline-none md:rounded-2xl md:border md:shadow-xl`}
      >
        <div
          className="mx-auto mt-3 mb-1 h-1 w-10 shrink-0 rounded-full bg-border-soft md:hidden"
          aria-hidden="true"
        />
        <div className="flex shrink-0 items-start justify-between gap-4 px-5 pt-3 pb-4 md:px-6 md:pt-6 md:pb-5">
          <div>
            <h2 id={titleId} className="text-lg font-semibold text-ink">
              {title}
            </h2>
            {subtitle && <p className="text-xs text-ink-muted mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 -mr-2 -mt-1 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer md:h-auto md:w-auto md:mr-0 md:mt-0 md:rounded-lg md:p-1.5"
            aria-label="Close modal"
          >
            <X className="h-5 w-5 md:h-4 md:w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:px-6 md:pb-6">
          {children}
        </div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Delete',
  isPending = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  isPending?: boolean;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-md">
      <p className="text-sm text-ink-muted leading-relaxed">{message}</p>
      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        <Button
          variant="secondary"
          onClick={onClose}
          disabled={isPending}
          className="w-full min-h-[44px] sm:w-auto sm:min-h-0"
        >
          Cancel
        </Button>
        <Button
          variant="danger"
          onClick={onConfirm}
          disabled={isPending}
          className="w-full min-h-[44px] sm:w-auto sm:min-h-0"
        >
          {isPending ? 'Working...' : confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  useAccessibleOverlay(open, onClose, containerRef);

  if (!open) return null;

  return (
    <div
      data-overlay-open="true"
      className="fixed inset-0 z-50 flex justify-end bg-black/30 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex h-[100dvh] w-full max-w-md flex-col border-l border-border-soft bg-surface shadow-2xl focus:outline-none"
      >
        <div className="flex shrink-0 items-start justify-between gap-4 px-5 pt-[calc(1.25rem+env(safe-area-inset-top))] pb-4 sm:px-6 sm:pt-6 sm:pb-5">
          <div>
            <h2 id={titleId} className="text-lg font-semibold text-ink">
              {title}
            </h2>
            {subtitle && <p className="text-xs text-ink-muted mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 -mr-2 -mt-1 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer sm:h-auto sm:w-auto sm:mr-0 sm:mt-0 sm:rounded-lg sm:p-1.5"
            aria-label="Close drawer"
          >
            <X className="h-5 w-5 sm:h-4 sm:w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-6 sm:pb-6">
          {children}
        </div>
      </div>
    </div>
  );
}

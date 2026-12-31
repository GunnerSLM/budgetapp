import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, RotateCcw } from 'lucide-react';
import { useToast } from './ToastProvider';

const GITHUB_REPO_URL = 'https://github.com/GunnerSLM/budgetapp';

export function DemoTopBar() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [isResetting, setIsResetting] = useState(false);

  const performDemoReset = async () => {
    const { resetDemoState } = await import('../demo/transport');
    resetDemoState();
    await queryClient.resetQueries();
  };

  // Reset ephemeral demo state silently when the browser restores the page from bfcache
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      void performDemoReset().catch(() => {
        // Ignore transient reset errors on bfcache restore
      });
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [queryClient]);

  const handleResetDemo = async () => {
    if (isResetting) return;
    setIsResetting(true);
    try {
      await performDemoReset();
      showToast('Demo data reset to fresh 12-month sample.', 'success');
    } catch {
      showToast('Could not reset demo data.', 'error');
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <div
      role="region"
      aria-label="Project Demo bar"
      data-demo-top-bar="true"
      className="sticky top-0 z-50 flex h-10 w-full items-center justify-between gap-2 border-b border-demo-bar-border bg-demo-bar-bg px-3 text-xs text-demo-bar-ink sm:px-4"
    >
      <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
        <a
          href="../../"
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 font-medium text-demo-bar-ink transition-colors hover:bg-demo-bar-hover"
        >
          <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="whitespace-nowrap">Back to Poster</span>
        </a>
        <span
          className="hidden shrink-0 items-center rounded-full border border-demo-bar-badge-border bg-demo-bar-badge-bg px-2 py-0.5 text-[11px] font-medium text-demo-bar-badge-ink sm:inline-flex"
        >
          Interactive Demo
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={() => void handleResetDemo()}
          disabled={isResetting}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-demo-bar-btn-border bg-demo-bar-btn-bg px-2 py-1 font-medium text-demo-bar-ink transition-colors hover:bg-demo-bar-btn-hover disabled:opacity-60"
        >
          <RotateCcw
            className={`h-3 w-3 shrink-0 ${isResetting ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span className="whitespace-nowrap">Reset Demo</span>
        </button>

        <a
          href={GITHUB_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-1 font-medium text-demo-bar-ink-muted transition-colors hover:bg-demo-bar-hover hover:text-demo-bar-ink"
        >
          <span className="whitespace-nowrap">GitHub</span>
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

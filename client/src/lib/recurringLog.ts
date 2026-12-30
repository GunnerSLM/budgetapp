import type { ToastTone } from '../components/ToastProvider';

export interface RecurringLogTarget {
  id: string;
  name: string;
}

export interface RecurringLogDeps {
  logMutation: (id: string) => Promise<unknown>;
  setLoggingId: (id: string | null) => void;
  showToast: (message: string, tone?: ToastTone) => void;
}

export async function runRecurringLog(
  item: RecurringLogTarget,
  deps: RecurringLogDeps,
): Promise<boolean> {
  deps.setLoggingId(item.id);
  try {
    await deps.logMutation(item.id);
    deps.showToast(`Logged "${item.name}"`, 'success');
    return true;
  } catch (err) {
    deps.showToast(err instanceof Error ? err.message : 'Failed to log recurring item', 'error');
    return false;
  } finally {
    deps.setLoggingId(null);
  }
}

import { useCallback, useState } from 'react';
import { useLogRecurring } from './useApi';
import { useToast } from '../components/ToastProvider';
import { runRecurringLog, type RecurringLogTarget } from '../lib/recurringLog';

export function useRecurringLogger() {
  const logRecurring = useLogRecurring();
  const { showToast } = useToast();
  const [loggingId, setLoggingId] = useState<string | null>(null);

  const logItem = useCallback(
    (item: RecurringLogTarget) =>
      runRecurringLog(item, {
        logMutation: (id) => logRecurring.mutateAsync({ id }),
        setLoggingId,
        showToast,
      }),
    [logRecurring, showToast],
  );

  return { loggingId, logItem };
}

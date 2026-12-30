import { describe, expect, it } from 'vitest';
import { runRecurringLog } from './recurringLog';

describe('runRecurringLog', () => {
  it('tracks pending item ID across in-flight mutation and reports success toast', async () => {
    const loggingStates: Array<string | null> = [];
    const toasts: Array<{ message: string; tone?: string }> = [];
    let resolveMutation!: () => void;

    const promise = runRecurringLog(
      { id: 'rec-rent', name: 'Monthly Rent' },
      {
        logMutation: () =>
          new Promise<void>((resolve) => {
            resolveMutation = resolve;
          }),
        setLoggingId: (id) => loggingStates.push(id),
        showToast: (message, tone) => toasts.push({ message, tone }),
      },
    );

    expect(loggingStates).toEqual(['rec-rent']);
    expect(toasts).toEqual([]);

    resolveMutation();
    const ok = await promise;

    expect(ok).toBe(true);
    expect(loggingStates).toEqual(['rec-rent', null]);
    expect(toasts).toEqual([{ message: 'Logged "Monthly Rent"', tone: 'success' }]);
  });

  it('clears pending item ID and surfaces Error message toast on failure', async () => {
    const loggingStates: Array<string | null> = [];
    const toasts: Array<{ message: string; tone?: string }> = [];

    const ok = await runRecurringLog(
      { id: 'rec-gym', name: 'Gym Membership' },
      {
        logMutation: async () => {
          throw new Error('Account is archived');
        },
        setLoggingId: (id) => loggingStates.push(id),
        showToast: (message, tone) => toasts.push({ message, tone }),
      },
    );

    expect(ok).toBe(false);
    expect(loggingStates).toEqual(['rec-gym', null]);
    expect(toasts).toEqual([{ message: 'Account is archived', tone: 'error' }]);
  });

  it('falls back to a generic error toast when a non-Error value is thrown', async () => {
    const loggingStates: Array<string | null> = [];
    const toasts: Array<{ message: string; tone?: string }> = [];

    const ok = await runRecurringLog(
      { id: 'rec-water', name: 'Water Bill' },
      {
        logMutation: async () => {
          throw 'unexpected failure';
        },
        setLoggingId: (id) => loggingStates.push(id),
        showToast: (message, tone) => toasts.push({ message, tone }),
      },
    );

    expect(ok).toBe(false);
    expect(loggingStates).toEqual(['rec-water', null]);
    expect(toasts).toEqual([{ message: 'Failed to log recurring item', tone: 'error' }]);
  });
});

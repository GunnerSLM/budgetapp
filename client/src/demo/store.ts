import { ApiError } from '../lib/api';
import { generateDemoSeed } from './seed';
import type { DemoBodySchema, DemoState, DemoStore, StorageLike } from './types';

export const DEMO_STORAGE_KEY = 'budgetapp-demo-state-v1';

function isValidDemoState(value: unknown): value is DemoState {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<DemoState>;
  return (
    candidate.version === 1 &&
    typeof candidate.seedAnchorMonth === 'string' &&
    Boolean(candidate.member) &&
    Boolean(candidate.settings) &&
    Array.isArray(candidate.accounts) &&
    Array.isArray(candidate.categoryGroups) &&
    Array.isArray(candidate.categories) &&
    Array.isArray(candidate.monthlyBudgets) &&
    Array.isArray(candidate.transactions) &&
    Array.isArray(candidate.rules) &&
    Array.isArray(candidate.recurringItems) &&
    Array.isArray(candidate.importProfiles)
  );
}

function createNoopStorage(): StorageLike {
  const mem = new Map<string, string>();
  return {
    getItem: (key) => (mem.has(key) ? mem.get(key)! : null),
    setItem: (key, value) => {
      mem.set(key, value);
    },
    removeItem: (key) => {
      mem.delete(key);
    },
  };
}

function getDefaultStorage(): StorageLike {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Fallback to in-memory storage when localStorage is unavailable or blocked
  }
  return createNoopStorage();
}

export function parseDemoBody<T>(schema: DemoBodySchema<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const message = firstIssue?.message ?? 'Invalid request payload';
    throw new ApiError(message, 400);
  }
  return parsed.data;
}

export function createDemoStore(options?: {
  storage?: StorageLike;
  now?: () => Date;
}): DemoStore {
  const storage = options?.storage ?? getDefaultStorage();
  const nowFn = options?.now ?? (() => new Date());
  let idCounter = 1;
  let state: DemoState | null = null;

  function persist(nextState: DemoState): void {
    try {
      storage.setItem(DEMO_STORAGE_KEY, JSON.stringify(nextState));
    } catch {
      // Ignore quota or privacy-mode storage errors while keeping in-memory state intact
    }
  }

  function loadOrSeed(): DemoState {
    try {
      const raw = storage.getItem(DEMO_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (isValidDemoState(parsed)) {
          return parsed;
        }
      }
    } catch {
      // Corrupt JSON or blocked storage: fall through to fresh seed
    }
    const fresh = generateDemoSeed(nowFn());
    persist(fresh);
    return fresh;
  }

  return {
    getState(): DemoState {
      if (!state) {
        state = loadOrSeed();
      }
      return state;
    },
    save(): void {
      if (state) {
        persist(state);
      }
    },
    reset(): DemoState {
      try {
        storage.removeItem(DEMO_STORAGE_KEY);
      } catch {
        // Ignore storage removal errors
      }
      state = generateDemoSeed(nowFn());
      persist(state);
      return state;
    },
    now(): Date {
      return nowFn();
    },
    currentMonth(): string {
      const d = nowFn();
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      return `${year}-${month}`;
    },
    nowIso(): string {
      return nowFn().toISOString();
    },
    nextId(prefix: string): string {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `${prefix}-${crypto.randomUUID()}`;
      }
      return `${prefix}-${Date.now()}-${idCounter++}`;
    },
  };
}

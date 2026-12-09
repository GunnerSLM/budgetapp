import type { Context } from 'hono';
import type { z } from 'zod';

export async function parseJsonBody<S extends z.ZodTypeAny>(
  c: Context,
  schema: S,
): Promise<{ ok: true; data: z.output<S> } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return {
      ok: false,
      response: c.json({ error: 'Invalid JSON request body' }, 400),
    };
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: c.json({ error: parsed.error.flatten() }, 400),
    };
  }

  return { ok: true, data: parsed.data };
}

export function hasPatchValues(obj: Record<string, unknown>): boolean {
  return Object.values(obj).some((v) => v !== undefined);
}

export class ApiError extends Error {
  readonly status: number;
  readonly publicUrl: string | null;

  constructor(message: string, status: number, publicUrl?: string | null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.publicUrl = publicUrl ?? null;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function isUnauthorizedError(error: unknown): error is ApiError {
  return isApiError(error) && error.status === 401;
}

async function parseApiError(res: Response): Promise<ApiError> {
  let message = `Request failed (${res.status})`;
  let publicUrl: string | null = null;
  try {
    const data = await res.json();
    if (typeof data?.error === 'string') {
      message = data.error;
    } else if (data?.error?.formErrors?.length) {
      message = data.error.formErrors.join(', ');
    } else if (data?.error?.fieldErrors) {
      const first = Object.values(data.error.fieldErrors).flat()[0];
      if (typeof first === 'string') message = first;
    }
    if (typeof data?.publicUrl === 'string' && data.publicUrl.trim()) {
      publicUrl = data.publicUrl.trim();
    }
  } catch {
    // ignore json parse errors
  }
  return new ApiError(message, res.status, publicUrl);
}

function stripApiPrefix(url: string): string {
  return url.replace(/^\/api(?=\/|\?|$)/, '') || '/';
}

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  if (import.meta.env.VITE_DEMO_MODE === 'true') {
    const { demoRequest } = await import('../demo/transport');
    return demoRequest<T>(stripApiPrefix(url), init);
  }

  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    throw await parseApiError(res);
  }

  return res.json() as Promise<T>;
}

export interface DownloadFileResult {
  blob: Blob;
  filename: string;
  headers: Record<string, string>;
}

export async function downloadFile(
  url: string,
  fallbackFilename: string,
): Promise<DownloadFileResult> {
  if (import.meta.env.VITE_DEMO_MODE === 'true') {
    const { demoDownloadFile } = await import('../demo/transport');
    return demoDownloadFile(stripApiPrefix(url), fallbackFilename);
  }

  const res = await fetch(url);
  if (!res.ok) {
    throw await parseApiError(res);
  }

  const disposition = res.headers.get('Content-Disposition') ?? '';
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const filename = match?.[1] || fallbackFilename;
  const headers: Record<string, string> = {};
  res.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  const blob = await res.blob();
  return { blob, filename, headers };
}

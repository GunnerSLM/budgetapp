/**
 * Validates and normalizes an external PUBLIC_URL (e.g. reverse proxy origin).
 * Accepts only `http:` or `https:` URLs without embedded credentials and returns
 * the normalized `origin` (scheme + host + non-default port, no trailing slash or path).
 */
export function parsePublicUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  if (parsed.username || parsed.password) {
    return null;
  }

  return parsed.origin;
}

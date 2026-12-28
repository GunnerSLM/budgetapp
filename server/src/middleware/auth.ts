import type { Context, MiddlewareHandler } from 'hono';
import { parsePublicUrl, type Member } from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import {
  resolveOrProvisionMember,
  type AuthenticatedIdentity,
} from '../services/memberService.js';
import {
  createMemberWorkspace,
  type MemberWorkspace,
} from '../services/memberWorkspace.js';

export interface AppVariables {
  member: Member;
  workspace: MemberWorkspace;
}

export type AppEnv = {
  Variables: AppVariables;
};

export interface AuthConfig {
  trustProxy: boolean;
  nodeEnv: string;
  headerUser: string;
  headerEmail: string;
  headerName: string;
  devAuthUser?: string;
  devAuthEmail?: string;
  devAuthName?: string;
  publicUrl?: string | null;
}

export function loadAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  return {
    trustProxy: env.TRUST_PROXY === 'true',
    nodeEnv: env.NODE_ENV ?? 'development',
    headerUser: (env.AUTH_HEADER_USER ?? 'Remote-User').trim() || 'Remote-User',
    headerEmail: (env.AUTH_HEADER_EMAIL ?? 'Remote-Email').trim() || 'Remote-Email',
    headerName: (env.AUTH_HEADER_NAME ?? 'Remote-Name').trim() || 'Remote-Name',
    devAuthUser: env.DEV_AUTH_USER,
    devAuthEmail: env.DEV_AUTH_EMAIL,
    devAuthName: env.DEV_AUTH_NAME,
    publicUrl: parsePublicUrl(env.PUBLIC_URL),
  };
}

export function resolveAuthConfig(configOverride?: Partial<AuthConfig>): AuthConfig {
  const merged: AuthConfig = {
    ...loadAuthConfig(),
    ...configOverride,
  };
  return {
    ...merged,
    publicUrl: parsePublicUrl(merged.publicUrl),
  };
}

function splitUnquoted(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let inQuotes = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inQuotes) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === delimiter && !inQuotes) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }

  parts.push(input.slice(start));
  return parts;
}

function extractForwardedHost(forwardedHeader: string | undefined): string | undefined {
  if (!forwardedHeader) {
    return undefined;
  }

  const firstElement = splitUnquoted(forwardedHeader, ',')[0];
  if (!firstElement) {
    return undefined;
  }

  for (const rawPair of splitUnquoted(firstElement, ';')) {
    const eqIdx = rawPair.indexOf('=');
    if (eqIdx === -1) {
      continue;
    }
    const key = rawPair.slice(0, eqIdx).trim().toLowerCase();
    if (key !== 'host') {
      continue;
    }

    let value = rawPair.slice(eqIdx + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/\\(.)/g, '$1').trim();
    }
    return value || undefined;
  }

  return undefined;
}

function normalizeHost(rawHost: string | undefined, protocol: string): string | null {
  const trimmed = rawHost?.trim();
  if (!trimmed) {
    return null;
  }
  try {
    return new URL(`${protocol}//${trimmed}`).host.toLowerCase();
  } catch {
    return null;
  }
}

function isRequestTargetingHost(
  forwardedHeader: string | undefined,
  forwardedHostHeader: string | undefined,
  hostHeader: string | undefined,
  reqUrlHost: string,
  target: URL,
): boolean {
  const targetHost = target.host.toLowerCase();
  const rfc7239Host = extractForwardedHost(forwardedHeader);
  const xForwardedHost = forwardedHostHeader?.split(',')[0]?.trim();
  const candidates = [rfc7239Host, xForwardedHost, hostHeader, reqUrlHost];

  return candidates.some((candidate) => normalizeHost(candidate, target.protocol) === targetHost);
}

export function getUnauthenticatedRedirectUrl(c: Context, config: AuthConfig): string | null {
  if (!config.trustProxy || c.req.header(config.headerUser)?.trim()) {
    return null;
  }

  const publicOrigin = parsePublicUrl(config.publicUrl);
  if (!publicOrigin) {
    return null;
  }

  const reqUrl = new URL(c.req.url);
  const target = new URL(publicOrigin);
  if (
    isRequestTargetingHost(
      c.req.header('forwarded'),
      c.req.header('x-forwarded-host'),
      c.req.header('host'),
      reqUrl.host,
      target,
    )
  ) {
    return null;
  }

  target.pathname = reqUrl.pathname;
  target.search = reqUrl.search;
  return target.toString();
}

type ExtractResult =
  | { ok: true; identity: AuthenticatedIdentity }
  | { ok: false; error: string };

export function extractIdentity(c: Context, config: AuthConfig): ExtractResult {
  if (config.trustProxy) {
    const externalIdentity = c.req.header(config.headerUser)?.trim();
    if (!externalIdentity) {
      return {
        ok: false,
        error: `Authentication required (missing ${config.headerUser} header)`,
      };
    }

    const email = c.req.header(config.headerEmail)?.trim() || null;
    const name = c.req.header(config.headerName)?.trim() || null;
    return {
      ok: true,
      identity: {
        externalIdentity,
        email,
        displayName: name || email || externalIdentity,
      },
    };
  }

  if (config.nodeEnv === 'production') {
    return {
      ok: false,
      error:
        'Authentication required: TRUST_PROXY=true must be configured behind a reverse proxy in production',
    };
  }

  // Local development fallback (only when NODE_ENV !== 'production' && TRUST_PROXY !== 'true')
  if (config.devAuthUser === undefined) {
    const email =
      config.devAuthEmail !== undefined ? config.devAuthEmail.trim() || null : 'dev@localhost';
    const name =
      config.devAuthName !== undefined ? config.devAuthName.trim() || null : 'Local Owner';
    return {
      ok: true,
      identity: {
        externalIdentity: 'local-dev',
        email,
        displayName: name || email || 'local-dev',
      },
    };
  }

  const externalIdentity = config.devAuthUser.trim();
  if (!externalIdentity) {
    return { ok: false, error: 'Authentication required' };
  }

  const email = config.devAuthEmail?.trim() || null;
  const name = config.devAuthName?.trim() || null;
  return {
    ok: true,
    identity: {
      externalIdentity,
      email,
      displayName: name || email || externalIdentity,
    },
  };
}

export function createAuthMiddleware(
  db: AppDatabase,
  configOverride?: Partial<AuthConfig>,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    // Keep /api/health unauthenticated for container & proxy healthchecks
    if (c.req.path === '/api/health') {
      return next();
    }

    const config = resolveAuthConfig(configOverride);

    const extracted = extractIdentity(c, config);
    if (!extracted.ok) {
      return c.json(
        config.publicUrl
          ? { error: extracted.error, publicUrl: config.publicUrl }
          : { error: extracted.error },
        401,
      );
    }

    const member = resolveOrProvisionMember(db, extracted.identity);
    if (!member.isActive) {
      return c.json({ error: 'Your Member access has been deactivated by the Owner' }, 403);
    }

    c.set('member', member);
    c.set('workspace', createMemberWorkspace(db, member.id));
    return next();
  };
}

export const requireOwner: MiddlewareHandler<AppEnv> = async (c, next) => {
  const member = c.get('member');
  if (!member || member.role !== 'owner') {
    return c.json({ error: 'Owner access required' }, 403);
  }
  return next();
};

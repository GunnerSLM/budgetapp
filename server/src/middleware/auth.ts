import type { Context, MiddlewareHandler } from 'hono';
import type { Member } from '@budgetapp/shared';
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

export function parsePublicUrl(raw: string | null | undefined): URL | null {
  const trimmed = raw?.trim();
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

  return parsed;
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
    publicUrl: parsePublicUrl(env.PUBLIC_URL)?.origin ?? null,
  };
}

export function resolveAuthConfig(configOverride?: Partial<AuthConfig>): AuthConfig {
  const merged: AuthConfig = {
    ...loadAuthConfig(),
    ...configOverride,
  };
  return {
    ...merged,
    publicUrl: parsePublicUrl(merged.publicUrl)?.origin ?? null,
  };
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

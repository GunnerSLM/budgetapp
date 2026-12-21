import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_SRC_DIR = path.resolve(THIS_DIR, '..');
const ROUTES_DIR = path.join(SERVER_SRC_DIR, 'routes');

/**
 * Household Owner routes legitimately receive `AppDatabase` directly
 * (see AGENTS.md §5). All other route files are Member-scoped and must go
 * through `MemberWorkspace` / domain services.
 */
const HOUSEHOLD_OWNER_ROUTES = new Set(['admin.ts', 'members.ts']);

/**
 * Ratchet allowlist for Member-scoped route files that still touch Drizzle or
 * `db/schema` directly and are scheduled for seam consolidation.
 *
 * Rules:
 * - Never add a new route file here.
 * - When a route is refactored behind its domain service, remove it from this
 *   set (the ratchet test fails if a listed file is already clean).
 */
const LEGACY_ROUTE_DB_IMPORTS = new Set([
  'accounts.ts',
  'imports.ts', // Issue #16
  'recurring.ts',
]);

const DISALLOWED_ROUTE_IMPORT_PATTERNS = [
  /^drizzle-orm(?:\/.*)?$/,
  /^(?:\.\.\/)+db\/(?:schema|index)(?:\.js)?$/,
];

function extractModuleSpecifiers(source: string): string[] {
  const sourceFile = ts.createSourceFile('sample.ts', source, ts.ScriptTarget.ES2022, false);
  const specifiers: string[] = [];

  function visit(node: ts.Node): void {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      specifiers.push(node.argument.literal.text);
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return specifiers;
}

function findDisallowedRouteImports(source: string): string[] {
  return extractModuleSpecifiers(source).filter((spec) =>
    DISALLOWED_ROUTE_IMPORT_PATTERNS.some((pattern) => pattern.test(spec)),
  );
}

function findMissingJsExtensions(source: string): string[] {
  return extractModuleSpecifiers(source).filter(
    (spec) => spec.startsWith('.') && !spec.endsWith('.js') && !spec.endsWith('.json'),
  );
}

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

describe('architecture check helpers', () => {
  it('flags drizzle-orm and db/schema or db/index imports in route source', () => {
    const sample = `
      import { Hono } from 'hono';
      import {
        asc,
        eq,
      } from 'drizzle-orm';
      import type { AppDatabase } from '../db/index.js';
      import { accounts } from '../../db/schema.js';
      type DbRef = import('../db/index.js').AppDatabase;
      // import { eq } from 'drizzle-orm';
      export { something } from '../services/budgetService.js';
    `;

    expect(findDisallowedRouteImports(sample)).toEqual([
      'drizzle-orm',
      '../db/index.js',
      '../../db/schema.js',
      '../db/index.js',
    ]);
  });

  it('flags relative imports without .js or .json extensions and ignores package/commented imports', () => {
    const sample = `
      import { Hono } from 'hono';
      import { foo } from './foo';
      import { bar } from '../lib/bar.js';
      import data from './fixture.json';
      export * from './reexport';
      const lazy = () => import('./lazyModule');
      // import { ignored } from './commented';
      /* import { ignored2 } from './blockCommented'; */
    `;

    expect(findMissingJsExtensions(sample)).toEqual([
      './foo',
      './reexport',
      './lazyModule',
    ]);
  });
});

describe('server architecture guardrails', () => {
  it('forbids Drizzle and DB schema/index imports in Member-scoped route adapters (ratcheted)', () => {
    const routeFiles = walkTsFiles(ROUTES_DIR);

    const unexpectedViolations: string[] = [];
    const staleAllowlistEntries: string[] = [];

    for (const filePath of routeFiles) {
      const relPath = path.relative(ROUTES_DIR, filePath).replaceAll(path.sep, '/');
      if (HOUSEHOLD_OWNER_ROUTES.has(relPath)) continue;

      const source = fs.readFileSync(filePath, 'utf8');
      const disallowed = findDisallowedRouteImports(source);

      if (disallowed.length > 0 && !LEGACY_ROUTE_DB_IMPORTS.has(relPath)) {
        unexpectedViolations.push(`${relPath}: ${disallowed.join(', ')}`);
      }
      if (disallowed.length === 0 && LEGACY_ROUTE_DB_IMPORTS.has(relPath)) {
        staleAllowlistEntries.push(relPath);
      }
    }

    expect(
      unexpectedViolations,
      'Member-scoped routes must delegate to domain services instead of importing Drizzle/DB directly',
    ).toEqual([]);
    expect(
      staleAllowlistEntries,
      'Remove refactored routes from LEGACY_ROUTE_DB_IMPORTS once they no longer import Drizzle/DB',
    ).toEqual([]);
  });

  it('forbids Drizzle and DB schema imports in Household Owner route adapters', () => {
    const disallowedOwnerPatterns = [
      /^drizzle-orm(?:\/.*)?$/,
      /^(?:\.\.\/)+db\/schema(?:\.js)?$/,
    ];
    const violations: string[] = [];

    for (const relPath of HOUSEHOLD_OWNER_ROUTES) {
      const filePath = path.join(ROUTES_DIR, relPath);
      const source = fs.readFileSync(filePath, 'utf8');
      const disallowed = extractModuleSpecifiers(source).filter((spec) =>
        disallowedOwnerPatterns.some((pattern) => pattern.test(spec)),
      );
      if (disallowed.length > 0) {
        violations.push(`${relPath}: ${disallowed.join(', ')}`);
      }
    }

    expect(
      violations,
      'Household Owner route adapters must delegate to memberService instead of importing Drizzle or db/schema',
    ).toEqual([]);
  });

  it('requires .js (or .json) extensions on all relative imports in server/src', () => {
    const violations: string[] = [];

    for (const filePath of walkTsFiles(SERVER_SRC_DIR)) {
      const source = fs.readFileSync(filePath, 'utf8');
      const missing = findMissingJsExtensions(source);
      if (missing.length > 0) {
        const relPath = path.relative(SERVER_SRC_DIR, filePath);
        violations.push(`${relPath}: ${missing.join(', ')}`);
      }
    }

    expect(
      violations,
      'Server ESM files must include .js extensions on relative imports so Node runtime resolution succeeds',
    ).toEqual([]);
  });
});

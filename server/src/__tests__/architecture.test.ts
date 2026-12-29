import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_SRC_DIR = path.resolve(THIS_DIR, '..');
const ROUTES_DIR = path.join(SERVER_SRC_DIR, 'routes');
const SERVICES_DIR = path.join(SERVER_SRC_DIR, 'services');

/**
 * Household Owner routes legitimately receive `AppDatabase` directly
 * (see AGENTS.md §5). All other route files are Member-scoped and must go
 * through `MemberWorkspace` / domain services.
 */
const HOUSEHOLD_OWNER_ROUTES = new Set(['owner.ts', 'members.ts']);

const DISALLOWED_ROUTE_IMPORT_PATTERNS = [
  /^drizzle-orm(?:\/.*)?$/,
  /^(?:\.\.\/)+db\/(?:schema|index)(?:\.js)?$/,
];

const DISALLOWED_ADMIN_FILENAME = /(?:^|\/)admin[^/]*\.tsx?$/i;
const DISALLOWED_ADMIN_CODE_PATTERNS: readonly RegExp[] = [
  /['"`]\/(?:api\/)?admin(?:\/|['"`?])/,
  /['"`]admin-[a-z0-9-]+['"`]/,
  /\b(?:[A-Za-z]+Admin(?:[A-Z]\w*)?|Admin[A-Z]\w*|admin_[a-z]\w*)\b/,
];

const DISALLOWED_ROUTE_ERROR_FILENAME = /Error\.ts$/;
const DISALLOWED_ROUTE_ERROR_PATTERNS: readonly RegExp[] = [
  /\bhandle[A-Z]\w*Error\b/,
  /\b[a-z]\w*ErrorStatus\b/,
  /\binstanceof\s+[A-Z]\w*Error\b/,
];
const DISALLOWED_SERVICE_ERROR_MAPPER_PATTERN = /\b[a-z]\w*ErrorStatus\b/;
const SERVICE_ERROR_CLASS_PATTERN = /\bclass\s+([A-Z]\w*Error)\s+extends\s+Error\b/g;
const ALLOWED_SERVICE_ERROR_CLASSES = new Map<string, ReadonlySet<string>>([
  ['memberWorkspace.ts', new Set(['WorkspaceOwnershipError'])],
]);

function findDisallowedRouteErrorHandling(relPath: string, source: string): string[] {
  const hits: string[] = [];
  if (DISALLOWED_ROUTE_ERROR_FILENAME.test(relPath)) {
    hits.push(`filename:${relPath}`);
  }
  for (const pattern of DISALLOWED_ROUTE_ERROR_PATTERNS) {
    const match = source.match(pattern);
    if (match) {
      hits.push(match[0]);
    }
  }
  return hits;
}

function findDisallowedServiceErrorDefinitions(relPath: string, source: string): string[] {
  const hits: string[] = [];
  const mapperMatch = source.match(DISALLOWED_SERVICE_ERROR_MAPPER_PATTERN);
  if (mapperMatch) {
    hits.push(mapperMatch[0]);
  }
  const allowedClasses = ALLOWED_SERVICE_ERROR_CLASSES.get(relPath);
  for (const match of source.matchAll(SERVICE_ERROR_CLASS_PATTERN)) {
    const className = match[1];
    if (!allowedClasses?.has(className)) {
      hits.push(`class ${className}`);
    }
  }
  return hits;
}

function findDisallowedAdminVocabulary(relPath: string, source: string): string[] {
  const hits: string[] = [];
  if (DISALLOWED_ADMIN_FILENAME.test(relPath)) {
    hits.push(`filename:${relPath}`);
  }
  for (const pattern of DISALLOWED_ADMIN_CODE_PATTERNS) {
    const match = source.match(pattern);
    if (match) {
      hits.push(match[0]);
    }
  }
  return hits;
}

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

function findDisallowedRouteImports(
  source: string,
  patterns: readonly RegExp[] = DISALLOWED_ROUTE_IMPORT_PATTERNS,
): string[] {
  return extractModuleSpecifiers(source).filter((spec) =>
    patterns.some((pattern) => pattern.test(spec)),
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

function findImportCycles(graph: ReadonlyMap<string, readonly string[]>): string[][] {
  const cycles: string[][] = [];
  const state = new Map<string, 'visiting' | 'visited'>();
  const stack: string[] = [];

  function dfs(node: string): void {
    state.set(node, 'visiting');
    stack.push(node);

    for (const next of graph.get(node) ?? []) {
      if (!graph.has(next)) continue;
      const nextState = state.get(next);
      if (nextState === 'visiting') {
        const cycleStart = stack.indexOf(next);
        cycles.push([...stack.slice(cycleStart), next]);
      } else if (!nextState) {
        dfs(next);
      }
    }

    stack.pop();
    state.set(node, 'visited');
  }

  for (const node of graph.keys()) {
    if (!state.has(node)) {
      dfs(node);
    }
  }

  return cycles;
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

  it('detects direct and transitive import cycles', () => {
    const cyclic = new Map<string, string[]>([
      ['memberWorkspace.ts', ['ledgerService.ts']],
      ['ledgerService.ts', ['memberWorkspace.ts']],
      ['ruleEngine.ts', ['memberWorkspace.ts']],
    ]);
    expect(findImportCycles(cyclic)).toEqual([
      ['memberWorkspace.ts', 'ledgerService.ts', 'memberWorkspace.ts'],
    ]);

    const acyclic = new Map<string, string[]>([
      ['memberWorkspace.ts', []],
      ['ledgerService.ts', ['memberWorkspace.ts']],
      ['ruleEngine.ts', ['memberWorkspace.ts']],
    ]);
    expect(findImportCycles(acyclic)).toEqual([]);
  });

  it('flags admin filenames, routes, and identifiers while ignoring prose like administers', () => {
    expect(findDisallowedAdminVocabulary('routes/admin.ts', 'export function createAdminRoutes() {}')).toEqual([
      'filename:routes/admin.ts',
      'createAdminRoutes',
    ]);
    expect(findDisallowedAdminVocabulary('routes/owner.ts', "app.get('/api/admin/data')")).toEqual([
      "'/api/admin/",
    ]);
    expect(
      findDisallowedAdminVocabulary('services/memberService.ts', 'function OwnerHouseholdAdmin() {}'),
    ).toEqual(['OwnerHouseholdAdmin']);
    expect(
      findDisallowedAdminVocabulary(
        'routes/owner.ts',
        '// The Owner administers the Household workspace\nexport function createOwnerRoutes() {}',
      ),
    ).toEqual([]);
  });

  it('flags per-route error helpers, instanceof error catches, and per-domain *ErrorStatus mappers', () => {
    expect(
      findDisallowedRouteErrorHandling(
        'budgetError.ts',
        'export function handleBudgetError(c, err) { if (err instanceof BudgetError) return budgetErrorStatus(err); }',
      ),
    ).toEqual([
      'filename:budgetError.ts',
      'handleBudgetError',
      'budgetErrorStatus',
      'instanceof BudgetError',
    ]);
    expect(
      findDisallowedRouteErrorHandling(
        'imports.ts',
        "const limit = bodyLimit({ onError: (c) => c.json({ error: 'Too large' }, 413) });",
      ),
    ).toEqual([]);
    expect(
      findDisallowedServiceErrorDefinitions(
        'ledgerService.ts',
        'export class LedgerError extends Error {}\nexport function ledgerErrorStatus(err) { return 400; }',
      ),
    ).toEqual(['ledgerErrorStatus', 'class LedgerError']);
    expect(
      findDisallowedServiceErrorDefinitions(
        'memberWorkspace.ts',
        'export class WorkspaceOwnershipError extends Error {}',
      ),
    ).toEqual([]);
    expect(
      findDisallowedServiceErrorDefinitions(
        'ledgerService.ts',
        "throw new DomainError('NOT_FOUND', 'Account not found');",
      ),
    ).toEqual([]);
  });
});

describe('server architecture guardrails', () => {
  it('forbids Drizzle and DB schema/index imports in Member-scoped route adapters', () => {
    const routeFiles = walkTsFiles(ROUTES_DIR);
    const violations: string[] = [];

    for (const filePath of routeFiles) {
      const relPath = path.relative(ROUTES_DIR, filePath).replaceAll(path.sep, '/');
      if (HOUSEHOLD_OWNER_ROUTES.has(relPath)) continue;

      const source = fs.readFileSync(filePath, 'utf8');
      const disallowed = findDisallowedRouteImports(source);

      if (disallowed.length > 0) {
        violations.push(`${relPath}: ${disallowed.join(', ')}`);
      }
    }

    expect(
      violations,
      'Member-scoped routes must delegate to domain services instead of importing Drizzle/DB directly',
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
      const disallowed = findDisallowedRouteImports(source, disallowedOwnerPatterns);
      if (disallowed.length > 0) {
        violations.push(`${relPath}: ${disallowed.join(', ')}`);
      }
    }

    expect(
      violations,
      'Household Owner route adapters must delegate to Household domain services (e.g. memberService, databaseInspectorService) instead of importing Drizzle or db/schema',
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

  it('forbids circular imports among service modules and keeps memberWorkspace leaf-level', () => {
    const serviceFiles = walkTsFiles(SERVICES_DIR);
    const graph = new Map<string, string[]>();

    for (const filePath of serviceFiles) {
      const relPath = path.relative(SERVICES_DIR, filePath).replaceAll(path.sep, '/');
      const source = fs.readFileSync(filePath, 'utf8');
      const siblingTargets = extractModuleSpecifiers(source)
        .filter((spec) => spec.startsWith('./'))
        .map((spec) => spec.slice(2).replace(/\.js$/, '.ts'));
      graph.set(relPath, siblingTargets);
    }

    const cycles = findImportCycles(graph);
    expect(
      cycles,
      'Domain service modules must form a DAG with zero circular imports (e.g. memberWorkspace <-> ledgerService)',
    ).toEqual([]);

    expect(
      graph.get('memberWorkspace.ts') ?? [],
      'memberWorkspace.ts is the base Member-scoped seam and must not import sibling service modules',
    ).toEqual([]);
  });

  it('forbids admin route paths, filenames, and identifiers in favor of Owner (GLOSSARY.md)', () => {
    const violations: string[] = [];

    for (const filePath of walkTsFiles(SERVER_SRC_DIR)) {
      const relPath = path.relative(SERVER_SRC_DIR, filePath).replaceAll(path.sep, '/');
      if (relPath === '__tests__/architecture.test.ts') continue;

      const source = fs.readFileSync(filePath, 'utf8');
      const hits = findDisallowedAdminVocabulary(relPath, source);
      if (hits.length > 0) {
        violations.push(`${relPath}: ${hits.join(', ')}`);
      }
    }

    expect(
      violations,
      'Use Owner (not Admin) for Household Owner routes, files, and identifiers per GLOSSARY.md',
    ).toEqual([]);
  });

  it('forbids per-route error handlers and duplicate *ErrorStatus mappers in favor of central app.onError', () => {
    const routeViolations: string[] = [];
    for (const filePath of walkTsFiles(ROUTES_DIR)) {
      const relPath = path.relative(ROUTES_DIR, filePath).replaceAll(path.sep, '/');
      const source = fs.readFileSync(filePath, 'utf8');
      const hits = findDisallowedRouteErrorHandling(relPath, source);
      if (hits.length > 0) {
        routeViolations.push(`${relPath}: ${hits.join(', ')}`);
      }
    }

    expect(
      routeViolations,
      'Route adapters must not define local handle*Error helpers, *ErrorStatus mappers, or catch domain errors manually; let DomainError propagate to app.onError',
    ).toEqual([]);

    const serviceViolations: string[] = [];
    for (const filePath of walkTsFiles(SERVICES_DIR)) {
      const relPath = path.relative(SERVICES_DIR, filePath).replaceAll(path.sep, '/');
      const source = fs.readFileSync(filePath, 'utf8');
      const hits = findDisallowedServiceErrorDefinitions(relPath, source);
      if (hits.length > 0) {
        serviceViolations.push(`${relPath}: ${hits.join(', ')}`);
      }
    }

    expect(
      serviceViolations,
      'Domain services must throw shared DomainError instead of defining per-domain error classes or *ErrorStatus mappers',
    ).toEqual([]);
  });
});

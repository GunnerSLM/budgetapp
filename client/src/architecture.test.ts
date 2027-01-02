import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const UI_MODULE_REL = 'components/ui.tsx';
const CAPTURE_KEYDOWN_MODULES = new Set(['lib/escapeStack.ts', UI_MODULE_REL]);

function listSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listSourceFiles(full));
    } else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    ) {
      results.push(full);
    }
  }
  return results;
}

function hasCaptureKeydownListener(source: string): boolean {
  const sourceFile = ts.createSourceFile('sample.tsx', source, ts.ScriptTarget.ES2022, false, ts.ScriptKind.TSX);

  function isCapture(options: ts.Expression | undefined): boolean {
    if (!options) return false;
    if (options.kind === ts.SyntaxKind.TrueKeyword) return true;
    return (
      ts.isObjectLiteralExpression(options) &&
      options.properties.some(
        (prop) =>
          ts.isPropertyAssignment(prop) &&
          ts.isIdentifier(prop.name) &&
          prop.name.text === 'capture' &&
          prop.initializer.kind === ts.SyntaxKind.TrueKeyword,
      )
    );
  }

  function visit(node: ts.Node): boolean {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isPropertyAccessExpression(callee)
        ? callee.name.text
        : ts.isIdentifier(callee)
          ? callee.text
          : '';
      const [type, , options] = node.arguments;
      if (
        name === 'addEventListener' &&
        type &&
        ts.isStringLiteralLike(type) &&
        type.text === 'keydown' &&
        isCapture(options)
      ) {
        return true;
      }
    }
    return ts.forEachChild(node, visit) ?? false;
  }

  return visit(sourceFile);
}

describe('client architecture guardrails', () => {
  const sourceFiles = listSourceFiles(SRC_DIR);

  it('keeps overlay backdrops and data-overlay-open centralized in components/ui.tsx', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const rel = path.relative(SRC_DIR, file).split(path.sep).join('/');
      if (rel === UI_MODULE_REL) continue;
      const content = fs.readFileSync(file, 'utf8');
      if (/(?<!\[)\bdata-overlay-open\s*=/.test(content) || content.includes('useAccessibleOverlay')) {
        offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('keeps useAccessibleOverlay private to components/ui.tsx', () => {
    const uiSource = fs.readFileSync(path.join(SRC_DIR, UI_MODULE_REL), 'utf8');
    expect(uiSource).not.toMatch(/export\s+function\s+useAccessibleOverlay\b/);
  });

  it('detects capture-phase keydown listeners while ignoring bubble-phase ones', () => {
    expect(hasCaptureKeydownListener("window.addEventListener('keydown', onKey, true);")).toBe(true);
    expect(
      hasCaptureKeydownListener("document.addEventListener('keydown', (e) => { f(e); }, { capture: true });"),
    ).toBe(true);
    expect(
      hasCaptureKeydownListener("window.addEventListener('keydown', onKey); register(onKey, true);"),
    ).toBe(false);
    expect(hasCaptureKeydownListener("window.addEventListener('scroll', onScroll, true);")).toBe(false);
  });

  it('keeps capture-phase keydown listeners inside lib/escapeStack.ts and components/ui.tsx', () => {
    const offenders = sourceFiles
      .map((file) => ({ file, rel: path.relative(SRC_DIR, file).split(path.sep).join('/') }))
      .filter(
        ({ file, rel }) =>
          !CAPTURE_KEYDOWN_MODULES.has(rel) && hasCaptureKeydownListener(fs.readFileSync(file, 'utf8')),
      )
      .map(({ rel }) => rel);
    expect(
      offenders,
      'Use usePopoverDismiss / useEscapeLayer from hooks/usePopoverDismiss.ts so Escape dismisses the topmost layer first',
    ).toEqual([]);
  });

  it('bans window.confirm in favor of <ConfirmDialog>', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const rel = path.relative(SRC_DIR, file).split(path.sep).join('/');
      const content = fs.readFileSync(file, 'utf8');
      if (/\bwindow\.confirm\s*\(/.test(content)) {
        offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('forbids admin routes, filenames, query keys, and identifiers in favor of Owner (GLOSSARY.md)', () => {
    const disallowedFilename = /(?:^|\/)admin[^/]*\.tsx?$/i;
    const disallowedPatterns: readonly RegExp[] = [
      /['"`]\/(?:api\/)?admin(?:\/|['"`?])/,
      /['"`]admin-[a-z0-9-]+['"`]/,
      /\b(?:[A-Za-z]+Admin(?:[A-Z]\w*)?|Admin[A-Z]\w*|admin_[a-z]\w*)\b/,
    ];
    const violations: string[] = [];

    for (const file of sourceFiles) {
      const rel = path.relative(SRC_DIR, file).split(path.sep).join('/');
      const content = fs.readFileSync(file, 'utf8');
      const hits: string[] = [];
      if (disallowedFilename.test(rel)) hits.push(`filename:${rel}`);
      for (const pattern of disallowedPatterns) {
        const match = content.match(pattern);
        if (match) hits.push(match[0]);
      }
      if (hits.length > 0) {
        violations.push(`${rel}: ${hits.join(', ')}`);
      }
    }

    expect(
      violations,
      'Use Owner (not Admin) for Household Owner routes, query keys, hooks, and identifiers per GLOSSARY.md',
    ).toEqual([]);
  });

  it('keeps HTTP transport and /api endpoint definitions inside lib/api.ts and hooks/useApi.ts', () => {
    const violations: string[] = [];
    const transportImportPattern =
      /import\s*\{[^}]*\b(?:request|downloadFile|api)\b[^}]*\}\s*from\s*['"][^'"]*lib\/api['"]/;

    for (const file of sourceFiles) {
      const rel = path.relative(SRC_DIR, file).split(path.sep).join('/');
      const content = fs.readFileSync(file, 'utf8');
      const hits: string[] = [];

      if (rel !== 'lib/api.ts' && /\bfetch\s*\(/.test(content)) {
        hits.push('direct fetch()');
      }
      if (rel !== 'hooks/useApi.ts' && /['"`]\/api\//.test(content)) {
        hits.push('raw /api/ endpoint');
      }
      if (rel !== 'hooks/useApi.ts' && transportImportPattern.test(content)) {
        hits.push('transport import from lib/api');
      }

      if (hits.length > 0) {
        violations.push(`${rel}: ${hits.join(', ')}`);
      }
    }

    expect(
      violations,
      'Pages and components must cross hooks/useApi.ts rather than calling HTTP transport or /api/ endpoints directly',
    ).toEqual([]);
  });

  it('keeps lib/api.ts free of a pass-through api endpoint object', () => {
    const apiSource = fs.readFileSync(path.join(SRC_DIR, 'lib/api.ts'), 'utf8');
    expect(apiSource).not.toMatch(/export\s+const\s+api\b/);
  });

  it('keeps browser blob downloads centralized in lib/browserDownload.ts', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const rel = path.relative(SRC_DIR, file).split(path.sep).join('/');
      if (rel === 'lib/browserDownload.ts') continue;
      const content = fs.readFileSync(file, 'utf8');
      if (/\bURL\.createObjectURL\s*\(/.test(content)) {
        offenders.push(rel);
      }
    }
    expect(
      offenders,
      'Use triggerBrowserDownload from lib/browserDownload.ts instead of inline URL.createObjectURL',
    ).toEqual([]);
  });

  it('bans hardcoded Tailwind arbitrary #hex color utilities in favor of semantic theme tokens', () => {
    const hexUtilityPattern = /\b(?:bg|text|border|ring|fill|stroke|from|to|via)-\[#[0-9a-fA-F]{3,8}\]/;
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const rel = path.relative(SRC_DIR, file).split(path.sep).join('/');
      const content = fs.readFileSync(file, 'utf8');
      const match = content.match(hexUtilityPattern);
      if (match) {
        offenders.push(`${rel}: ${match[0]}`);
      }
    }
    expect(
      offenders,
      'Define semantic CSS/theme tokens in index.css instead of arbitrary Tailwind #hex color utilities',
    ).toEqual([]);
  });

  it('keeps client/src/demo/ behind dynamic imports outside demo/ so production builds stay demo-free', () => {
    const staticDemoImportPattern = /(?:^|\n)\s*import\s+(?!type\b)[^;\n]*\bfrom\s+['"](?:\.\.?\/)+demo(?:\/|['"])/;
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const rel = path.relative(SRC_DIR, file).split(path.sep).join('/');
      if (rel.startsWith('demo/')) continue;
      const content = fs.readFileSync(file, 'utf8');
      if (staticDemoImportPattern.test(content)) {
        offenders.push(rel);
      }
    }
    expect(
      offenders,
      'Gate demo modules behind isDemoMode() + dynamic import() so standard production bundles exclude demo code',
    ).toEqual([]);
  });
});

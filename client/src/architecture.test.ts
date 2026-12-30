import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const UI_MODULE_REL = 'components/ui.tsx';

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

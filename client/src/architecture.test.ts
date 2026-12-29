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
      /\b(?:[a-z]+Admin[A-Z]\w*|Admin[A-Z]\w*|admin_[a-z]\w*)\b/,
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
});

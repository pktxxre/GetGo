import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const { validateCatalog, renderCatalogSql } = require('../scripts/catalog.cjs');
const quest = () => ({
  slug: 'a-quiet-corner', title: 'find a quiet corner', neighbourhood: 'Peckham',
  latitude: 51.47, longitude: -0.07, effort: 1, nerve: 2, costPence: 0,
});
const document = (quests: unknown[] = [quest()]) => ({ version: 1, quests });

describe('curated catalog validation', () => {
  it('keeps free distinct from unknown and trims copy without inventing post facts', () => {
    const [entry] = validateCatalog(document([{ ...quest(), title: '  a quiet corner  ' }]));
    expect(entry.title).toBe('a quiet corner');
    expect(entry.costPence).toBe(0);
    expect(entry.originPostId).toBeNull();
    expect(validateCatalog(document([{ ...quest(), costPence: null }]))[0].costPence).toBeNull();
    expect(validateCatalog(document([]))).toEqual([]);
  });

  it.each([
    [null, 'catalog must be an object'],
    [{ version: 2, quests: [] }, 'version must be 1'],
    [{ version: 1, quests: {} }, 'quests must be an array'],
    [{ version: 1, quests: [], extra: true }, 'unknown catalog field'],
    [document([null]), 'must be an object'],
    [document([{ ...quest(), doneCount: 9000 }]), 'unknown field doneCount'],
    [document([{ ...quest(), photo: 'https://example.test/a.jpg' }]), 'unknown field photo'],
    [document([{ ...quest(), slug: 'Not a slug' }]), 'lowercase kebab-case'],
    [document([{ ...quest(), title: '' }]), '.title must be text'],
    [document([{ ...quest(), title: 'x'.repeat(81) }]), '.title must be text'],
    [document([{ ...quest(), neighbourhood: 'x'.repeat(61) }]), '.neighbourhood must be text'],
    [document([{ ...quest(), title: 'nul\0text' }]), 'invalid Unicode'],
    [document([{ ...quest(), title: '\ud800' }]), 'invalid Unicode'],
    [document([{ ...quest(), latitude: '51.47' }]), '.latitude must be a finite number'],
    [document([{ ...quest(), latitude: 91 }]), '.latitude must be a finite number'],
    [document([{ ...quest(), longitude: -181 }]), '.longitude must be a finite number'],
    [document([{ ...quest(), longitude: Infinity }]), '.longitude must be a finite number'],
    [document([{ ...quest(), effort: true }]), '.effort must be 1, 2, 3 or null'],
    [document([{ ...quest(), nerve: 4 }]), '.nerve must be 1, 2, 3 or null'],
    [document([{ ...quest(), costPence: -1 }]), '.costPence must be a nonnegative'],
    [document([{ ...quest(), costPence: 1.5 }]), '.costPence must be a nonnegative'],
    [document([{ ...quest(), costPence: 2147483648 }]), '.costPence must be a nonnegative'],
    [document([{ ...quest(), originPostId: 'made-up-author' }]), '.originPostId must be a post UUID'],
    [document([quest(), { ...quest(), slug: ' a-quiet-corner ' }]), '.slug duplicates'],
  ])('rejects invalid catalog %# before producing SQL', (input, message) => {
    expect(() => validateCatalog(input)).toThrow(message as string);
  });

  it('normalizes UUID case and rejects the same post being claimed twice', () => {
    const id = 'abcdef00-0000-0000-0000-000000000001';
    const input = document([{ ...quest(), originPostId: id.toUpperCase() }]);
    expect(validateCatalog(input)[0].originPostId).toBe(id);
    input.quests.push({ ...quest(), slug: 'another-corner', originPostId: id });
    expect(() => validateCatalog(input)).toThrow('already used by another entry');
  });

  it('rejects oversized batches before any import is attempted', () => {
    expect(() => validateCatalog(document(Array.from({ length: 1001 }, (_, index) => ({
      ...quest(), slug: `quest-${index}`,
    }))))).toThrow('at most 1000 entries');
  });

  it('accepts valid Unicode and geographic boundaries without coercing missing metadata', () => {
    const [entry] = validateCatalog(document([{
      ...quest(), title: 'find a corner 🌿', latitude: -90, longitude: 180,
      effort: null, nerve: undefined, costPence: undefined,
    }]));
    expect(entry.title).toBe('find a corner 🌿');
    expect(entry.effort).toBeNull();
    expect(entry.nerve).toBeNull();
    expect(entry.costPence).toBeNull();
  });
});

describe('catalog CLI', () => {
  let directory: string;
  beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'getgo-catalog-')); });
  afterEach(() => { rmSync(directory, { recursive: true, force: true }); });
  const run = (file: string, ...args: string[]) => spawnSync(process.execPath,
    [resolve('scripts/import-catalog.mjs'), '--file', file, ...args], {
      encoding: 'utf8', env: { ...process.env, PATH: directory },
    });
  const file = (input: unknown) => {
    const path = join(directory, 'quests.json');
    writeFileSync(path, JSON.stringify(input));
    return path;
  };

  it('previews valid content without needing Docker, a database or credentials', () => {
    const result = run(file(document()));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('preview only');
    expect(result.stdout).toContain('template only (not a feed post)');
    expect(result.stderr).toBe('');
  });

  it('emits SQL only in SQL mode and quotes apostrophes/backslashes in data', () => {
    const input = document([{ ...quest(), title: "the 'quiet' corner \\ $catalog$" }]);
    const result = run(file(input), '--sql');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(renderCatalogSql(validateCatalog(input)));
    expect(result.stdout).toContain("''quiet''");
    expect(result.stdout).toMatch(/^-- Generated/);
    expect(result.stdout).toMatch(/commit;\n$/);
    expect(result.stdout).not.toContain('preview only');
  });

  it('validates the entire file before an explicitly requested local write', () => {
    const result = run(file(document([quest(), { ...quest(), slug: 'bad slug' }])), '--apply-local');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('lowercase kebab-case');
    expect(result.stderr).not.toContain('spawnSync docker');
  });

  it('leaves an empty starter catalog as an explicit no-op', () => {
    const result = run(file(document([])), '--apply-local');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('no changes made');
  });

  it.each([['--sql', '--apply-local'], ['--unknown']])('rejects ambiguous/unknown arguments: %s', (...args) => {
    const result = run(file(document()), ...args);
    expect(result.status).toBe(1);
  });
});

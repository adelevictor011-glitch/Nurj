import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(path, 'utf8');
const pick = (source: string, pattern: RegExp) => pattern.exec(source)?.[0];

describe('truth rules', () => {
  it('are identical in every endpoint that calls the AI', () => {
    const files = ['api/generate.ts', 'api/guest/generate.ts', 'api/execute.ts', 'api/enhance.ts'].map(read);
    const rules = files.map((source) => pick(source, /const TRUTH_RULES = `[\s\S]*?`;/));
    expect(rules[0]).toContain('Never invent');
    expect(new Set(rules).size).toBe(1);
    const lines = files.filter((_, index) => index !== 2).map((source) => pick(source, /const TRUTH_LINE = .*/));
    expect(lines[0]).toContain('[add your real result]');
    expect(new Set(lines).size).toBe(1);
  });
});

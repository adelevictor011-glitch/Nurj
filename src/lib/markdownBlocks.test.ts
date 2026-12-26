import { describe, expect, it } from 'vitest';
import { parseBlocks, parseInline, toPlainText } from './markdownBlocks';

describe('markdown export blocks', () => {
  it('keeps bold and italic as formatting, not symbols', () => {
    expect(parseInline('Charge **₦12,500** for the *premium* box')).toEqual([
      { text: 'Charge ' },
      { text: '₦12,500', bold: true },
      { text: ' for the ' },
      { text: 'premium', italic: true },
      { text: ' box' },
    ]);
  });

  it('does not treat snake_case words as italics', () => {
    expect(parseInline('use business_category here')).toEqual([{ text: 'use business_category here' }]);
  });

  it('builds headings, bullets and restarting numbered lists', () => {
    const blocks = parseBlocks('## Plan\n1. One\n2. Two\n\nNext\n\n1. Again\n- A bullet');
    expect(blocks.map((block) => block.kind)).toEqual(['heading', 'numbered', 'numbered', 'paragraph', 'numbered', 'bullet']);
    const lists = blocks.filter((block) => block.kind === 'numbered').map((block) => (block.kind === 'numbered' ? block.list : 0));
    expect(lists).toEqual([1, 1, 2]);
  });
});

describe('tables, line breaks and clean text', () => {
  const table = '| Day | Message | Goal |\n|---|:---:|---|\n| 1 | **Hi**<br>there | 5 replies |\n| 2 | a \\| b |';

  it('reads tables without losing cells', () => {
    expect(parseBlocks(table)).toEqual([{
      kind: 'table',
      header: [[{ text: 'Day' }], [{ text: 'Message' }], [{ text: 'Goal' }]],
      rows: [
        [[{ text: '1' }], [{ text: 'Hi', bold: true }, { text: '\nthere' }], [{ text: '5 replies' }]],
        [[{ text: '2' }], [{ text: 'a | b' }], []],
      ],
    }]);
  });

  it('leaves no markdown symbols in channel text', () => {
    const text = toPlainText(`## Plan\n***Now***\n${table}\n\n> quote\n\n\`\`\`\nline one\nline two\n\`\`\`\n- a\n- b\n\n---\n[Shop](https://x.co/_a_) @_zee_ #sale`);
    expect(text).toBe('Plan\n\nNow\n\nDay: 1\nMessage: Hi\nthere\nGoal: 5 replies\n\nDay: 2\nMessage: a | b\n\nquote\n\nline one\nline two\n\n• a\n• b\n\nShop (https://x.co/_a_) @_zee_ #sale');
  });

  it('carries numbering on across paragraphs', () => {
    const numbers = parseBlocks('1. One\n\nWhy\n\n2. Two\n\nNext\n\n1. New').flatMap((block) => (block.kind === 'numbered' ? [[block.list, block.number]] : []));
    expect(numbers).toEqual([[1, 1], [1, 2], [2, 1]]);
  });
});

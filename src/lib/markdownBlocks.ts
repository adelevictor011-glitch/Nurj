// Turns the light markdown AI outputs use (headings, bullets, numbered lists,
// tables, **bold**, *italic*) into structured blocks. The app, Word, PDF and
// channel text all read these blocks, so none of them shows raw symbols.
// Runs hold plain text only (a line break is "\n"); HTML is never interpreted.

export interface InlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
}

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3; runs: InlineRun[] }
  | { kind: 'paragraph'; runs: InlineRun[] }
  | { kind: 'bullet'; runs: InlineRun[] }
  | { kind: 'numbered'; runs: InlineRun[]; list: number; number: number }
  | { kind: 'table'; header: InlineRun[][]; rows: InlineRun[][][] }
  | { kind: 'rule' };

export function parseInline(source: string): InlineRun[] {
  const text = source
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/&nbsp;/gi, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label: string, url: string) => (label === url ? url : `${label} (${url})`));
  const runs: InlineRun[] = [];
  // **bold**, __bold__, *italic*, _italic_ (underscores only at word edges,
  // and never inside a link or an @handle)
  const pattern = /(\*{2,3}([^*]+)\*{2,3}|__([^_]+)__|\*([^*\s][^*]*?)\*|(?<![A-Za-z0-9/@])_([^_\s][^_]*?)_(?![A-Za-z0-9]))/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) runs.push({ text: text.slice(last, index) });
    if (match[2] ?? match[3]) runs.push({ text: (match[2] ?? match[3]) as string, bold: true });
    else runs.push({ text: (match[4] ?? match[5]) as string, italic: true });
    last = index + match[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last) });
  return runs.filter((run) => run.text.length > 0);
}

const TABLE_DIVIDER = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;

function tableCells(line: string): string[] {
  return line.replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((cell) => cell.replaceAll('\\|', '|').trim());
}

function parseTable(headerLine: string, rowLines: string[]): Block {
  const header = tableCells(headerLine);
  const rows = rowLines.map((line) => {
    const cells = tableCells(line);
    // Extra cells join the last column, missing ones stay empty: nothing is lost.
    return header.map((_, index) => parseInline(index === header.length - 1 ? cells.slice(index).join(' | ') : cells[index] ?? ''));
  });
  return { kind: 'table', header: header.map(parseInline), rows };
}

export function parseBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let listCounter = 0;
  let inNumbered = false;
  let lastNumber = 0;

  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', runs: parseInline(paragraph.join('\n')) });
    paragraph = [];
  };

  const lines = source.replace(/\r\n/g, '\n').split('\n').map((raw) => raw.trim().replace(/^(>\s?)+/, '').trim());
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (/^```/.test(line)) {
      flush();
      continue;
    }
    if (line.includes('|') && lines[index + 1]?.includes('|') && TABLE_DIVIDER.test(lines[index + 1])) {
      flush();
      inNumbered = false;
      let end = index + 2;
      while (lines[end]?.includes('|')) end += 1;
      blocks.push(parseTable(line, lines.slice(index + 2, end)));
      index = end - 1;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^[-*•+]\s+(.*)$/.exec(line);
    const numbered = /^(\d{1,3})[.)]\s+(.*)$/.exec(line);

    if (!line) {
      flush();
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      flush();
      inNumbered = false;
      blocks.push({ kind: 'rule' });
      continue;
    }
    if (heading) {
      flush();
      inNumbered = false;
      const level = Math.min(heading[1].length, 3) as 1 | 2 | 3;
      blocks.push({ kind: 'heading', level, runs: parseInline(heading[2].replace(/\*\*/g, '')) });
      continue;
    }
    if (bullet) {
      flush();
      blocks.push({ kind: 'bullet', runs: parseInline(bullet[1]) });
      continue;
    }
    if (numbered) {
      flush();
      const written = Number(numbered[1]);
      // "2." after a paragraph carries on the same list; anything else starts a new one.
      if (inNumbered || (listCounter > 0 && written > 1 && written === lastNumber + 1)) {
        lastNumber += 1;
      } else {
        listCounter += 1;
        lastNumber = written;
      }
      inNumbered = true;
      blocks.push({ kind: 'numbered', runs: parseInline(numbered[2]), list: listCounter, number: lastNumber });
      continue;
    }
    // A plain line ends a numbered list unless it continues a paragraph.
    if (!paragraph.length) inNumbered = false;
    paragraph.push(line);
  }
  flush();
  return blocks;
}

export function runsText(runs: InlineRun[]): string {
  return runs.map((run) => run.text).join('');
}

// Clean text for WhatsApp and other channels: no markdown symbols, and each
// table row becomes "Heading: value" lines.
export function toPlainText(source: string): string {
  let text = '';
  let previous = '';
  for (const block of parseBlocks(source)) {
    if (block.kind === 'rule') continue;
    const part = block.kind === 'table'
      ? block.rows.map((row) => row.map((cell, index) => {
          const value = runsText(cell);
          const label = runsText(block.header[index]);
          return value && label ? `${label}: ${value}` : value;
        }).filter(Boolean).join('\n')).join('\n\n')
      : `${block.kind === 'bullet' ? '• ' : block.kind === 'numbered' ? `${block.number}. ` : ''}${runsText(block.runs)}`;
    const sameList = block.kind === previous && (block.kind === 'bullet' || block.kind === 'numbered');
    text += (text ? (sameList ? '\n' : '\n\n') : '') + part;
    previous = block.kind;
  }
  return text;
}

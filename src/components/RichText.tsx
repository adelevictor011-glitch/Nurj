import type { ReactNode } from 'react';
import { parseBlocks, runsText, type InlineRun } from '../lib/markdownBlocks';

function inline(runs: InlineRun[]): ReactNode {
  return runs.map((run, index) => (run.bold ? <strong key={index}>{run.text}</strong> : run.italic ? <em key={index}>{run.text}</em> : run.text));
}

/**
 * Shows an AI result with real headings, lists and tables. Everything is a
 * React text node, never HTML, so nothing in a result can run as code.
 * The explicit table roles keep tables readable to screen readers when phones
 * show them as cards.
 */
export function RichText({ text }: { text: string }) {
  const nodes: ReactNode[] = [];
  let items: ReactNode[] = [];
  let list: 'bullet' | 'numbered' | null = null;
  const close = () => {
    if (list) nodes.push(list === 'bullet' ? <ul key={nodes.length}>{items}</ul> : <ol key={nodes.length}>{items}</ol>);
    items = [];
    list = null;
  };

  for (const block of parseBlocks(text)) {
    if (block.kind === 'bullet' || block.kind === 'numbered') {
      if (list !== block.kind) close();
      list = block.kind;
      items.push(<li key={items.length} value={block.kind === 'numbered' ? block.number : undefined}>{inline(block.runs)}</li>);
      continue;
    }
    close();
    const key = nodes.length;
    if (block.kind === 'heading') {
      const Tag = (['h3', 'h4', 'h5'] as const)[block.level - 1];
      nodes.push(<Tag key={key}>{inline(block.runs)}</Tag>);
    } else if (block.kind === 'rule') {
      nodes.push(<hr key={key} />);
    } else if (block.kind === 'table') {
      nodes.push(
        <table role="table" key={key}>
          <thead role="rowgroup"><tr role="row">{block.header.map((cell, index) => <th role="columnheader" scope="col" key={index}>{inline(cell)}</th>)}</tr></thead>
          <tbody role="rowgroup">
            {block.rows.map((row, rowIndex) => (
              <tr role="row" key={rowIndex}>{row.map((cell, index) => <td role="cell" data-label={runsText(block.header[index])} key={index}>{inline(cell)}</td>)}</tr>
            ))}
          </tbody>
        </table>,
      );
    } else {
      nodes.push(<p key={key}>{inline(block.runs)}</p>);
    }
  }
  close();
  return <div className="rich-text">{nodes}</div>;
}

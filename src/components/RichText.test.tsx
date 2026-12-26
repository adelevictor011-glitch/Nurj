// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { RichText } from './RichText';
import { documentHtml } from '../lib/exportDoc';

const HOSTILE = '## Hi <script>window.hacked = 1</script>\n\n| A | B |\n|---|---|\n| <img src=x onerror="window.hacked=1"> | <script>window.hacked = 1</script> |';

it('shows HTML in a result as text, in the app and in the PDF', () => {
  const { container } = render(<RichText text={HOSTILE} />);
  expect(container.querySelector('script, img')).toBeNull();
  expect(container.querySelector('td')?.textContent).toContain('<img');
  const html = documentHtml('t', HOSTILE);
  expect(html).not.toMatch(/<script|<img/);
  expect(html).toContain('&lt;script&gt;');
});

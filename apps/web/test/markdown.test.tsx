import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { LinkRulesProvider, Markdown } from '../src/components/Markdown.js';
import type { LinkRule } from '../src/components/link-rules.js';

const show = (source: string, rules: readonly LinkRule[] = []) =>
  render(
    <MantineProvider env="test">
      <LinkRulesProvider rules={rules}>
        <Markdown>{source}</Markdown>
      </LinkRulesProvider>
    </MantineProvider>,
  );

const TABLE = '| name | size |\n| --- | ---: |\n| a | 1 |\n| b | 2 |';

describe('markdown, GitHub flavour', () => {
  it('[web-642] renders a table inside a focusable region named Table', () => {
    show(TABLE);

    const region = screen.getByRole('region', { name: 'Table' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(within(region).getByRole('table')).toBeInTheDocument();
    expect(within(region).getAllByRole('row')).toHaveLength(3);
  });

  it('[web-642] renders task items as Done and Not done marks with no form control', () => {
    const { container } = show('- [x] shipped\n- [ ] pending\n- plain');

    expect(screen.getAllByRole('img', { name: 'Done' })).toHaveLength(1);
    expect(screen.getAllByRole('img', { name: 'Not done' })).toHaveLength(1);
    expect(container.querySelector('input')).toBeNull();
    expect(container.querySelectorAll('li')).toHaveLength(3);
  });

  it('[web-642] strikes text through', () => {
    const { container } = show('this is ~~gone~~ now');

    expect(container.querySelector('del')).toHaveTextContent('gone');
  });

  it('[web-642] links a bare address like a written link', () => {
    show('open https://example.test/page and [written](https://example.test/other)');

    const bare = screen.getByRole('link', { name: 'https://example.test/page' });
    const written = screen.getByRole('link', { name: 'written' });
    expect(bare).toHaveAttribute('target', '_blank');
    expect(bare).toHaveAttribute('rel', written.getAttribute('rel'));
    expect(bare.getAttribute('rel')).toBe('noopener noreferrer nofollow');
  });

  it('[web-642] does not link an autolinked address a second time and still applies rules outside code', () => {
    show('see https://tracker.example/browse/ABC-1 and ABC-2 and `ABC-3`', [
      { pattern: 'ABC-(\\d+)', url: 'https://other.example/$1' },
    ]);

    expect(screen.getAllByRole('link')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'ABC-2' })).toHaveAttribute(
      'href',
      'https://other.example/2',
    );
    expect(screen.queryByRole('link', { name: 'ABC-3' })).not.toBeInTheDocument();
  });

  it('[web-642] makes a footnote reference an in-page link and keeps two messages ids apart', () => {
    const note = 'claim[^1]\n\n[^1]: the source';
    const { container } = render(
      <MantineProvider env="test">
        <Markdown>{note}</Markdown>
        <Markdown>{note}</Markdown>
      </MantineProvider>,
    );

    const references = container.querySelectorAll<HTMLAnchorElement>('sup a');
    expect(references).toHaveLength(2);
    const inPage = container.querySelectorAll<HTMLAnchorElement>('a[href^="#"]');
    expect(inPage).toHaveLength(4);
    for (const link of inPage) {
      expect(link).not.toHaveAttribute('target');
      expect(container.querySelector(link.hash)).not.toBeNull();
    }
    const backLinks = screen.getAllByRole('link', { name: /^Back to reference/ });
    expect(backLinks).toHaveLength(2);
    for (const element of container.querySelectorAll('[aria-describedby], [aria-labelledby]')) {
      const targets = `${element.getAttribute('aria-describedby') ?? ''} ${element.getAttribute('aria-labelledby') ?? ''}`;
      for (const id of targets.split(' ').filter((value) => value !== '')) {
        expect(container.querySelector(`[id="${id}"]`)).not.toBeNull();
      }
    }
    expect(references[0]?.getAttribute('href')).not.toBe(references[1]?.getAttribute('href'));
    const ids = [...container.querySelectorAll('[id]')].map((element) => element.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('markdown, code blocks', () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

  it('[web-645] labels a fenced block with its language and copies the code without fence or last line break', async () => {
    const { container } = show('```ts\nconst a = 1;\n\nconst b = 2;\n```');

    expect(container.querySelector('.markdown-code')).toHaveAttribute('data-language', 'ts');
    await waitFor(() => expect(container.querySelector('.hljs')).not.toBeNull());
    expect(container.querySelector('.markdown')?.textContent).toBe(
      'const a = 1;\n\nconst b = 2;\n',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));

    expect(writeText).toHaveBeenCalledWith('const a = 1;\n\nconst b = 2;');
    expect(await screen.findByRole('status')).toHaveTextContent('Copied.');
  });

  it('[web-645] shows a refusal beside the button when the browser does not allow copying', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    const { container } = show('```ts\nconst a = 1;\n```');

    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));

    const refusal = await screen.findByRole('alert');
    expect(refusal).toHaveTextContent('The browser did not allow copying.');
    expect(container.querySelector('.markdown-code-head')).toContainElement(refusal);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('[web-644] keeps focus on a code block and a table when the message renders again', () => {
    const page = (note: string) => (
      <MantineProvider env="test">
        <p>{note}</p>
        <Markdown>{`\`\`\`\nwide\n\`\`\`\n\n${TABLE}`}</Markdown>
      </MantineProvider>
    );
    const { container, rerender } = render(page('first'));

    container.querySelector<HTMLElement>('pre')?.focus();
    rerender(page('second'));
    expect(document.activeElement).toBe(container.querySelector('pre'));

    screen.getByRole('region', { name: 'Table' }).focus();
    rerender(page('third'));
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Table' }));
  });

  it('[web-645] gives a block with no language and an indented block the button and no label', () => {
    const { container } = show('```\nplain\n```\n\ntext\n\n    indented');

    expect(screen.getAllByRole('button', { name: 'Copy code' })).toHaveLength(2);
    expect(container.querySelectorAll('.markdown-code')).toHaveLength(2);
    expect(container.querySelector('[data-language]')).toBeNull();
  });
});

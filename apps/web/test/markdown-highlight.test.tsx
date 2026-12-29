import { MantineProvider } from '@mantine/core';
import { render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Markdown } from '../src/components/Markdown.js';

const show = (source: string) =>
  render(
    <MantineProvider env="test">
      <Markdown>{source}</Markdown>
    </MantineProvider>,
  );

const TS = '```ts\nconst answer = 42; // reply\n```';

describe('code highlighting', () => {
  it('[web-641] shows a known language as plain text first, then coloured, with the same text', async () => {
    const { container } = show(TS);
    const code = container.querySelector('pre code') as HTMLElement;
    const before = code.textContent;

    expect(container.querySelector('pre span')).toBeNull();

    await waitFor(() => expect(container.querySelector('.hljs-keyword')).not.toBeNull());

    expect(container.querySelector('pre code')?.textContent).toBe(before);
    expect(container.querySelector('.hljs-comment')).not.toBeNull();
  });

  it('[web-641] leaves an unknown language, no language and a very long block plain', async () => {
    const long = `\`\`\`ts\n${'const a = 1;\n'.repeat(2_000)}\`\`\``;
    const { container } = show(
      `${TS}\n\n\`\`\`nope\nconst a = 1;\n\`\`\`\n\n\`\`\`\nconst a = 1;\n\`\`\`\n\n${long}`,
    );

    await waitFor(() => expect(container.querySelector('.hljs-keyword')).not.toBeNull());

    const blocks = [...container.querySelectorAll('pre')];
    expect(blocks).toHaveLength(4);
    expect(blocks.slice(1).map((block) => block.querySelector('span'))).toEqual([null, null, null]);
  });
});

describe('code shown as text', () => {
  const HTML = '<script>alert(1)</script>\n<img src=x onerror=alert(1)>';

  it('[web-642] renders HTML inside a fence as text, before and after highlighting', async () => {
    const { container } = show(`\`\`\`html\n${HTML}\n\`\`\``);
    const root = container.querySelector('.markdown') as HTMLElement;

    expect(root.querySelector('script, img')).toBeNull();
    expect(root.textContent).toContain('<script>alert(1)</script>');

    await waitFor(() => expect(root.querySelector('.hljs-tag')).not.toBeNull());

    expect(root.querySelector('script, img')).toBeNull();
    expect(root.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('[web-642] adds no element and no attribute for a hostile fence language', async () => {
    const { container } = show(`\`\`\`"><img src=x onerror=alert(1)>\nplain\n\`\`\`\n\n${TS}`);

    await waitFor(() => expect(container.querySelector('.hljs-keyword')).not.toBeNull());

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[onerror]')).toBeNull();
    expect(container.querySelector('.markdown-code')).toHaveAttribute('data-language', '"><img');
  });
});

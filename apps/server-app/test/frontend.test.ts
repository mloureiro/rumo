import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const frontend = join(app, 'frontend');
const PAGES = ['setup.html', 'connect.html', 'pair.html'];
const read = (path: string): string => readFileSync(path, 'utf8');
const stylesheet = read(join(frontend, 'style.css'));

describe('[server-app-092] server app windows', () => {
  it.each(PAGES)('%s links tokens, the three icon weights, then its own stylesheet', (page) => {
    const links = [
      ...read(join(frontend, page)).matchAll(/<link rel="stylesheet" href="([^"]+)"/g),
    ];
    expect(links.map((match) => match[1])).toEqual([
      'tokens.css',
      'vendor/phosphor/regular/style.css',
      'vendor/phosphor/bold/style.css',
      'vendor/phosphor/fill/style.css',
      'style.css',
    ]);
  });

  it('keeps every colour in the tokens', () => {
    expect(stylesheet).not.toMatch(
      /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(|GrayText|Canvas|currentColor/i,
    );
  });

  it('styles every class its pages use', () => {
    const used = new Set(
      PAGES.flatMap((page) =>
        [...read(join(frontend, page)).matchAll(/class="([^"]+)"/g)].flatMap((match) =>
          (match[1] ?? '').split(/\s+/),
        ),
      ),
    );
    const unstyled = [...used].filter(
      (name) => !/^ph(-|$)/.test(name) && !stylesheet.includes(`.${name}`),
    );
    expect(unstyled).toEqual([]);
  });

  it('gives the disabled look to every disabled button except the busy pressed one', () => {
    const selectors = [...stylesheet.matchAll(/([^{}]*button[^{}]*:disabled[^{}]*)\{/g)]
      .flatMap((match) => (match[1] ?? '').split(','))
      .map((selector) => selector.trim())
      .filter((selector) => !selector.includes(':hover'));
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) expect(selector).toContain(":not([aria-busy='true'])");
  });

  it('writes no pixel size in the stylesheet except 0 and 1px', () => {
    const literals = [...stylesheet.matchAll(/(?<![\w.-])(\d*\.?\d+)px/g)]
      .map((match) => match[0])
      .filter((literal) => literal !== '0px' && literal !== '1px');
    expect(literals).toEqual([]);
  });

  it('lets the window load fonts from its own files and nothing else by default', () => {
    const config = JSON.parse(read(join(app, 'src-tauri', 'tauri.conf.json'))) as {
      app: { security: { csp: string } };
    };
    const directives = config.app.security.csp.split(';').map((part) => part.trim());
    expect(directives).toContain("font-src 'self'");
    expect(directives).toContain("default-src 'none'");
  });
});

describe('[server-app-093] Set up window', () => {
  it('titles Set up with the product name and drops the repository keys section', () => {
    const setup = read(join(frontend, 'setup.html'));
    expect(setup).toContain('<h1>Set up the Rumo server</h1>');
    expect(setup).not.toMatch(/Keys that can wait|repository/i);
  });
});

describe('[server-app-104] one Copy height', () => {
  const rule = (selector: string): string =>
    stylesheet.match(
      new RegExp(`(?:^|\\n)${selector.replace(/[.:]/g, '\\$&')}\\s*\\{([^}]*)\\}`),
    )?.[1] ?? '';

  it('sets the compact height on every Copy button whatever holds it', () => {
    expect(rule('button.copy')).toMatch(/min-height:\s*var\(--copy-h\)/);
    expect(stylesheet).not.toMatch(/\.cmd button|\.pair-row button|\.help button/);
  });

  it('centres the secret box so its button keeps that height', () => {
    expect(rule('.pair-row')).toMatch(/align-items:\s*center/);
  });
});

describe('[server-app-094] Pair and Connect windows', () => {
  it.each(['connect.html', 'pair.html'])('%s has exactly one filled button', (page) => {
    const filled = read(join(frontend, page)).match(/class="primary"/g) ?? [];
    expect(filled).toHaveLength(1);
  });
});

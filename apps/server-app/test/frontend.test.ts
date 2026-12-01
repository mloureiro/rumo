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
  it.each(PAGES)('%s links tokens, both icon weights, then its own stylesheet', (page) => {
    const links = [
      ...read(join(frontend, page)).matchAll(/<link rel="stylesheet" href="([^"]+)"/g),
    ];
    expect(links.map((match) => match[1])).toEqual([
      'tokens.css',
      'vendor/phosphor/regular/style.css',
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
    const unstyled = [...used].filter((name) => !stylesheet.includes(`.${name}`));
    expect(unstyled).toEqual([]);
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

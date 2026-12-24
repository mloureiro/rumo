import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PHOSPHOR_DIR,
  collectOutputs,
  loadSource,
  resolveColourTheme,
  resolveTokens,
  staleFiles,
  themeChoices,
  SCHEMES,
  type OutputFile,
} from '../src/tokens.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const outputs = await collectOutputs(root);
const resolved = resolveTokens(loadSource(root));

function readCommitted(path: string): OutputFile | undefined {
  try {
    return readFileSync(join(root, path));
  } catch {
    return undefined;
  }
}

function tamper(content: OutputFile): OutputFile {
  if (typeof content === 'string') return content.replace(/\S/, (c) => (c === 'x' ? 'y' : 'x'));
  const copy = Buffer.from(content);
  copy[0] = (copy[0] ?? 0) ^ 0xff;
  return copy;
}

describe('generated token files', () => {
  it.each([...outputs.keys()])('[repo-010] %s equals what pnpm tokens writes', (path) => {
    const expected = new Map([[path, outputs.get(path)!]]);
    expect(staleFiles(expected, readCommitted)).toEqual([]);
  });

  it.each([...outputs.keys()])('[repo-010] a hand edit of %s is reported stale', (path) => {
    const edited = new Map([[path, tamper(outputs.get(path)!)]]);
    expect(staleFiles(edited, readCommitted)).toEqual([path]);
  });

  it.each(['regular', 'bold', 'fill'])('[repo-010] vendors the %s icon weight', (weight) => {
    expect([...outputs.keys()]).toContain(`${PHOSPHOR_DIR}/${weight}/style.css`);
  });

  it('[repo-010] a missing file is reported stale', () => {
    expect(staleFiles(new Map([['no/such/file.css', 'x']]), readCommitted)).toEqual([
      'no/such/file.css',
    ]);
  });
});

function validSource(
  light: Record<string, unknown>,
  dark: Record<string, unknown>,
): Record<string, unknown> {
  return {
    defaultTheme: 'a',
    themes: { a: { name: 'A', light, dark } },
    font: { sans: 'sans-serif' },
    text: {
      web: { body: { size: 16, line: 1.5 } },
      native: { body: { size: 13, line: 1.5 } },
    },
    space: { 1: 4 },
    radius: { sm: 4 },
    size: { 'pill-h': 28 },
    icon: { web: { sm: 14 }, native: { sm: 13 } },
    shadow: { float: { light: '0 0 1px black', dark: '0 0 2px black' } },
    motion: {
      duration: { fast: 120 },
      ease: { standard: 'ease' },
      opacity: { 'pulse-text': 0.84 },
    },
    breakpoint: { tablet: 48 },
  };
}

const swatch = [0.5, 0.1, 200];
const roles = {
  accent: swatch,
  'surface-page': swatch,
  'surface-sunken': swatch,
  'surface-raised': swatch,
  'border-subtle': swatch,
  'border-strong': swatch,
  'text-muted': swatch,
  text: swatch,
  'text-strong': swatch,
};

describe('resolveTokens', () => {
  it('[repo-010] accepts a minimal source', () => {
    const tokens = resolveTokens(validSource(roles, roles));
    expect(tokens.themes[0]?.colour.light['accent']).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('[repo-010] names the token when an alias points at an unknown token', () => {
    const source = validSource({ ...roles, link: 'nowhere' }, { ...roles, link: 'accent' });
    expect(() => resolveTokens(source)).toThrow(/token "link".*unknown token "nowhere"/);
  });

  it('[repo-010] names the token when aliases form a cycle', () => {
    const source = validSource(
      { first: 'second', second: 'first' },
      { first: swatch, second: swatch },
    );
    expect(() => resolveTokens(source)).toThrow(/token "first": cycle first -> second -> first/);
  });

  it('[repo-010] names the token when a rule refers to itself', () => {
    const source = validSource({ hover: { shift: ['hover', -0.05] } }, { hover: swatch });
    expect(() => resolveTokens(source)).toThrow(/token "hover": cycle/);
  });

  it('[repo-010] names the token present in one scheme and missing in the other', () => {
    const source = validSource({ ...roles, extra: swatch }, roles);
    expect(() => resolveTokens(source)).toThrow(
      /token "extra": present in a light, missing in a dark/,
    );
  });

  it('[repo-010] names the token one theme lacks and another has', () => {
    const source = validSource(roles, roles);
    source['themes'] = {
      a: { name: 'A', light: roles, dark: roles },
      b: { name: 'B', light: { ...roles, extra: swatch }, dark: { ...roles, extra: swatch } },
    };
    expect(() => resolveTokens(source)).toThrow(
      /token "extra": present in b light, missing in a light/,
    );
  });

  it('[repo-010] refuses a default theme that names no theme', () => {
    const source = { ...validSource(roles, roles), defaultTheme: 'zz' };
    expect(() => resolveTokens(source)).toThrow(/defaultTheme: "zz" names no theme/);
  });

  it('[repo-010] names the token whose value has an unknown shape', () => {
    const source = validSource({ ...roles, 'surface-page': 'rgb(0 0 0)'.length }, roles);
    expect(() => resolveTokens(source)).toThrow(/token "surface-page": value of unknown shape/);
  });

  it('[repo-010] names a group that is not part of the grammar', () => {
    const source = { ...validSource(roles, roles), zindex: {} };
    expect(() => resolveTokens(source)).toThrow(/token group "zindex": unknown group/);
  });

  it('[repo-010] emits the motion opacities as unitless properties', () => {
    expect(resolveTokens(validSource(roles, roles)).opacity).toEqual({ 'pulse-text': 0.84 });
  });

  it.each([0, 1.2])('[repo-010] refuses a motion opacity of %s', (value) => {
    const source = validSource(roles, roles);
    source['motion'] = { duration: {}, ease: {}, opacity: { 'pulse-text': value } };
    expect(() => resolveTokens(source)).toThrow(
      /token motion\.opacity\.pulse-text: opacity must lie in \(0, 1\]/,
    );
  });
});

describe('colour rules', () => {
  it('[repo-010] resolves shift, mix and gamut mapping to the palette values', () => {
    const hex = resolveColourTheme({
      accent: [0.5, 0.16, 268],
      hover: { shift: ['accent', -0.05] },
      page: [0.975, 0.004, 255],
      subtle: { mix: ['accent', 'page', 0.12] },
      tint: [0.965, 0.032, 80],
      alias: 'accent',
    });
    expect(hex).toEqual({
      accent: '#3d5abd',
      hover: '#304aac',
      page: '#f5f7f9',
      subtle: '#dde4f3',
      tint: '#fff2dc',
      alias: '#3d5abd',
    });
  });

  it.each(resolved.themes.map(({ id }) => id))(
    '[repo-010] %s: the derived Mantine tuples anchor on the accent and the surfaces',
    (id) => {
      const theme = resolved.themes.find((entry) => entry.id === id)!;
      const { rumo, gray, dark } = theme.mantine;
      expect(rumo.light[6]).toBe(theme.colour.light['accent']);
      expect(rumo.dark[5]).toBe(theme.colour.dark['accent']);
      expect(gray[0]).toBe(theme.colour.light['surface-page']);
      expect(gray[9]).toBe(theme.colour.light['text-strong']);
      expect(dark[7]).toBe(theme.colour.dark['surface-page']);
      expect(dark[0]).toBe(theme.colour.dark['text']);
    },
  );
});

describe('themes', () => {
  it('[repo-010] lists the ten themes with Aubergine as the default', () => {
    expect(resolved.themes.map(({ id }) => id)).toEqual([
      'n2',
      'n1',
      'n3',
      'n4',
      'n6',
      'p0',
      'p1',
      'p2',
      'p3',
      'p5',
    ]);
    expect(resolved.defaultTheme).toBe('n2');
  });

  it('[repo-010] the web CSS scopes every theme but the default under its own attribute', () => {
    const css = String(outputs.get('apps/web/src/theme/tokens.css'));
    for (const { id } of resolved.themes) {
      const scoped = css.includes(`[data-rumo-theme='${id}']`);
      expect(scoped, `theme ${id}`).toBe(id !== resolved.defaultTheme);
    }
  });

  it.each(['apps/server-app/frontend/tokens.css', 'apps/client-app/src/native/shared/tokens.css'])(
    '[repo-010] %s carries the default theme only',
    (path) => {
      expect(String(outputs.get(path))).not.toContain('data-rumo-theme');
    },
  );

  it('[repo-010] each theme offers five dots, in the order of the Theme page, and its paint colours', () => {
    const [aubergine] = themeChoices(resolved);
    const light = resolved.themes[0]!.colour.light;
    expect(aubergine?.dots.light).toEqual([
      light['surface-page'],
      light['text-strong'],
      light['accent'],
      light['status-needs-me'],
      light['status-done'],
    ]);
    expect(aubergine?.paint.light).toEqual({
      page: light['surface-page'],
      border: light['border-strong'],
      ink: light['text-strong'],
    });
  });
});

function luminance(hex: string): number {
  const channel = (start: number): number => {
    const c = parseInt(hex.slice(start, start + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(foreground: string, background: string): number {
  const [a, b] = [luminance(foreground), luminance(background)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

type Pair = readonly [foreground: string, background: string, floor: number, use: string];

const STATUSES = ['backlog', 'closed', 'todo', 'waiting', 'running', 'done'] as const;

const PAIRS: Pair[] = [
  ['text-strong', 'surface-page', 4.5, 'Headings on the page'],
  ['text-strong', 'surface-raised', 4.5, 'Card titles'],
  ['text-strong', 'surface-sunken', 4.5, 'Column header labels'],
  ['text', 'surface-page', 4.5, 'Body on the page'],
  ['text', 'surface-raised', 4.5, 'Body on cards and dialogs'],
  ['text', 'surface-sunken', 4.5, 'Prompt and command blocks'],
  ['text-muted', 'surface-page', 4.5, 'Metadata on the page'],
  ['text-muted', 'surface-raised', 4.5, 'Card metadata, help text'],
  ['text-muted', 'surface-sunken', 4.5, 'Column counts'],
  ['text-muted', 'status-needs-me-subtle', 4.5, 'Muted text in the Needs me column'],
  ['text-on-accent', 'accent', 4.5, 'Primary button label'],
  ['text-on-accent', 'accent-hover', 4.5, 'Primary button label, hover'],
  ['accent-text', 'surface-page', 4.5, 'Links on the page'],
  ['accent-text', 'surface-raised', 4.5, 'Links and quiet buttons on cards'],
  ['accent-text', 'surface-sunken', 4.5, 'Links in sunken blocks'],
  ['accent-text', 'accent-subtle', 4.5, 'Selected row label'],
  ['text-strong', 'accent-subtle', 4.5, 'Selected row, strong label'],
  ['accent', 'surface-raised', 3, 'Primary button edge on raised'],
  ['accent', 'surface-page', 3, 'Primary button edge on page'],
  ['border-strong', 'surface-page', 3, 'Input outline on page'],
  ['border-strong', 'surface-raised', 3, 'Input and secondary button outline'],
  ['border-strong', 'surface-sunken', 3, 'Outline inside sunken blocks'],
  ['focus-ring', 'surface-page', 3, 'Focus ring on the page'],
  ['focus-ring', 'surface-raised', 3, 'Focus ring on raised'],
  ['focus-ring', 'surface-sunken', 3, 'Focus ring in columns'],
  ['focus-ring', 'status-needs-me-subtle', 3, 'Focus ring in the Needs me column'],
  ['danger', 'surface-page', 4.5, 'Destructive text button on page'],
  ['danger', 'surface-raised', 4.5, 'Destructive text button, inline error'],
  ['danger', 'danger-subtle', 4.5, 'Error banner text'],
  ['text-strong', 'danger-subtle', 4.5, 'Alert message'],
  ['success', 'surface-raised', 4.5, 'Success text'],
  ['success', 'success-subtle', 4.5, 'Success banner text'],
  ['warning', 'surface-raised', 4.5, 'Warning text'],
  ['warning', 'warning-subtle', 4.5, 'Warning banner text'],
  ['info', 'surface-raised', 4.5, 'Info text'],
  ['info', 'info-subtle', 4.5, 'Info banner text'],
  ...STATUSES.flatMap((status): Pair[] => [
    [
      `status-${status}`,
      `status-${status}-subtle`,
      4.5,
      status === 'closed'
        ? 'Closed, Paused and Ended badge label on its tint'
        : `${status} label on its tint`,
    ],
    [`status-${status}`, 'surface-raised', 4.5, `${status} label or time on a card`],
    [
      `status-${status}`,
      'surface-sunken',
      status === 'done' ? 4.5 : 3,
      `${status} glyph in the column header`,
    ],
  ]),
  ['text-on-needs-me', 'status-needs-me', 4.5, 'Needs me badge label'],
  ['status-needs-me-strong', 'status-needs-me-subtle', 4.5, 'Needs me text on its tint'],
  ['status-needs-me-strong', 'surface-raised', 4.5, 'Needs me time on a card'],
  ['text-strong', 'status-needs-me-subtle', 4.5, 'Text in the Needs me column'],
  ['text-on-priority-urgent', 'priority-urgent', 4.5, 'Urgent badge label'],
  ['priority-urgent', 'surface-raised', 3, 'Urgent fill against raised'],
  ['priority-urgent', 'status-needs-me-subtle', 3, 'Urgent fill against the Needs me tint'],
  ['priority-high', 'priority-high-subtle', 4.5, 'High badge label on its tint'],
  ['priority-high', 'surface-raised', 4.5, 'High badge on raised'],
  ['pr-open', 'surface-raised', 4.5, 'Open pull request on raised'],
  ['pr-merged', 'surface-raised', 4.5, 'Merged pull request on raised'],
  ['pr-merged', 'surface-sunken', 4.5, 'Merged pull request on sunken'],
  ['proposal', 'proposal-subtle', 4.5, 'Proposals count on its tint'],
  ['proposal', 'surface-raised', 4.5, 'Proposal sparkle on raised'],
  ['proposal', 'surface-page', 4.5, 'Proposal sparkle on the page'],
  ['accent-text', 'accent-subtle-raised', 4.5, 'Quiet button label on its hover ground'],
  ['text-muted', 'accent-subtle', 4.5, 'Muted text on a selected row'],
  ['status-waiting-border', 'surface-page', 3, 'Waiting column border on the page'],
  ['text-disabled', 'surface-page', 3, 'Disabled label on the page'],
  ['text-disabled', 'surface-raised', 3, 'Disabled label on raised'],
  ['text-disabled', 'surface-sunken', 3, 'Disabled pill label on sunken'],
  ['focus-ring', 'accent-subtle-raised', 3, 'Highlight bar on the current value of a menu'],
];

const FLOAT_EDGE_PAIRS: Pair[] = [
  ['border-float', 'surface-raised', 3, 'Menu edge against a raised card'],
  ['border-float', 'surface-page', 3, 'Menu edge against the page'],
  ['border-float', 'surface-sunken', 3, 'Menu edge against a column'],
];

const everyScheme = resolved.themes.flatMap((theme) =>
  SCHEMES.map((scheme) => ({ id: theme.id, scheme, colours: theme.colour[scheme] })),
);

describe('contrast floors', () => {
  it.each(PAIRS)('[repo-010] %s on %s meets %s (%s)', (foreground, background, floor) => {
    for (const { id, scheme, colours } of everyScheme) {
      const fg = colours[foreground];
      const bg = colours[background];
      expect(fg, `${foreground} in ${id} ${scheme}`).toBeDefined();
      expect(bg, `${background} in ${id} ${scheme}`).toBeDefined();
      expect(
        contrast(fg!, bg!),
        `${foreground} on ${background}, ${id} ${scheme}`,
      ).toBeGreaterThanOrEqual(floor);
    }
  });

  it.each(FLOAT_EDGE_PAIRS)(
    '[repo-010] dark: %s on %s meets %s (%s)',
    (foreground, background, floor) => {
      for (const { id, scheme, colours } of everyScheme) {
        if (scheme === 'dark') {
          expect(
            contrast(colours[foreground]!, colours[background]!),
            `${foreground} on ${background}, ${id} dark`,
          ).toBeGreaterThanOrEqual(floor);
        }
      }
    },
  );

  it('[repo-011] in dark, the Waiting border is at most half as contrasted as the Needs me fill', () => {
    for (const { id, scheme, colours } of everyScheme) {
      if (scheme === 'dark') {
        const page = colours['surface-page']!;
        expect(
          contrast(colours['status-waiting-border']!, page),
          `Waiting border, ${id} dark`,
        ).toBeLessThanOrEqual(contrast(colours['status-needs-me']!, page) / 2);
      }
    }
  });
});

describe('disabled text', () => {
  it('[repo-012] the disabled text is less contrasted than the muted text on raised', () => {
    for (const { id, scheme, colours } of everyScheme) {
      const raised = colours['surface-raised']!;
      expect(colours['text-disabled'], `text-disabled in ${id} ${scheme}`).toBeDefined();
      expect(contrast(colours['text-disabled']!, raised), `${id} ${scheme}`).toBeLessThan(
        contrast(colours['text-muted']!, raised),
      );
    }
  });
});

describe('pulse text floor', () => {
  const blend = (foreground: string, background: string, alpha: number): string =>
    '#' +
    [1, 3, 5]
      .map((start) => {
        const fg = parseInt(foreground.slice(start, start + 2), 16);
        const bg = parseInt(background.slice(start, start + 2), 16);
        return Math.round(fg * alpha + bg * (1 - alpha))
          .toString(16)
          .padStart(2, '0');
      })
      .join('');

  it('[repo-010] status-running at the faintest pulse meets 4.5 on raised', () => {
    const alpha = resolved.opacity['pulse-text']!;
    for (const { id, scheme, colours } of everyScheme) {
      const faint = blend(colours['status-running']!, colours['surface-raised']!, alpha);
      expect(contrast(faint, colours['surface-raised']!), `${id} ${scheme}`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });
});

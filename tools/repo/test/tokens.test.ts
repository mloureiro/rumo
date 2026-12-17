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
  type OutputFile,
  type Theme,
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

const ramp = (hue: number): number[][] =>
  Array.from({ length: 10 }, (_, i) => [0.95 - i * 0.08, 0.01, hue]);

function validSource(colour: Record<Theme, Record<string, unknown>>): Record<string, unknown> {
  return {
    colour,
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
    mantine: { rumo: ramp(268), gray: ramp(255), dark: ramp(255) },
  };
}

const swatch = [0.5, 0.1, 200];

describe('resolveTokens', () => {
  it('[repo-010] accepts a minimal source', () => {
    const tokens = resolveTokens(validSource({ light: { page: swatch }, dark: { page: swatch } }));
    expect(tokens.colour.light['page']).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('[repo-010] names the token when an alias points at an unknown token', () => {
    const source = validSource({
      light: { page: swatch, link: 'nowhere' },
      dark: { page: swatch, link: 'page' },
    });
    expect(() => resolveTokens(source)).toThrow(/token "link".*unknown token "nowhere"/);
  });

  it('[repo-010] names the token when aliases form a cycle', () => {
    const source = validSource({
      light: { first: 'second', second: 'first' },
      dark: { first: swatch, second: swatch },
    });
    expect(() => resolveTokens(source)).toThrow(/token "first": cycle first -> second -> first/);
  });

  it('[repo-010] names the token when a rule refers to itself', () => {
    const source = validSource({
      light: { hover: { shift: ['hover', -0.05] } },
      dark: { hover: swatch },
    });
    expect(() => resolveTokens(source)).toThrow(/token "hover": cycle/);
  });

  it('[repo-010] names the token present in one theme and missing in the other', () => {
    const source = validSource({
      light: { page: swatch, accent: swatch },
      dark: { page: swatch },
    });
    expect(() => resolveTokens(source)).toThrow(
      /token "accent": present in light, missing in dark/,
    );
  });

  it('[repo-010] names the token whose value has an unknown shape', () => {
    const source = validSource({
      light: { page: 'rgb(0 0 0)'.length, accent: swatch },
      dark: { page: swatch, accent: swatch },
    });
    expect(() => resolveTokens(source)).toThrow(/token "page": value of unknown shape/);
  });

  it('[repo-010] names a group that is not part of the grammar', () => {
    const source = { ...validSource({ light: { a: swatch }, dark: { a: swatch } }), zindex: {} };
    expect(() => resolveTokens(source)).toThrow(/token group "zindex": unknown group/);
  });

  it('[repo-010] emits the motion opacities as unitless properties', () => {
    const source = validSource({ light: { page: swatch }, dark: { page: swatch } });
    expect(resolveTokens(source).opacity).toEqual({ 'pulse-text': 0.84 });
  });

  it.each([0, 1.2])('[repo-010] refuses a motion opacity of %s', (value) => {
    const source = validSource({ light: { page: swatch }, dark: { page: swatch } });
    source['motion'] = { duration: {}, ease: {}, opacity: { 'pulse-text': value } };
    expect(() => resolveTokens(source)).toThrow(
      /token motion\.opacity\.pulse-text: opacity must lie in \(0, 1\]/,
    );
  });

  it('[repo-010] names the Mantine step whose lightness does not decrease', () => {
    const source = validSource({ light: { a: swatch }, dark: { a: swatch } });
    const steps = ramp(268);
    steps[4] = [0.99, 0.01, 268];
    source['mantine'] = { rumo: steps, gray: ramp(255), dark: ramp(255) };
    expect(() => resolveTokens(source)).toThrow(/token mantine\.rumo\[4\]/);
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

  it('[repo-010] anchors the Mantine tuples on the accent and the page', () => {
    const { rumo, gray, dark } = resolved.mantine;
    expect(rumo[6]).toBe(resolved.colour.light['accent']);
    expect(rumo[5]).toBe(resolved.colour.dark['accent']);
    expect(gray[0]).toBe(resolved.colour.light['surface-page']);
    expect(dark[7]).toBe(resolved.colour.dark['surface-page']);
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

const STATUSES = ['backlog', 'todo', 'waiting', 'running', 'done'] as const;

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
      status === 'backlog'
        ? 'Backlog and Paused badge label on its tint'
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
  ['status-needs-me-strong', 'surface-page', 3, 'Needs me column border on the page'],
  ['text-strong', 'status-needs-me-subtle', 4.5, 'Text in the Needs me column'],
  ['text-on-priority-urgent', 'priority-urgent', 4.5, 'Urgent badge label'],
  ['priority-urgent', 'surface-raised', 3, 'Urgent fill against raised'],
  ['priority-urgent', 'status-needs-me-subtle', 3, 'Urgent fill against the Needs me tint'],
  ['priority-high', 'priority-high-subtle', 4.5, 'High badge label on its tint'],
  ['priority-high', 'surface-raised', 4.5, 'High badge on raised'],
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

describe('contrast floors', () => {
  it.each(PAIRS)('[repo-010] %s on %s meets %s (%s)', (foreground, background, floor) => {
    for (const theme of ['light', 'dark'] as const) {
      const colours = resolved.colour[theme];
      const fg = colours[foreground];
      const bg = colours[background];
      expect(fg, `${foreground} in ${theme}`).toBeDefined();
      expect(bg, `${background} in ${theme}`).toBeDefined();
      expect(contrast(fg!, bg!), `${foreground} on ${background}, ${theme}`).toBeGreaterThanOrEqual(
        floor,
      );
    }
  });

  it.each(FLOAT_EDGE_PAIRS)(
    '[repo-010] dark: %s on %s meets %s (%s)',
    (foreground, background, floor) => {
      const colours = resolved.colour.dark;
      expect(
        contrast(colours[foreground]!, colours[background]!),
        `${foreground} on ${background}, dark`,
      ).toBeGreaterThanOrEqual(floor);
    },
  );

  it('[repo-011] in dark, the Waiting border is at most half as contrasted as the Needs me border', () => {
    const colours = resolved.colour.dark;
    const page = colours['surface-page']!;
    expect(contrast(colours['status-waiting-border']!, page)).toBeLessThanOrEqual(
      contrast(colours['status-needs-me-strong']!, page) / 2,
    );
  });
});

describe('disabled text', () => {
  it.each(['light', 'dark'] as const)(
    '[repo-012] in %s, the disabled text is less contrasted than the muted text on raised',
    (theme) => {
      const colours = resolved.colour[theme];
      const raised = colours['surface-raised']!;
      expect(colours['text-disabled'], `text-disabled in ${theme}`).toBeDefined();
      expect(contrast(colours['text-disabled']!, raised)).toBeLessThan(
        contrast(colours['text-muted']!, raised),
      );
    },
  );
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

  it.each(['light', 'dark'] as const)(
    '[repo-010] status-running at the faintest pulse meets 4.5 on raised in %s',
    (theme) => {
      const colours = resolved.colour[theme];
      const alpha = resolved.opacity['pulse-text']!;
      const faint = blend(colours['status-running']!, colours['surface-raised']!, alpha);
      expect(contrast(faint, colours['surface-raised']!)).toBeGreaterThanOrEqual(4.5);
    },
  );
});

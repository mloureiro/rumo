import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';

export const TOKENS_SOURCE = 'assets/tokens/tokens.json';
export const WEB_TOKENS_CSS = 'apps/web/src/theme/tokens.css';
export const WEB_TOKENS_TS = 'apps/web/src/theme/tokens.ts';
export const SERVER_APP_TOKENS_CSS = 'apps/server-app/frontend/tokens.css';
export const CLIENT_APP_TOKENS_CSS = 'apps/client-app/src/native/shared/tokens.css';
export const PHOSPHOR_DIR = 'apps/server-app/frontend/vendor/phosphor';

export const SCHEMES = ['light', 'dark'] as const;
export const PLATFORMS = ['web', 'native'] as const;

export type Scheme = (typeof SCHEMES)[number];
export type Platform = (typeof PLATFORMS)[number];
export type Oklch = readonly [number, number, number];
export type OutputFile = string | Buffer;

export interface TextStep {
  size: number;
  line: number;
}

export interface ResolvedTheme {
  id: string;
  name: string;
  colour: Record<Scheme, Record<string, string>>;
  mantine: {
    rumo: Record<Scheme, string[]>;
    gray: string[];
    dark: string[];
  };
}

export interface ResolvedTokens {
  defaultTheme: string;
  themes: ResolvedTheme[];
  font: Record<string, string>;
  text: Record<Platform, Record<string, TextStep>>;
  space: Record<string, number>;
  radius: Record<string, number>;
  size: Record<string, number>;
  icon: Record<Platform, Record<string, number>>;
  shadow: Record<Scheme, Record<string, string>>;
  duration: Record<string, number>;
  ease: Record<string, string>;
  opacity: Record<string, number>;
  breakpoint: Record<string, number>;
}

const GROUPS = [
  'defaultTheme',
  'themes',
  'font',
  'text',
  'space',
  'radius',
  'size',
  'icon',
  'shadow',
  'motion',
  'breakpoint',
];

const GENERATED_NOTE = 'Generated from assets/tokens/tokens.json by pnpm tokens; do not edit.';

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number): number =>
  c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

type Vec3 = [number, number, number];

function oklabToLinearSrgb([L, a, b]: Vec3): Vec3 {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function linearSrgbToOklab([r, g, b]: Vec3): Vec3 {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const lchToLab = ([L, C, H]: Oklch): Vec3 => [
  L,
  C * Math.cos((H * Math.PI) / 180),
  C * Math.sin((H * Math.PI) / 180),
];

const inGamut = (rgb: Vec3): boolean => rgb.every((v) => v >= -0.0005 && v <= 1.0005);

function oklchToLinear([L, C, H]: Oklch): Vec3 {
  const exact = oklabToLinearSrgb(lchToLab([L, C, H]));
  if (inGamut(exact)) return exact;
  let low = 0;
  let high = C;
  for (let i = 0; i < 30; i += 1) {
    const mid = (low + high) / 2;
    if (inGamut(oklabToLinearSrgb(lchToLab([L, mid, H])))) low = mid;
    else high = mid;
  }
  return oklabToLinearSrgb(lchToLab([L, low, H]));
}

const linearToHex = (rgb: Vec3): string =>
  '#' +
  rgb
    .map((v) =>
      Math.round(clamp01(toGamma(clamp01(v))) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

const hexToLinear = (hex: string): Vec3 => {
  const channel = (start: number): number =>
    toLinear(parseInt(hex.slice(start, start + 2), 16) / 255);
  return [channel(1), channel(3), channel(5)];
};

export const oklchToHex = (value: Oklch): string => linearToHex(oklchToLinear(value));

function mixOklab(fgHex: string, bgHex: string, fraction: number): string {
  const fg = linearSrgbToOklab(hexToLinear(fgHex));
  const bg = linearSrgbToOklab(hexToLinear(bgHex));
  const mixed = fg.map((v, i) => v * fraction + (bg[i] ?? 0) * (1 - fraction)) as Vec3;
  return linearToHex(oklabToLinearSrgb(mixed));
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isOklch = (value: unknown): value is Oklch =>
  Array.isArray(value) && value.length === 3 && value.every(isNumber);

function expectRecord(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`token ${path}: expected an object`);
  return value;
}

function expectNumber(value: unknown, path: string): number {
  if (!isNumber(value)) throw new Error(`token ${path}: expected a number`);
  return value;
}

function expectString(value: unknown, path: string): string {
  if (typeof value !== 'string') throw new Error(`token ${path}: expected a string`);
  return value;
}

function numberGroup(value: unknown, path: string): Record<string, number> {
  return Object.fromEntries(
    Object.entries(expectRecord(value, path)).map(([name, entry]) => [
      name,
      expectNumber(entry, `${path}.${name}`),
    ]),
  );
}

function opacityGroup(value: unknown, path: string): Record<string, number> {
  const group = numberGroup(value, path);
  for (const [name, opacity] of Object.entries(group)) {
    if (opacity <= 0 || opacity > 1) {
      throw new Error(`token ${path}.${name}: opacity must lie in (0, 1]`);
    }
  }
  return group;
}

function stringGroup(value: unknown, path: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(expectRecord(value, path)).map(([name, entry]) => [
      name,
      expectString(entry, `${path}.${name}`),
    ]),
  );
}

function perPlatform<T>(
  value: unknown,
  path: string,
  read: (entry: unknown, entryPath: string) => T,
): Record<Platform, T> {
  const record = expectRecord(value, path);
  const platform = (name: Platform): T => {
    if (!Object.hasOwn(record, name)) throw new Error(`token ${path}.${name}: missing platform`);
    return read(record[name], `${path}.${name}`);
  };
  return { web: platform('web'), native: platform('native') };
}

function colourResolver(theme: Record<string, unknown>): {
  hexOf: (name: string) => string;
  oklchOf: (name: string) => Oklch;
} {
  const hexes = new Map<string, string>();
  const stack: string[] = [];

  const lookup = (name: string, referrer: string | undefined): unknown => {
    if (!Object.hasOwn(theme, name)) {
      throw new Error(`token "${referrer ?? name}": alias to unknown token "${name}"`);
    }
    if (stack.includes(name)) {
      const loop = [...stack.slice(stack.indexOf(name)), name].join(' -> ');
      throw new Error(`token "${name}": cycle ${loop}`);
    }
    return theme[name];
  };

  const oklchOf = (name: string, referrer?: string): Oklch => {
    const value = lookup(name, referrer);
    stack.push(name);
    try {
      if (isOklch(value)) return value;
      if (typeof value === 'string') return oklchOf(value, name);
      if (isRecord(value) && Array.isArray(value['shift']) && value['shift'].length === 2) {
        const [base, delta] = value['shift'] as unknown[];
        const [L, C, H] = oklchOf(expectString(base, `${name}.shift`), name);
        return [L + expectNumber(delta, `${name}.shift`), C, H];
      }
      throw new Error(`token "${name}": a lightness shift needs an OKLCH colour as its base`);
    } finally {
      stack.pop();
    }
  };

  const hexOf = (name: string, referrer?: string): string => {
    const cached = hexes.get(name);
    if (cached !== undefined) return cached;
    const value = lookup(name, referrer);
    stack.push(name);
    try {
      let hex: string;
      if (isOklch(value)) {
        hex = oklchToHex(value);
      } else if (typeof value === 'string') {
        hex = hexOf(value, name);
      } else if (isRecord(value) && Array.isArray(value['mix']) && value['mix'].length === 3) {
        const [fg, bg, fraction] = value['mix'] as unknown[];
        hex = mixOklab(
          hexOf(expectString(fg, `${name}.mix`), name),
          hexOf(expectString(bg, `${name}.mix`), name),
          expectNumber(fraction, `${name}.mix`),
        );
      } else if (isRecord(value) && Array.isArray(value['shift']) && value['shift'].length === 2) {
        const [base, delta] = value['shift'] as unknown[];
        const [L, C, H] = oklchOf(expectString(base, `${name}.shift`), name);
        hex = oklchToHex([L + expectNumber(delta, `${name}.shift`), C, H]);
      } else {
        throw new Error(`token "${name}": value of unknown shape`);
      }
      hexes.set(name, hex);
      return hex;
    } finally {
      stack.pop();
    }
  };

  return { hexOf: (name) => hexOf(name), oklchOf: (name) => oklchOf(name) };
}

export function resolveColourTheme(theme: Record<string, unknown>): Record<string, string> {
  const { hexOf } = colourResolver(theme);
  return Object.fromEntries(Object.keys(theme).map((name) => [name, hexOf(name)]));
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const triple = (l: number, c: number, h: number): Oklch => [round3(l), round3(c), Math.round(h)];

const ACCENT_PROFILE = [0.1, 0.25, 0.5, 0.7, 0.88, 0.95, 1, 0.94, 0.82, 0.7];
const ACCENT_ANCHOR: Record<Scheme, number> = { light: 6, dark: 5 };

function accentRamp([L, C, H]: Oklch, anchor: number): Oklch[] {
  const anchorProfile = ACCENT_PROFILE[anchor]!;
  return ACCENT_PROFILE.map((profile, index) => {
    if (index === anchor) return triple(L, C, H);
    const lightness =
      index < anchor
        ? lerp(0.97, L, index / anchor)
        : lerp(L, 0.24, (index - anchor) / (ACCENT_PROFILE.length - 1 - anchor));
    return triple(lightness, (C * profile) / anchorProfile, H);
  });
}

function between(a: Oklch, b: Oklch, share: number, lightness: number): Oklch {
  return triple(lightness, lerp(a[1], b[1], share), lerp(a[2], b[2], share));
}

function grayRamp(role: (name: string) => Oklch): Oklch[] {
  const subtle = role('border-subtle');
  const strong = role('border-strong');
  const muted = role('text-muted');
  const text = role('text');
  return [
    role('surface-page'),
    role('surface-sunken'),
    subtle,
    between(subtle, strong, 0.4, 0.8),
    between(subtle, strong, 0.7, 0.7),
    strong,
    muted,
    between(muted, text, 0.5, 0.38),
    text,
    role('text-strong'),
  ].map(([l, c, h]) => triple(l, c, h));
}

function darkRamp(role: (name: string) => Oklch): Oklch[] {
  const text = role('text');
  const muted = role('text-muted');
  const strong = role('border-strong');
  const subtle = role('border-subtle');
  const raised = role('surface-raised');
  const sunken = role('surface-sunken');
  return [
    text,
    muted,
    between(muted, strong, 0.5, (muted[0] + strong[0]) / 2),
    strong,
    subtle,
    between(subtle, raised, 0.5, (subtle[0] + raised[0]) / 2),
    raised,
    role('surface-page'),
    sunken,
    [Math.max(0.1, sunken[0] - 0.03), sunken[1], sunken[2]],
  ].map(([l, c, h]) => triple(l, c, h));
}

const hexes = (steps: Oklch[]): string[] => steps.map(oklchToHex);

function resolveRamps(raw: Record<Scheme, Record<string, unknown>>): ResolvedTheme['mantine'] {
  const light = colourResolver(raw.light);
  const dark = colourResolver(raw.dark);
  return {
    rumo: {
      light: hexes(accentRamp(light.oklchOf('accent'), ACCENT_ANCHOR.light)),
      dark: hexes(accentRamp(dark.oklchOf('accent'), ACCENT_ANCHOR.dark)),
    },
    gray: hexes(grayRamp(light.oklchOf)),
    dark: hexes(darkRamp(dark.oklchOf)),
  };
}

function assertSameRoles(
  raw: { id: string; schemes: Record<Scheme, Record<string, unknown>> }[],
): void {
  const owner = new Map<string, string>();
  for (const { id, schemes } of raw) {
    for (const scheme of SCHEMES) {
      for (const name of Object.keys(schemes[scheme])) {
        if (!owner.has(name)) owner.set(name, `${id} ${scheme}`);
      }
    }
  }
  for (const { id, schemes } of raw) {
    for (const scheme of SCHEMES) {
      for (const [name, where] of owner) {
        if (!Object.hasOwn(schemes[scheme], name)) {
          throw new Error(`token "${name}": present in ${where}, missing in ${id} ${scheme}`);
        }
      }
    }
  }
}

function resolveThemes(value: unknown, defaultTheme: string): ResolvedTheme[] {
  const entries = Object.entries(expectRecord(value, 'themes')).map(([id, entry]) => {
    const record = expectRecord(entry, `themes.${id}`);
    return {
      id,
      name: expectString(record['name'], `themes.${id}.name`),
      schemes: {
        light: expectRecord(record['light'], `themes.${id}.light`),
        dark: expectRecord(record['dark'], `themes.${id}.dark`),
      },
    };
  });
  if (!entries.some(({ id }) => id === defaultTheme)) {
    throw new Error(`token defaultTheme: "${defaultTheme}" names no theme`);
  }
  assertSameRoles(entries);
  return entries.map(({ id, name, schemes }) => ({
    id,
    name,
    colour: { light: resolveColourTheme(schemes.light), dark: resolveColourTheme(schemes.dark) },
    mantine: resolveRamps(schemes),
  }));
}

function resolveShadows(value: unknown): Record<Scheme, Record<string, string>> {
  const shadow: Record<Scheme, Record<string, string>> = { light: {}, dark: {} };
  for (const [name, entry] of Object.entries(expectRecord(value, 'shadow'))) {
    const record = expectRecord(entry, `shadow.${name}`);
    for (const scheme of SCHEMES) {
      if (!Object.hasOwn(record, scheme)) {
        throw new Error(`token "shadow.${name}": missing in ${scheme}`);
      }
      shadow[scheme][name] = expectString(record[scheme], `shadow.${name}.${scheme}`);
    }
  }
  return shadow;
}

function readTextStep(entry: unknown, path: string): Record<string, TextStep> {
  return Object.fromEntries(
    Object.entries(expectRecord(entry, path)).map(([name, step]) => {
      const record = expectRecord(step, `${path}.${name}`);
      return [
        name,
        {
          size: expectNumber(record['size'], `${path}.${name}.size`),
          line: expectNumber(record['line'], `${path}.${name}.line`),
        },
      ];
    }),
  );
}

export function resolveTokens(source: unknown): ResolvedTokens {
  const root = expectRecord(source, 'source');
  for (const group of Object.keys(root)) {
    if (!GROUPS.includes(group)) throw new Error(`token group "${group}": unknown group`);
  }
  for (const group of GROUPS) {
    if (!Object.hasOwn(root, group)) throw new Error(`token group "${group}": missing`);
  }
  const motion = expectRecord(root['motion'], 'motion');
  const defaultTheme = expectString(root['defaultTheme'], 'defaultTheme');

  return {
    defaultTheme,
    themes: resolveThemes(root['themes'], defaultTheme),
    font: stringGroup(root['font'], 'font'),
    text: perPlatform(root['text'], 'text', readTextStep),
    space: numberGroup(root['space'], 'space'),
    radius: numberGroup(root['radius'], 'radius'),
    size: numberGroup(root['size'], 'size'),
    icon: perPlatform(root['icon'], 'icon', numberGroup),
    shadow: resolveShadows(root['shadow']),
    duration: numberGroup(motion['duration'], 'motion.duration'),
    ease: stringGroup(motion['ease'], 'motion.ease'),
    opacity: opacityGroup(motion['opacity'], 'motion.opacity'),
    breakpoint: numberGroup(root['breakpoint'], 'breakpoint'),
  };
}

type Declaration = readonly [name: string, value: string];

function sharedDeclarations(tokens: ResolvedTokens, platform: Platform): Declaration[] {
  const declarations: Declaration[] = [];
  const add = (name: string, value: string): void => {
    declarations.push([name, value]);
  };
  for (const [name, value] of Object.entries(tokens.font)) add(`font-${name}`, value);
  for (const [name, step] of Object.entries(tokens.text[platform])) {
    add(`text-${name}`, `${step.size}px`);
    add(`text-${name}-line`, String(step.line));
  }
  for (const [name, value] of Object.entries(tokens.space)) add(`space-${name}`, `${value}px`);
  for (const [name, value] of Object.entries(tokens.radius)) add(`radius-${name}`, `${value}px`);
  for (const [name, value] of Object.entries(tokens.size)) add(name, `${value}px`);
  for (const [name, value] of Object.entries(tokens.icon[platform])) {
    add(`icon-${name}`, `${value}px`);
  }
  for (const [name, value] of Object.entries(tokens.duration))
    add(`duration-${name}`, `${value}ms`);
  for (const [name, value] of Object.entries(tokens.ease)) add(`ease-${name}`, value);
  for (const [name, value] of Object.entries(tokens.opacity)) add(`opacity-${name}`, String(value));
  for (const [name, value] of Object.entries(tokens.breakpoint)) add(`bp-${name}`, `${value}em`);
  return declarations;
}

function themeDeclarations(
  tokens: ResolvedTokens,
  theme: ResolvedTheme,
  scheme: Scheme,
): Declaration[] {
  return [
    ...Object.entries(theme.colour[scheme]),
    ...Object.entries(tokens.shadow[scheme]).map(([name, value]): Declaration => [
      `shadow-${name}`,
      value,
    ]),
  ];
}

function rampDeclarations(theme: ResolvedTheme, scheme: Scheme): Declaration[] {
  const ramps: [string, string[]][] = [
    ['rumo', theme.mantine.rumo[scheme]],
    ['gray', theme.mantine.gray],
    ['dark', theme.mantine.dark],
  ];
  return ramps.flatMap(([name, steps]) =>
    steps.map((hex, index): Declaration => [`--mantine-color-${name}-${index}`, hex]),
  );
}

function assertUnique(declarations: Declaration[]): void {
  const seen = new Set<string>();
  for (const [name] of declarations) {
    if (seen.has(name)) throw new Error(`token "${name}": defined by two groups`);
    seen.add(name);
  }
}

const cssName = (name: string): string => (name.startsWith('--') ? name : `--rumo-${name}`);

const block = (selector: string, declarations: Declaration[]): string =>
  `${selector} {\n${declarations.map(([name, value]) => `${cssName(name)}: ${value};`).join('\n')}\n}\n`;

function defaultTheme(tokens: ResolvedTokens): ResolvedTheme {
  const found = tokens.themes.find(({ id }) => id === tokens.defaultTheme);
  if (found === undefined)
    throw new Error(`token defaultTheme: "${tokens.defaultTheme}" names no theme`);
  return found;
}

function webCss(tokens: ResolvedTokens): string {
  const shared = sharedDeclarations(tokens, 'web');
  const blocks = tokens.themes.flatMap((theme) =>
    SCHEMES.map((scheme) => {
      const declarations = [
        ...themeDeclarations(tokens, theme, scheme),
        ...rampDeclarations(theme, scheme),
      ];
      assertUnique([...shared, ...declarations]);
      const themeSelector =
        theme.id === tokens.defaultTheme ? '' : `[data-rumo-theme='${theme.id}']`;
      return block(`:root${themeSelector}[data-mantine-color-scheme='${scheme}']`, declarations);
    }),
  );
  return [`/* ${GENERATED_NOTE} */\n`, block(':root', shared), ...blocks].join('\n');
}

function nativeCss(tokens: ResolvedTokens): string {
  const shared = sharedDeclarations(tokens, 'native');
  const theme = defaultTheme(tokens);
  for (const scheme of SCHEMES)
    assertUnique([...shared, ...themeDeclarations(tokens, theme, scheme)]);
  return [
    `/* ${GENERATED_NOTE} */\n`,
    block(':root', [...shared, ...themeDeclarations(tokens, theme, 'light')]),
    `@media (prefers-color-scheme: dark) {\n${block(':root', themeDeclarations(tokens, theme, 'dark'))}}\n`,
  ].join('\n');
}

const DOT_ROLES = [
  'surface-page',
  'text-strong',
  'accent',
  'status-needs-me',
  'status-done',
] as const;

export interface ThemeChoice {
  id: string;
  name: string;
  dots: Record<Scheme, string[]>;
  paint: Record<Scheme, { page: string; border: string; ink: string }>;
}

export function themeChoices(tokens: ResolvedTokens): ThemeChoice[] {
  const paint = (theme: ResolvedTheme, scheme: Scheme): ThemeChoice['paint'][Scheme] => ({
    page: theme.colour[scheme]['surface-page']!,
    border: theme.colour[scheme]['border-subtle']!,
    ink: theme.colour[scheme]['text-strong']!,
  });
  const dots = (theme: ResolvedTheme, scheme: Scheme): string[] =>
    DOT_ROLES.map((role) => theme.colour[scheme][role]!);
  return tokens.themes.map((theme) => ({
    id: theme.id,
    name: theme.name,
    dots: { light: dots(theme, 'light'), dark: dots(theme, 'dark') },
    paint: { light: paint(theme, 'light'), dark: paint(theme, 'dark') },
  }));
}

function webTs(tokens: ResolvedTokens): string {
  const theme = defaultTheme(tokens);
  const values = {
    light: theme.colour.light,
    dark: theme.colour.dark,
    font: tokens.font,
    text: tokens.text.web,
    space: tokens.space,
    radius: tokens.radius,
    size: tokens.size,
    icon: tokens.icon.web,
    shadow: tokens.shadow,
    duration: tokens.duration,
    ease: tokens.ease,
    opacity: tokens.opacity,
    breakpoint: tokens.breakpoint,
  };
  const mantineColors = {
    rumo: theme.mantine.rumo.light,
    gray: theme.mantine.gray,
    dark: theme.mantine.dark,
  };
  return [
    `// ${GENERATED_NOTE}`,
    `export const tokens = ${JSON.stringify(values)} as const;`,
    `export const mantineColors = ${JSON.stringify(mantineColors)} as const;`,
    `export const DEFAULT_THEME = ${JSON.stringify(tokens.defaultTheme)};`,
    `export const THEMES = ${JSON.stringify(themeChoices(tokens))} as const;`,
  ].join('\n');
}

export async function renderOutputs(
  tokens: ResolvedTokens,
  root: string,
): Promise<Map<string, string>> {
  const native = nativeCss(tokens);
  const raw: [string, string, 'css' | 'typescript'][] = [
    [WEB_TOKENS_CSS, webCss(tokens), 'css'],
    [WEB_TOKENS_TS, webTs(tokens), 'typescript'],
    [SERVER_APP_TOKENS_CSS, native, 'css'],
    [CLIENT_APP_TOKENS_CSS, native, 'css'],
  ];
  const outputs = new Map<string, string>();
  for (const [path, text, parser] of raw) {
    const config = (await resolveConfig(join(root, path))) ?? {};
    outputs.set(path, await format(text, { ...config, parser }));
  }
  return outputs;
}

const PHOSPHOR_WEIGHTS = [
  { weight: 'regular', font: 'Phosphor.woff2' },
  { weight: 'bold', font: 'Phosphor-Bold.woff2' },
  { weight: 'fill', font: 'Phosphor-Fill.woff2' },
] as const;

const FONT_FACE_SRC = /src:\s*url\("(\.\/[^"]+\.woff2)"\)\s*format\("woff2"\)[^;]*;/;

export function cutFontSources(css: string): string {
  if (!FONT_FACE_SRC.test(css)) {
    throw new Error('phosphor stylesheet: no woff2 source in @font-face');
  }
  return css.replace(FONT_FACE_SRC, 'src: url("$1") format("woff2");');
}

export function vendorPhosphor(): Map<string, OutputFile> {
  const require = createRequire(import.meta.url);
  const files = new Map<string, OutputFile>();
  for (const { weight, font } of PHOSPHOR_WEIGHTS) {
    const stylesheet = require.resolve(`@phosphor-icons/web/${weight}`);
    files.set(
      `${PHOSPHOR_DIR}/${weight}/style.css`,
      cutFontSources(readFileSync(stylesheet, 'utf8')),
    );
    files.set(`${PHOSPHOR_DIR}/${weight}/${font}`, readFileSync(join(dirname(stylesheet), font)));
  }
  return files;
}

export function loadSource(root: string): unknown {
  return JSON.parse(readFileSync(join(root, TOKENS_SOURCE), 'utf8'));
}

export async function collectOutputs(root: string): Promise<Map<string, OutputFile>> {
  const outputs = await renderOutputs(resolveTokens(loadSource(root)), root);
  return new Map<string, OutputFile>([...outputs, ...vendorPhosphor()]);
}

export function staleFiles(
  expected: Map<string, OutputFile>,
  read: (path: string) => OutputFile | undefined,
): string[] {
  return [...expected]
    .filter(([path, content]) => {
      const committed = read(path);
      return committed === undefined || !Buffer.from(committed).equals(Buffer.from(content));
    })
    .map(([path]) => path);
}

async function main(): Promise<void> {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  for (const [path, content] of await collectOutputs(root)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

if (import.meta.main) await main();

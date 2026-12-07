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

export const THEMES = ['light', 'dark'] as const;
export const PLATFORMS = ['web', 'native'] as const;
export const MANTINE_TUPLES = ['rumo', 'gray', 'dark'] as const;

export type Theme = (typeof THEMES)[number];
export type Platform = (typeof PLATFORMS)[number];
export type MantineTuple = (typeof MANTINE_TUPLES)[number];
export type Oklch = readonly [number, number, number];
export type OutputFile = string | Buffer;

export interface TextStep {
  size: number;
  line: number;
}

export interface ResolvedTokens {
  colour: Record<Theme, Record<string, string>>;
  font: Record<string, string>;
  text: Record<Platform, Record<string, TextStep>>;
  space: Record<string, number>;
  radius: Record<string, number>;
  size: Record<string, number>;
  icon: Record<Platform, Record<string, number>>;
  shadow: Record<Theme, Record<string, string>>;
  duration: Record<string, number>;
  ease: Record<string, string>;
  opacity: Record<string, number>;
  breakpoint: Record<string, number>;
  mantine: Record<MantineTuple, string[]>;
}

const GROUPS = [
  'colour',
  'font',
  'text',
  'space',
  'radius',
  'size',
  'icon',
  'shadow',
  'motion',
  'breakpoint',
  'mantine',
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

export function resolveColourTheme(theme: Record<string, unknown>): Record<string, string> {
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

  return Object.fromEntries(Object.keys(theme).map((name) => [name, hexOf(name)]));
}

function resolveColours(value: unknown): Record<Theme, Record<string, string>> {
  const colour = expectRecord(value, 'colour');
  const raw = {
    light: expectRecord(colour['light'], 'colour.light'),
    dark: expectRecord(colour['dark'], 'colour.dark'),
  };
  for (const theme of THEMES) {
    const other = theme === 'light' ? 'dark' : 'light';
    for (const name of Object.keys(raw[theme])) {
      if (!Object.hasOwn(raw[other], name)) {
        throw new Error(`token "${name}": present in ${theme}, missing in ${other}`);
      }
    }
  }
  return { light: resolveColourTheme(raw.light), dark: resolveColourTheme(raw.dark) };
}

function resolveMantine(value: unknown): Record<MantineTuple, string[]> {
  const record = expectRecord(value, 'mantine');
  const tuple = (name: MantineTuple): string[] => {
    const steps = record[name];
    if (!Array.isArray(steps) || steps.length !== 10) {
      throw new Error(`token mantine.${name}: expected ten OKLCH steps`);
    }
    let previous = Infinity;
    return steps.map((step: unknown, index) => {
      if (!isOklch(step)) {
        throw new Error(`token mantine.${name}[${index}]: value of unknown shape`);
      }
      if (step[0] >= previous) {
        throw new Error(`token mantine.${name}[${index}]: lightness must decrease along the tuple`);
      }
      previous = step[0];
      return oklchToHex(step);
    });
  };
  return { rumo: tuple('rumo'), gray: tuple('gray'), dark: tuple('dark') };
}

function resolveShadows(value: unknown): Record<Theme, Record<string, string>> {
  const shadow: Record<Theme, Record<string, string>> = { light: {}, dark: {} };
  for (const [name, entry] of Object.entries(expectRecord(value, 'shadow'))) {
    const record = expectRecord(entry, `shadow.${name}`);
    for (const theme of THEMES) {
      if (!Object.hasOwn(record, theme)) {
        throw new Error(`token "shadow.${name}": missing in ${theme}`);
      }
      shadow[theme][name] = expectString(record[theme], `shadow.${name}.${theme}`);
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

  return {
    colour: resolveColours(root['colour']),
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
    mantine: resolveMantine(root['mantine']),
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

function themeDeclarations(tokens: ResolvedTokens, theme: Theme): Declaration[] {
  return [
    ...Object.entries(tokens.colour[theme]),
    ...Object.entries(tokens.shadow[theme]).map(([name, value]): Declaration => [
      `shadow-${name}`,
      value,
    ]),
  ];
}

function assertUnique(declarations: Declaration[]): void {
  const seen = new Set<string>();
  for (const [name] of declarations) {
    if (seen.has(name)) throw new Error(`token "${name}": defined by two groups`);
    seen.add(name);
  }
}

const block = (selector: string, declarations: Declaration[]): string =>
  `${selector} {\n${declarations.map(([name, value]) => `--rumo-${name}: ${value};`).join('\n')}\n}\n`;

function webCss(tokens: ResolvedTokens): string {
  const shared = sharedDeclarations(tokens, 'web');
  for (const theme of THEMES) assertUnique([...shared, ...themeDeclarations(tokens, theme)]);
  return [
    `/* ${GENERATED_NOTE} */\n`,
    block(':root', shared),
    ...THEMES.map((theme) =>
      block(`:root[data-mantine-color-scheme='${theme}']`, themeDeclarations(tokens, theme)),
    ),
  ].join('\n');
}

function nativeCss(tokens: ResolvedTokens): string {
  const shared = sharedDeclarations(tokens, 'native');
  for (const theme of THEMES) assertUnique([...shared, ...themeDeclarations(tokens, theme)]);
  return [
    `/* ${GENERATED_NOTE} */\n`,
    block(':root', [...shared, ...themeDeclarations(tokens, 'light')]),
    `@media (prefers-color-scheme: dark) {\n${block(':root', themeDeclarations(tokens, 'dark'))}}\n`,
  ].join('\n');
}

function webTs(tokens: ResolvedTokens): string {
  const values = {
    light: tokens.colour.light,
    dark: tokens.colour.dark,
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
  return [
    `// ${GENERATED_NOTE}`,
    `export const tokens = ${JSON.stringify(values)} as const;`,
    `export const mantineColors = ${JSON.stringify(tokens.mantine)} as const;`,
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

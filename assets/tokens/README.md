# Design tokens

`tokens.json` is the one source of every colour, size, radius, shadow, duration and breakpoint the Rumo interface
uses. Change a value here, never in an output and never in a component. Run `pnpm tokens` to regenerate the outputs;
a test fails when an output is stale, hand-edited, or when a colour pair drops below its contrast floor.

## Value grammar

| Group        | Shape                                                                                        |
| ------------ | -------------------------------------------------------------------------------------------- |
| `themes`     | Ordered map from theme id to `name`, `light` and `dark`; the last two map each role name to a colour value. Every theme holds every role in both schemes |
| `defaultTheme` | The id of the theme the web renders when none is chosen, and the only theme the native windows carry |
| `font`       | Family stacks by name (`sans`, `mono`)                                                       |
| `text`       | `web` and `native`, each a map from role to `{ "size": px, "line": unitless ratio }`         |
| `space`      | Pixels, by step                                                                              |
| `radius`     | Pixels, by role                                                                              |
| `size`       | Pixels, by name (pill heights, board rail, focus ring)                                       |
| `icon`       | `web` and `native`, each a map from step to pixels                                           |
| `shadow`     | Name, then `light` and `dark` CSS shadow strings                                             |
| `motion`     | `duration` in milliseconds, `ease` as CSS timing functions, `opacity` as unitless values in (0, 1] |
| `breakpoint` | `em` values                                                                                  |

A colour value is one of:

- `[L, C, H]`: an OKLCH triple. Out-of-gamut colours are mapped into sRGB by lowering chroma at fixed lightness and
  hue.
- `"other-token"`: an alias to another colour token of the same theme.
- `{ "mix": [foreground, background, fraction] }`: the two tokens mixed in OKLab.
- `{ "shift": [token, deltaL] }`: the base colour with its lightness moved by `deltaL`.

Aliases, mixes and shifts resolve inside one theme and one scheme.

## Derived Mantine ramps

Nobody writes the Mantine ramps. The generator derives three ten-step ramps for every theme from its roles, and each
is emitted as `--mantine-color-{rumo,gray,dark}-{0..9}` inside the theme's block:

| Ramp   | Rule                                                                                                                       |
| ------ | -------------------------------------------------------------------------------------------------------------------------- |
| `rumo` | The accent's hue and chroma at ten fixed lightness steps. Step 6 is the light accent, step 5 the dark accent; each scheme has its own ramp |
| `gray` | The light neutrals placed on the ten steps: page, sunken, subtle border, two blends, strong border, muted text, a blend, text, strong text |
| `dark` | The dark neutrals placed on the ten steps, from text down to a step below the sunken surface                               |

Ramps follow their theme's roles, so they need not decrease in lightness: a theme with inked borders places a dark
border on a light step.

Every output is written as lowercase `#rrggbb` and every CSS name is prefixed `--rumo-`.

## Outputs

| Output                                         | Read by                                                           |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| `apps/web/src/theme/tokens.css` and `tokens.ts` | The web, through the Mantine theme. The default theme sits under the bare scheme selectors; every other theme under `:root[data-rumo-theme='<id>'][data-mantine-color-scheme='<scheme>']`. `tokens.ts` holds the default theme's `tokens` and `mantineColors`, `DEFAULT_THEME`, and `THEMES` (id, name, five dots and the page, border and ink colours of each scheme) |
| `apps/server-app/frontend/tokens.css`          | The server app's windows                                          |
| `apps/client-app/src/native/shared/tokens.css` | The client app's native pages                                     |
| `apps/server-app/frontend/vendor/phosphor/`    | The server app's windows: the regular and fill icon font, woff2 only |

The native outputs carry the native type and icon scales under the same names as the web's, hold the default theme
only, and switch scheme with `prefers-color-scheme` instead of `light-dark()`.

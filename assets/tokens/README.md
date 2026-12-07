# Design tokens

`tokens.json` is the one source of every colour, size, radius, shadow, duration and breakpoint the Rumo interface
uses. Change a value here, never in an output and never in a component. Run `pnpm tokens` to regenerate the outputs;
a test fails when an output is stale, hand-edited, or when a colour pair drops below its contrast floor.

## Value grammar

| Group        | Shape                                                                                        |
| ------------ | -------------------------------------------------------------------------------------------- |
| `colour`     | `light` and `dark`, each a map from role name to a colour value. Both themes hold every name |
| `font`       | Family stacks by name (`sans`, `mono`)                                                       |
| `text`       | `web` and `native`, each a map from role to `{ "size": px, "line": unitless ratio }`         |
| `space`      | Pixels, by step                                                                              |
| `radius`     | Pixels, by role                                                                              |
| `size`       | Pixels, by name (pill heights, board rail, focus ring)                                       |
| `icon`       | `web` and `native`, each a map from step to pixels                                           |
| `shadow`     | Name, then `light` and `dark` CSS shadow strings                                             |
| `motion`     | `duration` in milliseconds, `ease` as CSS timing functions, `opacity` as unitless values in (0, 1] |
| `breakpoint` | `em` values                                                                                  |
| `mantine`    | `rumo`, `gray`, `dark`: ten OKLCH steps each, lightness strictly decreasing                  |

A colour value is one of:

- `[L, C, H]`: an OKLCH triple. Out-of-gamut colours are mapped into sRGB by lowering chroma at fixed lightness and
  hue.
- `"other-token"`: an alias to another colour token of the same theme.
- `{ "mix": [foreground, background, fraction] }`: the two tokens mixed in OKLab.
- `{ "shift": [token, deltaL] }`: the base colour with its lightness moved by `deltaL`.

Every output is written as lowercase `#rrggbb` and every CSS name is prefixed `--rumo-`.

## Outputs

| Output                                         | Read by                                                           |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| `apps/web/src/theme/tokens.css` and `tokens.ts` | The web, through the Mantine theme                                |
| `apps/server-app/frontend/tokens.css`          | The server app's windows                                          |
| `apps/client-app/src/native/shared/tokens.css` | The client app's native pages                                     |
| `apps/server-app/frontend/vendor/phosphor/`    | The server app's windows: the regular and fill icon font, woff2 only |

The native outputs carry the native type and icon scales under the same names as the web's, and switch theme with
`prefers-color-scheme` instead of `light-dark()`.

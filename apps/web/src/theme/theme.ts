import {
  Button,
  Drawer,
  Menu,
  Modal,
  Paper,
  Select,
  TextInput,
  Textarea,
  Badge,
  createTheme,
  defaultVariantColorsResolver,
  rem,
  type VariantColorsResolver,
} from '@mantine/core';

import { mantineColors, tokens } from './tokens.js';

const CLOSE = { 'aria-label': 'Close dialog' };
const STILL = { transitionProps: { duration: 0 } };
const FLOAT_EDGE = 'var(--rumo-border-float)';
const FLOAT_SHADOW = 'var(--rumo-shadow-float)';

const variantColorResolver: VariantColorsResolver = (input) => {
  const colors = defaultVariantColorsResolver(input);
  if (input.variant === 'filled' && (input.color === undefined || input.color === 'rumo')) {
    return { ...colors, color: 'var(--rumo-text-on-accent)' };
  }
  return colors;
};

const { text, space, radius, breakpoint } = tokens;

export const theme = createTheme({
  colors: { rumo: mantineColors.rumo, gray: mantineColors.gray, dark: mantineColors.dark },
  primaryColor: 'rumo',
  primaryShade: { light: 6, dark: 5 },
  fontFamily: tokens.font.sans,
  fontFamilyMonospace: tokens.font.mono,
  headings: {
    fontFamily: tokens.font.sans,
    textWrap: 'balance',
    sizes: {
      h1: {
        fontSize: rem(text.title.size),
        lineHeight: String(text.title.line),
        fontWeight: '650',
      },
    },
  },
  fontSizes: {
    xs: rem(text.caption.size),
    sm: rem(text.body.size),
    md: rem(text.body.size),
    lg: rem(text.heading.size),
    xl: rem(text.title.size),
  },
  lineHeights: {
    xs: String(text.caption.line),
    sm: String(text.body.line),
    md: String(text.body.line),
    lg: String(text.heading.line),
    xl: String(text.title.line),
  },
  spacing: {
    xs: rem(space['2']),
    sm: rem(space['3']),
    md: rem(space['4']),
    lg: rem(space['6']),
    xl: rem(space['8']),
  },
  radius: {
    xs: rem(radius.sm),
    sm: rem(radius.control),
    md: rem(radius.md),
    lg: rem(radius.lg),
    xl: rem(radius.full),
  },
  breakpoints: {
    xs: '36em',
    sm: `${breakpoint.tablet}em`,
    md: '62em',
    lg: `${breakpoint.desktop}em`,
    xl: '88em',
  },
  defaultRadius: 'md',
  focusRing: 'auto',
  variantColorResolver,
  components: {
    Button: Button.extend({ defaultProps: { radius: 'sm' } }),
    TextInput: TextInput.extend({ defaultProps: { radius: 'sm' } }),
    Textarea: Textarea.extend({ defaultProps: { radius: 'sm' } }),
    Select: Select.extend({ defaultProps: { radius: 'sm' } }),
    Badge: Badge.extend({ defaultProps: { radius: 'xs' } }),
    Paper: Paper.extend({
      defaultProps: {
        radius: 'md',
        styles: { root: { '--paper-border-color': 'var(--rumo-border-subtle)' } },
      },
    }),
    Menu: Menu.extend({
      defaultProps: { radius: 'md' },
      styles: { dropdown: { borderColor: FLOAT_EDGE, boxShadow: FLOAT_SHADOW } },
    }),
    Modal: Modal.extend({
      defaultProps: { radius: rem(radius.float), closeButtonProps: CLOSE, ...STILL },
      styles: {
        title: { fontWeight: 600 },
        content: { boxShadow: `0 0 0 1px ${FLOAT_EDGE}, ${FLOAT_SHADOW}` },
      },
    }),
    Drawer: Drawer.extend({ defaultProps: { radius: 'lg', closeButtonProps: CLOSE, ...STILL } }),
  },
});

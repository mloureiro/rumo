import type { CSSVariablesResolver } from '@mantine/core';

const ROLES = {
  '--mantine-color-body': 'var(--rumo-surface-page)',
  '--mantine-color-text': 'var(--rumo-text-strong)',
  '--mantine-color-bright': 'var(--rumo-text-strong)',
  '--mantine-color-dimmed': 'var(--rumo-text-muted)',
  '--mantine-color-placeholder': 'var(--rumo-text-muted)',
  '--mantine-color-default': 'var(--rumo-surface-raised)',
  '--mantine-color-default-hover': 'var(--rumo-surface-sunken)',
  '--mantine-color-default-color': 'var(--rumo-text-strong)',
  '--mantine-color-default-border': 'var(--rumo-border-subtle)',
  '--mantine-color-anchor': 'var(--rumo-accent-text)',
  '--mantine-color-disabled-color': 'var(--rumo-text-disabled)',
  '--mantine-color-error': 'var(--rumo-danger)',
  '--mantine-primary-color-filled': 'var(--rumo-accent)',
  '--mantine-primary-color-filled-hover': 'var(--rumo-accent-hover)',
  '--mantine-primary-color-light': 'var(--rumo-accent-subtle)',
  '--mantine-primary-color-light-color': 'var(--rumo-accent-text)',
  '--mantine-color-rumo-filled': 'var(--rumo-accent)',
  '--mantine-color-rumo-filled-hover': 'var(--rumo-accent-hover)',
  '--mantine-color-rumo-light': 'var(--rumo-accent-subtle)',
  '--mantine-color-rumo-light-color': 'var(--rumo-accent-text)',
  '--mantine-color-rumo-light-hover': 'var(--rumo-accent-subtle-raised)',
  '--mantine-primary-color-contrast': 'var(--rumo-text-on-accent)',
} as const;

export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: { ...ROLES, '--mantine-color-black': 'var(--rumo-text-strong)' },
  dark: { ...ROLES, '--mantine-color-white': 'var(--rumo-text-strong)' },
});

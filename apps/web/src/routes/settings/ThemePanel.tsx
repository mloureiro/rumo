import { useComputedColorScheme } from '@mantine/core';
import { FEATURE_LABELS } from '@rumo/contract';
import { useId, type CSSProperties, type ReactNode } from 'react';

import {
  useColourSchemeChoice,
  COLOUR_SCHEME_CHOICES,
} from '../../components/colour-scheme-choice.js';
import { INLINE_ERROR } from '../../app/query-client.js';
import { Check, CircleNotch, Palette, Swatches } from '../../components/icons.js';
import { SaveMark } from '../../components/index.js';
import { Segments } from '../../new-task/index.js';
import { useSettings } from '../../pages/index.js';
import { DEFAULT_THEME, THEMES } from '../../theme/tokens.js';
import type { ThemeId } from '../../theme/index.js';
import { Unavailable, SettingsSection } from './settings-parts.js';
import { THEME_MARK, useThemePick } from './theme-pick.js';
import './theme-panel.css';

export const THEME_NOT_SAVED = 'Not saved. Your saved theme is back.';
export const THEME_NOT_OFFERED = `This server does not offer ${FEATURE_LABELS['settings-document']}, so Rumo shows its default theme, Aubergine.`;

type Scheme = 'light' | 'dark';
type Theme = (typeof THEMES)[number];

const ORDERED: readonly Theme[] = [
  ...THEMES.filter((theme) => theme.id === DEFAULT_THEME),
  ...THEMES.filter((theme) => theme.id !== DEFAULT_THEME).sort((a, b) =>
    a.name.localeCompare(b.name),
  ),
];

const paintOf = (theme: Theme, scheme: Scheme): CSSProperties =>
  ({
    '--theme-page': theme.paint[scheme].page,
    '--theme-border': theme.paint[scheme].border,
    '--theme-ink': theme.paint[scheme].ink,
  }) as CSSProperties;

function ThemeDots(props: { readonly colours: readonly string[] }): ReactNode {
  return (
    <span className="rumo-theme-dots" aria-hidden="true">
      {props.colours.map((colour, index) => (
        <span key={index} className="rumo-theme-dot" style={{ background: colour }} />
      ))}
    </span>
  );
}

function ThemeOption(props: {
  readonly theme: Theme;
  readonly scheme: Scheme;
  readonly name: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onPick: (id: ThemeId) => void;
}): ReactNode {
  const { theme, scheme, checked } = props;
  return (
    <label
      className="rumo-theme-block"
      data-checked={checked ? '' : undefined}
      data-disabled={props.disabled ? '' : undefined}
      style={paintOf(theme, scheme)}
    >
      <input
        type="radio"
        className="rumo-theme-input"
        name={props.name}
        value={theme.id}
        checked={checked}
        disabled={props.disabled}
        onChange={() => props.onPick(theme.id)}
      />
      <span className="rumo-theme-paint">
        <span className="rumo-theme-name">
          {theme.name}
          {theme.id === DEFAULT_THEME ? <span className="rumo-theme-default">Default</span> : null}
        </span>
        <ThemeDots colours={theme.dots[scheme]} />
        <span className="rumo-theme-slot">
          {checked ? (
            <span className="rumo-theme-current" aria-hidden="true">
              <Check size="var(--rumo-icon-sm)" weight="bold" />
            </span>
          ) : null}
        </span>
      </span>
    </label>
  );
}

function ThemeSection(): ReactNode {
  const data = useSettings({ errorShown: INLINE_ERROR });
  const { marks, shown, ready, slow, pick } = useThemePick(data);
  const scheme: Scheme = useComputedColorScheme('light');
  const group = useId();
  const heading = `${group}-theme`;
  const offered = data?.offered === true;

  const status =
    marks.mark?.key === THEME_MARK ? (
      <SaveMark marks={marks} name={THEME_MARK} failed={THEME_NOT_SAVED} />
    ) : null;
  const saving = slow ? (
    <span className="rumo-save-mark" data-state="saving" aria-live="polite">
      <CircleNotch size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      Saving…
    </span>
  ) : null;

  return (
    <SettingsSection id={heading} icon={Swatches} title="Theme" action={status ?? saving}>
      {data !== null && !offered ? (
        <Unavailable>{THEME_NOT_OFFERED}</Unavailable>
      ) : (
        <div className="rumo-theme-list" role="radiogroup" aria-labelledby={heading}>
          {ORDERED.map((theme) => (
            <ThemeOption
              key={theme.id}
              theme={theme}
              scheme={scheme}
              name={group}
              checked={theme.id === shown}
              disabled={!ready}
              onPick={pick}
            />
          ))}
        </div>
      )}
    </SettingsSection>
  );
}

export function ThemePanel(): ReactNode {
  const scheme = useColourSchemeChoice();
  const heading = useId();
  return (
    <>
      <ThemeSection />
      <SettingsSection id={heading} icon={Palette} title="Colour scheme">
        <Segments
          label="Colour scheme"
          value={scheme.value}
          options={COLOUR_SCHEME_CHOICES.map((choice) => ({
            value: choice.value,
            label: choice.label,
            icon: null,
          }))}
          onChange={scheme.set}
        />
        <p className="rumo-settings-note">
          This device only. The account menu has the same choice.
        </p>
      </SettingsSection>
    </>
  );
}

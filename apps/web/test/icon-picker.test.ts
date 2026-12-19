import { MantineProvider } from '@mantine/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { IconGlyph } from '../src/components/IconGlyph.js';
import { iconLabel } from '../src/components/icon-label.js';
import { IconPicker } from '../src/new-task/IconPicker.js';

const open = async (props: { value?: string; recent?: readonly string[] } = {}) => {
  const onChange = vi.fn();
  const user = userEvent.setup();
  render(
    createElement(
      MantineProvider,
      { env: 'test' },
      createElement(IconPicker, {
        value: props.value ?? '',
        onChange,
        ...(props.recent === undefined ? {} : { recent: props.recent }),
      }),
    ),
  );
  await user.click(screen.getByRole('button', { name: /icon/i }));
  return { user, onChange };
};

describe('IconPicker', () => {
  it('[web-267] opens on the Emoji tab for an emoji value and on Icons for a Phosphor value', async () => {
    const emoji = await open({ value: '🚀' });
    expect(screen.getByRole('radio', { name: 'Emoji' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Rocket 🚀' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Rocket launch' })).not.toBeInTheDocument();
    await emoji.user.keyboard('{Escape}');
  });

  it('[web-267] shows the Phosphor tiles on the Icons tab and chooses one by its stored name', async () => {
    const { user, onChange } = await open({ value: 'ph:bug' });
    expect(screen.getByRole('radio', { name: 'Icons' })).toBeChecked();
    expect(screen.getAllByRole('button', { name: iconLabel('ph:rocket-launch') })).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Rocket launch' }));
    expect(onChange).toHaveBeenCalledWith('ph:rocket-launch');
  });

  it('[web-267] searches the selected tab by words and counts hits on the tabs', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('radio', { name: 'Icons' }));
    await user.type(screen.getByRole('textbox', { name: 'Search icons' }), 'rocket');

    expect(screen.getByRole('radio', { name: 'Icons (1)' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Emoji (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rocket launch' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bug' })).not.toBeInTheDocument();

    await user.clear(screen.getByRole('textbox', { name: 'Search icons' }));
    await user.type(screen.getByRole('textbox', { name: 'Search icons' }), 'zzzz');
    expect(screen.getByRole('status')).toHaveTextContent('No icons match');
  });

  it('[web-267] takes one emoji in Other emoji and refuses anything else inline', async () => {
    const { user, onChange } = await open();
    const field = screen.getByRole('textbox', { name: 'Other emoji' });

    await user.type(field, 'ab{Enter}');
    expect(await screen.findByText('Type one emoji')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();

    await user.clear(field);
    await user.type(field, '🦓{Enter}');
    expect(onChange).toHaveBeenCalledWith('🦓');
  });

  it('[web-267] lists recent icons of both kinds and clears with No icon', async () => {
    const { user, onChange } = await open({ recent: ['ph:rocket-launch', '🔥'] });
    const recent = screen.getByRole('group', { name: 'Recent icons' });
    expect(
      within(recent)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Rocket launch', 'Fire 🔥']);

    await user.click(within(recent).getByRole('button', { name: 'Rocket launch' }));
    expect(onChange).toHaveBeenCalledWith('ph:rocket-launch');

    await user.click(screen.getByRole('button', { name: /icon/i }));
    await user.click(screen.getByRole('button', { name: 'No icon' }));
    expect(onChange).toHaveBeenLastCalledWith('');
  });
});

describe('IconGlyph', () => {
  const show = (value: string) =>
    render(
      createElement(
        'span',
        { 'data-testid': 'slot' },
        createElement(IconGlyph, { value, fallback: createElement('i', { 'data-fallback': '' }) }),
      ),
    );

  it('[web-268] draws an emoji as text and a legacy value as its text', () => {
    const emoji = show('🚀');
    expect(screen.getByTestId('slot')).toHaveTextContent('🚀');
    emoji.unmount();
    show('abc');
    expect(screen.getByTestId('slot')).toHaveTextContent('abc');
  });

  it('[web-268] draws a known Phosphor name as a bold svg and an unknown one as the slot fallback', () => {
    const known = show('ph:rocket-launch');
    expect(screen.getByTestId('slot').querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('slot').querySelector('[data-fallback]')).toBeNull();
    known.unmount();
    show('ph:no-such-glyph');
    expect(screen.getByTestId('slot').querySelector('svg')).toBeNull();
    expect(screen.getByTestId('slot').querySelector('[data-fallback]')).not.toBeNull();
  });
});

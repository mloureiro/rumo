import { MantineProvider } from '@mantine/core';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { agentOptions, laneOptions } from '../src/new-task/new-task-model.js';
import { AgentPicker, LanePicker } from '../src/new-task/pickers.js';
import { lanesOf, type Lane } from '../src/tasks/catalog-model.js';

const lanes = (...entries: [string, boolean][]): readonly Lane[] =>
  entries.map(([name, isDefault]) => ({ name, default: isDefault }));

const BY_MACHINE = new Map<string, readonly Lane[]>([
  ['laptop', lanes(['general', true], ['ui', false])],
  ['mini', lanes(['general', false], ['deploy', true])],
  ['old', []],
]);

describe('lanesOf', () => {
  it('[web-112] reads the published lanes with their default flag', () => {
    const source = JSON.stringify({ lanes: [{ name: 'general', default: true }, { name: 'ui' }] });

    expect(lanesOf(source)).toEqual([
      { name: 'general', default: true },
      { name: 'ui', default: false },
    ]);
  });

  it('[web-112] drops invalid and repeated entries and tolerates a missing key or bad JSON', () => {
    const source = JSON.stringify({
      lanes: [{ name: '' }, { name: 3 }, 'x', null, { name: 'ui' }, { name: 'ui', default: true }],
    });

    expect(lanesOf(source)).toEqual([{ name: 'ui', default: false }]);
    expect(lanesOf(JSON.stringify({ skills: [] }))).toEqual([]);
    expect(lanesOf('not json')).toEqual([]);
    expect(lanesOf(JSON.stringify({ lanes: 'general' }))).toEqual([]);
  });
});

describe('laneOptions', () => {
  it('[web-112] offers the union of every machine under Any machine, sorted, with a plain Default', () => {
    expect(laneOptions(BY_MACHINE, null, '')).toEqual([
      { value: '', label: 'Default' },
      { value: 'deploy', label: 'deploy' },
      { value: 'general', label: 'general' },
      { value: 'ui', label: 'ui' },
    ]);
  });

  it('[web-112] offers only the pinned machine lanes and names its default', () => {
    expect(laneOptions(BY_MACHINE, 'mini', '')).toEqual([
      { value: '', label: 'Default (deploy)' },
      { value: 'deploy', label: 'deploy' },
      { value: 'general', label: 'general' },
    ]);
  });

  it('[web-112] keeps a lane the scope does not report as an extra option', () => {
    expect(laneOptions(BY_MACHINE, 'mini', 'ui')?.at(-1)).toEqual({
      value: 'ui',
      label: 'ui (not reported)',
    });
  });

  it('[web-112] falls back to free text when no machine in scope reports lanes', () => {
    expect(laneOptions(undefined, null, '')).toBeNull();
    expect(laneOptions(new Map(), null, '')).toBeNull();
    expect(laneOptions(BY_MACHINE, 'old', '')).toBeNull();
    expect(laneOptions(BY_MACHINE, 'unknown', '')).toBeNull();
  });
});

describe('agentOptions', () => {
  it('[web-112] offers Default agent then the shared agents by name', () => {
    expect(agentOptions(['reviewer', 'architect'], '')).toEqual([
      { value: '', label: 'Default agent' },
      { value: 'architect', label: 'architect' },
      { value: 'reviewer', label: 'reviewer' },
    ]);
  });

  it('[web-112] keeps an agent that is no longer shared as an extra option', () => {
    expect(agentOptions(['reviewer'], 'gone')?.at(-1)).toEqual({
      value: 'gone',
      label: 'gone (not shared)',
    });
  });

  it('[web-112] falls back to free text with no shared agents', () => {
    expect(agentOptions(undefined, '')).toBeNull();
    expect(agentOptions([], '')).toBeNull();
  });
});

const inProvider = (child: ReturnType<typeof createElement>) =>
  render(createElement(MantineProvider, { env: 'test' }, child));

describe('LanePicker and AgentPicker', () => {
  it('[web-112] picks a reported lane from a list', async () => {
    const onChange = vi.fn();
    inProvider(
      createElement(LanePicker, {
        lanesByMachine: BY_MACHINE,
        pinned: null,
        value: '',
        error: undefined,
        onChange,
      }),
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: 'Lane' }));
    await user.click(await screen.findByRole('option', { name: 'ui' }));

    expect(onChange).toHaveBeenCalledWith('ui');
  });

  it('[web-112] types a lane as free text and shows today’s validation message when none is reported', async () => {
    const onChange = vi.fn();
    inProvider(
      createElement(LanePicker, {
        lanesByMachine: undefined,
        pinned: null,
        value: 'bad lane',
        error: 'Letters, digits, dot, dash and underscore; up to 64 characters',
        onChange,
      }),
    );

    const field = screen.getByRole('textbox', { name: 'Lane' });
    expect(screen.getByText(/Letters, digits, dot, dash and underscore/)).toBeInTheDocument();
    await userEvent.setup().type(field, 'x');

    await waitFor(() => expect(onChange).toHaveBeenCalledWith('bad lanex'));
  });

  it('[web-112] picks a shared agent and falls back to free text without any', async () => {
    const onChange = vi.fn();
    const view = inProvider(
      createElement(AgentPicker, {
        agents: [{ name: 'architect', description: 'Draws the plan.', facts: [] }],
        value: '',
        error: undefined,
        onChange,
      }),
    );
    const user = userEvent.setup();

    await user.click(screen.getByRole('combobox', { name: 'Agent' }));
    await user.click(await screen.findByRole('option', { name: 'architect' }));
    expect(onChange).toHaveBeenCalledWith('architect');

    view.unmount();
    inProvider(
      createElement(AgentPicker, {
        agents: undefined,
        value: 'Bad',
        error: 'Lowercase letters, digits and dashes; up to 32 characters',
        onChange,
      }),
    );
    expect(screen.getByRole('textbox', { name: 'Agent' })).toHaveValue('Bad');
    expect(screen.getByText(/Lowercase letters, digits and dashes/)).toBeInTheDocument();
  });
});

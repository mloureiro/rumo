import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { THEME_ATTRIBUTE } from '../src/theme/index.js';
import { frozenClock } from './board-world.js';
import { inPlace, openSettings, toastOf } from './page-helpers.js';
import { PagesWorld } from './pages-world.js';
import { renderApp } from './render.js';

let world: PagesWorld;

const render = () => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path: '/settings', check: world.check, clock: frozenClock });
};

const attribute = (): string | null => document.documentElement.getAttribute(THEME_ATTRIBUTE);

const radio = async (name: RegExp): Promise<HTMLElement> => screen.findByRole('radio', { name });

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute(THEME_ATTRIBUTE);
  world = new PagesWorld({ session: 'not-required' });
  world.features = ['settings-document'];
});

afterEach(() => {
  document.documentElement.removeAttribute(THEME_ATTRIBUTE);
  vi.unstubAllGlobals();
});

describe('Settings › Theme', () => {
  it('[web-180] lists Aubergine first with its Default tag, then the others by name', async () => {
    const { user } = render();
    await openSettings(user, 'Theme');
    const list = await screen.findByRole('radiogroup', { name: 'Theme' });
    const names = within(list)
      .getAllByRole('radio')
      .map((option) => option.closest('label')?.textContent);
    expect(names[0]).toBe('AubergineDefault');
    expect(names.slice(1)).toEqual([...names.slice(1)].sort((a, b) => a!.localeCompare(b!)));
    expect(names).toHaveLength(10);
  });

  it('[web-180] applies a picked theme at once and writes it to the account settings', async () => {
    await world.setDocument('settings', JSON.stringify({ icons: { recent: ['🚀'] } }), 4);
    const { user } = render();
    await openSettings(user, 'Theme');
    const aubergine = await radio(/^Aubergine/);
    await waitFor(() => expect(aubergine).toBeEnabled());
    expect(aubergine).toBeChecked();

    await user.click(await radio(/^Evergreen/));
    expect(attribute()).toBe('n3');
    expect(await radio(/^Evergreen/)).toBeChecked();
    await waitFor(() =>
      expect(world.settingsValue()).toMatchObject({ appearance: { theme: 'n3' } }),
    );
    expect(world.settingsValue().icons).toEqual({ recent: ['🚀'] });
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('[web-180] marks the account theme as current when the page opens', async () => {
    await world.setDocument('settings', JSON.stringify({ appearance: { theme: 'p3' } }), 2);
    const { user } = render();
    await openSettings(user, 'Theme');
    await waitFor(async () => expect(await radio(/^Ember/)).toBeChecked());
    expect(attribute()).toBe('p3');
  });

  it('[web-180] returns to the account theme and says so beside the heading when the save fails', async () => {
    await world.setDocument('settings', JSON.stringify({ appearance: { theme: 'p3' } }), 2);
    const { user } = render();
    await openSettings(user, 'Theme');
    await waitFor(async () => expect(await radio(/^Ember/)).toBeEnabled());
    world.failing.add('document-write');

    await user.click(await radio(/^Evergreen/));
    expect(await inPlace('Not saved. Your saved theme is back.')).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent('Not saved. Your saved theme is back.');
    expect(attribute()).toBe('p3');
    expect(await radio(/^Ember/)).toBeChecked();
    expect(await radio(/^Evergreen/)).not.toBeChecked();
    expect(world.settingsValue()).toEqual({ appearance: { theme: 'p3' } });
  });

  it('[web-180] keeps painting the last pick while an earlier write lands', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = false;
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
      const write = init?.method !== undefined && init.method !== 'GET';
      if (write && String(input).includes('settings') && !held) {
        held = true;
        await gate;
      }
      return world.fetch(input, init);
    });
    const { user } = renderApp({ path: '/settings', check: world.check, clock: frozenClock });
    await openSettings(user, 'Theme');
    await waitFor(async () => expect(await radio(/^Aubergine/)).toBeEnabled());

    await user.click(await radio(/^Evergreen/));
    await waitFor(() => expect(held).toBe(true));
    await user.click(await radio(/^Kiln/));
    expect(attribute()).toBe('n1');

    const seen: (string | null)[] = [];
    const watch = new MutationObserver(() => seen.push(attribute()));
    watch.observe(document.documentElement, { attributes: true });
    release();
    await waitFor(() =>
      expect(world.settingsValue()).toMatchObject({ appearance: { theme: 'n1' } }),
    );
    await screen.findByText('Saved');
    watch.disconnect();
    expect(seen).not.toContain('n3');
    expect(attribute()).toBe('n1');
  });

  it('[web-180] writes only the last of several picks made in a burst', async () => {
    const { user } = render();
    await openSettings(user, 'Theme');
    await waitFor(async () => expect(await radio(/^Aubergine/)).toBeEnabled());

    const burst = [await radio(/^Evergreen/), await radio(/^Kiln/), await radio(/^Riso/)];
    for (const option of burst) fireEvent.click(option);

    await waitFor(() => expect(world.documentWrites).toHaveLength(1));
    expect(world.settingsValue()).toMatchObject({ appearance: { theme: 'n4' } });
    expect(attribute()).toBe('n4');
  });

  it('[web-180] replaces the list with the not-offered line when the server has no settings document', async () => {
    world.features = [];
    const { user } = render();
    await openSettings(user, 'Theme');
    expect(
      await screen.findByText(
        'This server does not offer the settings document, so Rumo shows its default theme, Aubergine.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Theme' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Light' })).toBeInTheDocument();
  });
});

import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { dragCard, settleAfterDrag } from './board-drag.js';
import { frozenClock } from './board-world.js';
import { inPlace, openSettings, toastOf } from './page-helpers.js';
import { nativeBridge } from './fake-board.js';
import { PagesWorld } from './pages-world.js';
import { renderApp } from './render.js';
import { CONFLICT_TEXT } from '../src/routes/settings/use-rules-document.js';

let world: PagesWorld;

const readsInput = (url: string): boolean =>
  !url.includes('closed=true') && !url.includes('withoutInput=true');

const render = (path = '/settings') => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

const linkDocument = (rules: unknown[]): string => JSON.stringify({ version: 1, rules });

beforeEach(() => {
  world = new PagesWorld({ session: 'not-required' });
  world.features = ['link-rules', 'title-rules', 'settings-document'];
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Settings › Links', () => {
  const TICKET = { pattern: 'TICKET-(\\d+)', url: 'https://tracker.test/$1' };

  it('[web-072] shows the stored rules and tries them on a sample text', async () => {
    await world.setDocument('links', linkDocument([TICKET]), 3);
    const { user } = render();
    await openSettings(user, 'Links');
    expect(await screen.findByLabelText('Pattern 1')).toHaveValue('TICKET-(\\d+)');
    expect(screen.getByLabelText('URL 1')).toHaveValue('https://tracker.test/$1');

    await user.click(screen.getByLabelText('Try it'));
    await user.paste('fixes TICKET-42 and TICKET-7');
    const matches = await screen.findByRole('list', { name: 'Matches' });
    expect(within(matches).getByText('TICKET-42 → https://tracker.test/42')).toBeInTheDocument();
    expect(within(matches).getByText('TICKET-7 → https://tracker.test/7')).toBeInTheDocument();
  });

  it('[web-072] saves an added rule against the version it was loaded at', async () => {
    await world.setDocument('links', linkDocument([TICKET]), 3);
    const { user } = render();
    await openSettings(user, 'Links');
    await screen.findByLabelText('Pattern 1');
    await user.click(screen.getByRole('button', { name: 'Add rule' }));
    await user.click(await screen.findByLabelText('Pattern 2'));
    await user.paste('BUG-(\\d+)');
    await user.click(screen.getByLabelText('URL 2'));
    await user.paste('https://bugs.test/$1');
    await user.click(screen.getByLabelText('Ignore case 2'));
    await user.click(screen.getByRole('button', { name: 'Save rules' }));

    await waitFor(() => expect(world.documentWrites).toHaveLength(1));
    const [write] = world.documentWrites;
    expect(write?.expectedVersion).toBe(3);
    expect(JSON.parse(write?.text ?? '{}')).toEqual({
      version: 1,
      rules: [TICKET, { pattern: 'BUG-(\\d+)', url: 'https://bugs.test/$1', flags: 'i' }],
    });
    expect(world.documents.links?.version).toBe(4);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save rules' })).toBeDisabled());
    expect(screen.getByLabelText('Pattern 2')).toHaveValue('BUG-(\\d+)');
    expect(await screen.findByRole('status')).toHaveTextContent('Saved. Version 4 applies');
  });

  it('[web-072] refuses a pattern that is not a regular expression and a URL that is not http', async () => {
    const { user } = render();
    await openSettings(user, 'Links');
    await user.click(await screen.findByRole('button', { name: 'Add rule' }));
    await user.click(await screen.findByLabelText('Pattern 1'));
    await user.paste('([');
    await user.click(screen.getByLabelText('URL 1'));
    await user.paste('https://ok.test/$1');
    expect(
      await screen.findByText('The pattern is not a valid regular expression.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save rules' })).toBeDisabled();

    await user.clear(screen.getByLabelText('Pattern 1'));
    await user.paste('A-(\\d+)');
    await user.clear(screen.getByLabelText('URL 1'));
    await user.paste('javascript:alert(1)');
    expect(
      await screen.findByText('The URL must start with http:// or https://.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save rules' })).toBeDisabled();
    expect(world.documentWrites).toEqual([]);
  });

  it('[web-072] detects that the rules changed elsewhere and keeps the edit until discarded', async () => {
    await world.setDocument('links', linkDocument([TICKET]), 3);
    const { user } = render();
    await openSettings(user, 'Links');
    await screen.findByLabelText('Pattern 1');
    world.documents.links = { text: linkDocument([]), version: 4 };
    await user.click(screen.getByRole('button', { name: 'Add rule' }));
    await user.click(await screen.findByLabelText('Pattern 2'));
    await user.paste('X-(\\d+)');
    await user.click(screen.getByLabelText('URL 2'));
    await user.paste('https://x.test/$1');
    await user.click(screen.getByRole('button', { name: 'Save rules' }));

    const notice = await inPlace(CONFLICT_TEXT);
    expect(toastOf()).toHaveTextContent(CONFLICT_TEXT);
    const main = within(screen.getByRole('main'));
    expect(main.getAllByText(/changed somewhere else/)).toHaveLength(1);
    expect(notice.closest('[role="status"]')).not.toBeNull();
    expect(notice.closest('.rumo-toasts')).toBeNull();
    expect(world.documentWrites).toEqual([]);
    expect(screen.getByLabelText('Pattern 2')).toHaveValue('X-(\\d+)');
    expect(screen.getByRole('button', { name: 'Save rules' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save rules' })).toHaveAccessibleDescription(
      CONFLICT_TEXT,
    );

    await user.type(screen.getByLabelText('Pattern 2'), 'y');
    expect(screen.getByRole('button', { name: 'Save rules' })).toBeDisabled();
    expect(main.getAllByText(/changed somewhere else/)).toHaveLength(1);
    await user.type(screen.getByLabelText('Pattern 2'), '{Backspace}');

    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    const confirmation = within(
      await screen.findByRole('dialog', { name: 'Discard your changes?' }),
    );
    await user.click(confirmation.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Pattern 2')).toHaveValue('X-(\\d+)');

    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Discard your changes?' })).getByRole(
        'button',
        { name: 'Discard changes' },
      ),
    );
    await waitFor(() => expect(screen.queryByLabelText('Pattern 1')).not.toBeInTheDocument());
    expect(screen.getByText('There are no link rules.')).toBeInTheDocument();
  });

  it('[web-072] moves the focus to the Saved notice after a save from the keyboard', async () => {
    await world.setDocument('links', linkDocument([TICKET]), 3);
    const { user } = render();
    await openSettings(user, 'Links');
    await user.click(await screen.findByLabelText('Pattern 1'));
    await user.type(screen.getByLabelText('Pattern 1'), 'x');
    screen.getByRole('button', { name: 'Save rules' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(screen.getByText(/^Saved\. Version 4/).closest('[tabindex="-1"]')).toHaveFocus(),
    );
  });

  it('[web-119] a failed save says the rules could not be saved, not the server words', async () => {
    await world.setDocument('links', linkDocument([TICKET]), 3);
    world.failing.add('document-write');
    const { user } = render();
    await openSettings(user, 'Links');
    await screen.findByLabelText('Pattern 1');
    expect(screen.getByText('Version 3')).toBeInTheDocument();
    expect(screen.getByText('No changes to save.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add rule' }));
    await user.click(await screen.findByLabelText('Pattern 2'));
    await user.paste('X-(\\d+)');
    await user.click(screen.getByLabelText('URL 2'));
    await user.paste('https://x.test/$1');
    await user.click(screen.getByRole('button', { name: 'Save rules' }));
    expect(await inPlace('The link rules could not be saved.')).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent('The link rules could not be saved.');
  });

  it('[web-072] says there is nothing to save until a version is stored or an edit is made', async () => {
    const { user } = render();
    await openSettings(user, 'Links');
    await screen.findByText('There are no link rules.');
    expect(screen.getByText('No changes to save.')).toBeInTheDocument();
    expect(screen.queryByText(/all changes saved/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(await screen.findByText(/Fix 1 rule to save/)).toBeInTheDocument();
    expect(screen.queryByText('No changes to save.')).not.toBeInTheDocument();
  });

  it('[web-119] a stored document that is not JSON shows the load failure instead of crashing', async () => {
    await world.setDocument('links', 'not json at all', 3);
    const { user } = render();
    await openSettings(user, 'Links');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The link rules could not be loaded.',
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();

    await world.setDocument('links', linkDocument([TICKET]), 4);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Pattern 1')).toHaveValue('TICKET-(\\d+)');
  });

  const editRule = async (user: ReturnType<typeof render>['user']) => {
    await openSettings(user, 'Links');
    await user.click(await screen.findByRole('button', { name: 'Add rule' }));
    await user.click(await screen.findByLabelText('Pattern 1'));
    await user.paste('Z-(\\d+)');
    await user.click(screen.getByLabelText('URL 1'));
    await user.paste('https://z.test/$1');
    await user.click(
      within(screen.getByRole('navigation', { name: 'Settings' })).getByRole('link', {
        name: 'Titles',
      }),
    );
    const guard = await screen.findByRole('dialog', { name: 'Discard changes?' });
    expect(within(guard).getByText('Your edits to Links are not saved.')).toBeInTheDocument();
    return guard;
  };

  it('[web-064] discarding at the leave prompt drops the edits and their draft', async () => {
    const { user } = render();
    const guard = await editRule(user);

    await user.click(within(guard).getByRole('button', { name: 'Discard changes' }));
    await openSettings(user, 'Titles');
    await openSettings(user, 'Links');

    expect(await screen.findByText('There are no link rules.')).toBeInTheDocument();
    expect(Object.keys(localStorage).filter((key) => key.includes(':draft:'))).toEqual([]);
  });

  it('[web-064] cancelling the leave prompt keeps the edits, and saving drops the draft', async () => {
    const { user } = render();
    const guard = await editRule(user);

    await user.click(within(guard).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByLabelText('Pattern 1')).toHaveValue('Z-(\\d+)');
    expect(Object.keys(localStorage).some((key) => key.includes(':draft:'))).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Save rules' }));
    await waitFor(() => expect(world.documentWrites).toHaveLength(1));
    await waitFor(() =>
      expect(Object.keys(localStorage).filter((key) => key.includes(':draft:'))).toEqual([]),
    );
  });

  it('[web-072] says so when the server stores no link rules', async () => {
    world.features = [];
    const { user } = render();
    await openSettings(user, 'Links');
    expect(await screen.findByText('This server does not offer link rules.')).toBeInTheDocument();
  });
});

describe('Settings › Titles', () => {
  const RULE = { pattern: '^bug: (.+)$', flags: 'i', title: 'Fix $1', icon: '🐛', labels: ['bug'] };

  it('[web-072] tries the rules on a title and shows what would be set', async () => {
    await world.setDocument('titles', JSON.stringify({ version: 1, rules: [RULE] }), 2);
    const { user } = render();
    await openSettings(user, 'Titles');
    expect(await screen.findByLabelText('Pattern 1')).toHaveValue('^bug: (.+)$');
    expect(screen.getByLabelText('Labels 1')).toHaveValue('bug');
    expect(screen.getByLabelText('Ignore case 1')).toBeChecked();

    const sample = screen.getByLabelText('Try it');
    const tryIt = within(sample.closest('section') as HTMLElement);
    await user.click(sample);
    await user.paste('Bug: login fails');
    expect(await tryIt.findByRole('status')).toHaveTextContent(
      'Title: Fix login fails. Icon: 🐛. Labels: bug.',
    );
    await user.click(screen.getByRole('button', { name: 'Icon 1' }));
    await user.click(screen.getByRole('radio', { name: 'Icons' }));
    await user.click(screen.getByRole('button', { name: 'Bug' }));
    await waitFor(() =>
      expect(tryIt.getByRole('status')).toHaveTextContent(
        'Title: Fix login fails. Icon: Bug. Labels: bug.',
      ),
    );
    expect(tryIt.getByRole('status')).not.toHaveTextContent('ph:');
    await user.clear(screen.getByLabelText('Try it'));
    await user.paste('feature: dark mode');
    expect(await screen.findByText('No rule matches this title.')).toBeInTheDocument();
  });

  it('[web-230] a failed save says the title rules could not be saved, in the notice and in a toast', async () => {
    await world.setDocument('titles', JSON.stringify({ version: 1, rules: [RULE] }), 2);
    world.failing.add('document-write');
    const { user } = render();
    await openSettings(user, 'Titles');
    await screen.findByLabelText('Pattern 1');
    await user.clear(screen.getByLabelText('Labels 1'));
    await user.paste('bug, urgent');
    await user.click(screen.getByRole('button', { name: 'Save rules' }));

    expect(await inPlace('The title rules could not be saved.')).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent('The title rules could not be saved.');
  });

  it('[web-270] a rule takes its icon from the picker and saves it as Phosphor or emoji', async () => {
    await world.setDocument('titles', JSON.stringify({ version: 1, rules: [RULE] }), 2);
    const { user } = render();
    await openSettings(user, 'Titles');
    await screen.findByLabelText('Pattern 1');
    expect(screen.queryByRole('textbox', { name: 'Icon 1' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Icon 1' }));
    await user.click(screen.getByRole('radio', { name: 'Icons' }));
    await user.click(screen.getByRole('button', { name: 'Bug' }));
    await user.click(screen.getByRole('button', { name: 'Save rules' }));

    await waitFor(() =>
      expect(world.documentWrites.map((write) => write.name)).toContain('titles'),
    );
    const saved = world.documentWrites.find((write) => write.name === 'titles');
    expect(JSON.parse(saved?.text ?? '{}')).toEqual({
      version: 1,
      rules: [{ ...RULE, icon: 'ph:bug' }],
    });
  });

  it('[web-072] saves an edited rule and refuses a rule that sets nothing', async () => {
    await world.setDocument('titles', JSON.stringify({ version: 1, rules: [RULE] }), 2);
    const { user } = render();
    await openSettings(user, 'Titles');
    await screen.findByLabelText('Pattern 1');
    await user.clear(screen.getByLabelText('Labels 1'));
    await user.paste('bug, urgent');
    await user.click(screen.getByRole('button', { name: 'Save rules' }));

    await waitFor(() => expect(world.documentWrites).toHaveLength(1));
    expect(world.documentWrites[0]?.expectedVersion).toBe(2);
    await screen.findByDisplayValue('bug, urgent');
    await waitFor(() => expect(world.documents.titles?.version).toBe(3));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(JSON.parse(world.documentWrites[0]?.text ?? '{}')).toEqual({
      version: 1,
      rules: [{ ...RULE, labels: ['bug', 'urgent'] }],
    });

    await user.click(screen.getByRole('button', { name: 'Add rule' }));
    await user.click(await screen.findByLabelText('Pattern 2'));
    await user.paste('x');
    expect(await screen.findByText('Set a title, an icon or labels.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save rules' })).toBeDisabled();
  });

  describe('order', () => {
    const TITLES = ['^one', '^two', '^three'].map((pattern) => ({ pattern, labels: ['x'] }));
    const patterns = () =>
      screen.getAllByLabelText(/^Pattern \d+$/).map((field) => (field as HTMLInputElement).value);
    const savedPatterns = () =>
      (
        JSON.parse(world.documentWrites[0]?.text ?? '{}') as { rules: { pattern: string }[] }
      ).rules.map((rule) => rule.pattern);

    const openTitles = async () => {
      await world.setDocument('titles', JSON.stringify({ version: 1, rules: TITLES }), 2);
      const rendered = render();
      await openSettings(rendered.user, 'Titles');
      await screen.findByLabelText('Pattern 1');
      return rendered;
    };

    const menuMove = async (
      user: ReturnType<typeof render>['user'],
      pattern: string,
      item: 'Move up' | 'Move down',
    ) => {
      await user.click(screen.getByRole('button', { name: `Actions of ${pattern}` }));
      await user.click(await screen.findByRole('menuitem', { name: new RegExp(item) }));
    };

    it('[web-541] moves a rule from its menu, saves the order and shows it after a reload', async () => {
      const { user, unmount } = await openTitles();
      expect(screen.getByRole('button', { name: 'Save rules' })).toBeDisabled();

      await menuMove(user, '^three', 'Move up');
      expect(patterns()).toEqual(['^one', '^three', '^two']);
      expect(screen.getByText('^three is 2 of 3.')).toHaveAttribute('aria-live', 'polite');
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Actions of ^three' })).toHaveFocus(),
      );
      await user.click(screen.getByRole('button', { name: 'Save rules' }));
      await waitFor(() => expect(world.documentWrites).toHaveLength(1));
      expect(savedPatterns()).toEqual(['^one', '^three', '^two']);
      await waitFor(() => expect(world.documents.titles?.version).toBe(3));

      unmount();
      const again = render();
      await openSettings(again.user, 'Titles');
      await screen.findByLabelText('Pattern 1');
      expect(patterns()).toEqual(['^one', '^three', '^two']);
    });

    it('[web-541] says why the first rule cannot move up and the last cannot move down', async () => {
      const { user } = await openTitles();
      await user.click(screen.getByRole('button', { name: 'Actions of ^one' }));
      const up = await screen.findByRole('menuitem', { name: /Move up/ });
      expect(up).toBeDisabled();
      expect(up).toHaveTextContent('Already first.');
      await user.keyboard('{Escape}');

      await user.click(screen.getByRole('button', { name: 'Actions of ^three' }));
      const down = await screen.findByRole('menuitem', { name: /Move down/ });
      expect(down).toBeDisabled();
      expect(down).toHaveTextContent('Already last.');
    });

    it('[web-541] moves a rule with the keyboard on its grip and keeps the focus on it', async () => {
      const { user } = await openTitles();
      screen.getByRole('button', { name: 'Reorder ^one' }).focus();
      await user.keyboard(' {ArrowDown}{ArrowDown} ');
      expect(patterns()).toEqual(['^two', '^three', '^one']);
      expect(screen.getByText('^one is 3 of 3.')).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Reorder ^one' })).toHaveFocus(),
      );
    });

    it('[web-541] keeps the new order through a version conflict, and Discard restores the saved one', async () => {
      const { user } = await openTitles();
      world.documents.titles = { text: JSON.stringify({ version: 1, rules: [] }), version: 3 };
      await menuMove(user, '^one', 'Move down');
      await user.click(screen.getByRole('button', { name: 'Save rules' }));
      await inPlace(CONFLICT_TEXT);
      expect(patterns()).toEqual(['^two', '^one', '^three']);

      world.documents.titles = { text: JSON.stringify({ version: 1, rules: TITLES }), version: 3 };
      await user.click(screen.getByRole('button', { name: 'Discard changes' }));
      await user.click(
        within(await screen.findByRole('dialog', { name: 'Discard your changes?' })).getByRole(
          'button',
          { name: 'Discard changes' },
        ),
      );
      await waitFor(() => expect(patterns()).toEqual(['^one', '^two', '^three']));
    });

    it('[web-541] announces a dragged rule by no internal key', async () => {
      await openTitles();
      await dragCard(
        screen.getByRole('button', { name: 'Reorder ^one' }),
        screen.getByRole('button', { name: 'Reorder ^two' }),
      );
      await settleAfterDrag();

      expect(document.body).not.toHaveTextContent(/draggable item \d|droppable area/i);
    });

    it('[web-541] gives link rules no grip and no order menu', async () => {
      await world.setDocument(
        'links',
        linkDocument([{ pattern: 'A-(\\d+)', url: 'https://a.test/$1' }]),
        1,
      );
      const { user } = render();
      await openSettings(user, 'Links');
      await screen.findByLabelText('Pattern 1');
      expect(screen.queryByRole('button', { name: /^(Reorder|Actions of) / })).toBeNull();
    });
  });
});

describe('Settings › Notifications', () => {
  const grant = (permission: NotificationPermission) => {
    const requestPermission = vi.fn(async () => {
      Object.defineProperty(Notification, 'permission', { value: 'granted', configurable: true });
      return 'granted' as NotificationPermission;
    });
    const shown: { title: string; options: NotificationOptions | undefined }[] = [];
    class FakeNotification {
      static permission: NotificationPermission = permission;
      static requestPermission = requestPermission;
      onclick: (() => void) | null = null;
      constructor(title: string, options?: NotificationOptions) {
        shown.push({ title, options });
      }
    }
    vi.stubGlobal('Notification', FakeNotification);
    return { requestPermission, shown };
  };

  const openNotifications = async (enabled: boolean) => {
    await world.setDocument('settings', JSON.stringify({ notifications: { desktop: enabled } }), 1);
    const rendered = render();
    await openSettings(rendered.user, 'Notifications');
    const box = await screen.findByRole('switch', { name: 'Notify me when a task needs me' });
    await waitFor(() => expect(box).toBeEnabled());
    return rendered;
  };
  const allowButton = () => screen.queryByRole('button', { name: 'Allow in this browser' });

  it('[web-540] asks a browser that was never asked only when Allow in this browser is pressed', async () => {
    const { requestPermission } = grant('default');
    const { user } = await openNotifications(true);
    expect(screen.getByText('This browser has not been asked yet.')).toBeInTheDocument();
    expect(requestPermission).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Allow in this browser' }));
    const line = await screen.findByText('This browser shows them.');
    expect(line.closest('[role="status"]')).not.toBeNull();
    expect(screen.getByRole('switch', { name: 'Notify me when a task needs me' })).toHaveFocus();
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(allowButton()).toBeNull();
  });

  it.each([
    ['granted', true, 'granted' as const, 'This browser shows them.'],
    ['refused', true, 'denied' as const, /blocks notifications for this site/],
    ['off and never asked', false, 'default' as const, /It asks when you turn them on/],
  ])('[web-540] offers no button when the browser is %s', async (_, enabled, permission, line) => {
    grant(permission);
    await openNotifications(enabled);
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(allowButton()).toBeNull();
  });

  it('[web-540] offers no button in a browser that cannot show notifications', async () => {
    vi.stubGlobal('Notification', undefined);
    await openNotifications(true);
    expect(screen.getByText(/cannot show notifications/)).toBeInTheDocument();
    expect(allowButton()).toBeNull();
  });

  it('[web-540] offers no button inside the Rumo app', async () => {
    const { requestPermission } = grant('default');
    vi.stubGlobal('rumoBridge', nativeBridge(world));
    await openNotifications(true);
    expect(screen.getByText('The Rumo app shows them.')).toBeInTheDocument();
    expect(allowButton()).toBeNull();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('[web-073] turning notifications on asks for the permission and stores the setting on the server', async () => {
    await world.setDocument('settings', JSON.stringify({ icons: { recent: ['🚀'] } }), 5);
    const { requestPermission } = grant('default');
    const { user } = render();
    await openSettings(user, 'Notifications');
    const box = await screen.findByRole('switch', { name: 'Notify me when a task needs me' });
    await waitFor(() => expect(box).toBeEnabled());
    expect(box).not.toBeChecked();

    await user.click(box);
    await waitFor(() =>
      expect(world.settingsValue()).toMatchObject({ notifications: { desktop: true } }),
    );
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(world.settingsValue().icons).toEqual({ recent: ['🚀'] });
    expect(world.documents.settings?.version).toBe(6);
    expect(
      await screen.findByRole('switch', { name: 'Notify me when a task needs me' }),
    ).toBeChecked();
    expect(Object.keys(localStorage).some((key) => /notif/i.test(key))).toBe(false);
  });

  it('[web-235] a failed switch shows its notice and a toast that leaves by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    grant('default');
    world.failing.add('document-write');
    const { user } = render();
    await openSettings(user, 'Notifications');
    const box = await screen.findByRole('switch', { name: 'Notify me when a task needs me' });
    await waitFor(() => expect(box).toBeEnabled());

    await user.click(box);
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));

    await act(async () => void (await vi.advanceTimersByTimeAsync(6000)));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('[web-073] the Permissions API outranks a Notification.permission that disagrees with it', async () => {
    grant('denied');
    vi.stubGlobal('navigator', {
      ...navigator,
      permissions: {
        query: async () => ({
          state: 'granted',
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }),
      },
    });
    const { user } = render();
    await openSettings(user, 'Notifications');
    await screen.findByRole('switch', { name: 'Notify me when a task needs me' });
    await waitFor(() => expect(screen.queryByText(/blocks notifications/)).toBeNull());
  });

  it('[web-073] reads the setting back from the server and turns it off', async () => {
    await world.setDocument('settings', JSON.stringify({ notifications: { desktop: true } }), 2);
    grant('granted');
    const { user } = render();
    await openSettings(user, 'Notifications');
    const box = await screen.findByRole('switch', { name: 'Notify me when a task needs me' });
    await waitFor(() => expect(box).toBeChecked());

    await user.click(box);
    await waitFor(() =>
      expect(world.settingsValue()).toMatchObject({ notifications: { desktop: false } }),
    );
  });

  it('[web-073] a version conflict on the settings document is retried against the new version', async () => {
    await world.setDocument('settings', '{}', 1);
    grant('granted');
    world.conflictOnce = 'settings';
    const { user } = render();
    await openSettings(user, 'Notifications');
    const box = await screen.findByRole('switch', { name: 'Notify me when a task needs me' });
    await waitFor(() => expect(box).toBeEnabled());
    await user.click(box);
    await waitFor(() =>
      expect(world.settingsValue()).toMatchObject({ notifications: { desktop: true } }),
    );
  });

  it('[web-073] a task newly in Needs me fires a notification while the window is not in front', async () => {
    world.eventsStatus = 503;
    world.features = [...world.features, 'lean-task-list'];
    await world.setDocument('settings', JSON.stringify({ notifications: { desktop: true } }), 1);
    const { shown } = grant('granted');
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    render('/list?status=closed');
    await screen.findByRole('heading', { name: 'Closed' });
    await waitFor(() => expect(world.taskLists.some(readsInput)).toBe(true));
    expect(shown).toEqual([]);

    await world.seedTask({
      id: '88888888-8888-4888-8888-888888888881',
      title: 'Answer me',
      status: 'needs-me',
    });
    await waitFor(() => expect(shown).toHaveLength(1), { timeout: 8000 });
    expect(shown[0]?.title).toBe('Answer me');
    await new Promise((resolve) => setTimeout(resolve, 3500));
    expect(shown).toHaveLength(1);
  }, 20_000);

  it('[web-073] polls the attention list while the event stream is down and reads each new task title once', async () => {
    world.eventsStatus = 503;
    world.features = [...world.features, 'attention', 'lean-task-list'];
    await world.setDocument('settings', JSON.stringify({ notifications: { desktop: true } }), 1);
    const { shown } = grant('granted');
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    render('/list?status=closed');
    await screen.findByRole('heading', { name: 'Closed' });
    await waitFor(() => expect(world.attentionPolls).toBeGreaterThan(0));
    const listsBefore = world.taskLists.length;

    await world.seedTask({
      id: '88888888-8888-4888-8888-888888888883',
      title: 'Answer me',
      status: 'needs-me',
    });
    await waitFor(() => expect(shown).toHaveLength(1), { timeout: 8000 });
    expect(shown[0]?.title).toBe('Answer me');
    const polls = world.attentionPolls;
    await waitFor(() => expect(world.attentionPolls).toBeGreaterThan(polls), { timeout: 5000 });

    const titleReads = world.requests.filter((request) =>
      request.startsWith(`GET /api/client/tasks/get?id=88888888-8888-4888-8888-888888888883`),
    );
    expect(titleReads).toHaveLength(1);
    expect(shown).toHaveLength(1);
    expect(world.taskLists.slice(listsBefore).some(readsInput)).toBe(false);
  }, 20_000);

  it('[web-073] does not poll the attention list every few seconds while the event stream is open, and reads it at once on a change', async () => {
    world.features = [...world.features, 'attention'];
    await world.setDocument('settings', JSON.stringify({ notifications: { desktop: true } }), 1);
    const { shown } = grant('granted');
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    render('/list?status=closed');
    await screen.findByRole('heading', { name: 'Closed' });
    await waitFor(() => expect(world.attentionPolls).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 500));
    const settled = world.attentionPolls;

    await world.seedTask({
      id: '88888888-8888-4888-8888-888888888884',
      title: 'Answer me',
      status: 'needs-me',
    });
    await new Promise((resolve) => setTimeout(resolve, 3500));
    expect(world.attentionPolls).toBe(settled);
    expect(shown).toEqual([]);

    world.push('changed');
    await waitFor(() => expect(shown).toHaveLength(1));
    expect(shown[0]?.title).toBe('Answer me');
  }, 20_000);

  it('[web-623] notifies within 15 s from a hidden tab when the open stream says nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    world.features = [...world.features, 'attention'];
    await world.setDocument('settings', JSON.stringify({ notifications: { desktop: true } }), 1);
    const { shown } = grant('granted');
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    render('/list?status=closed');
    await screen.findByRole('heading', { name: 'Closed' });
    await waitFor(() => expect(world.attentionPolls).toBeGreaterThan(0));
    await advance(2_000);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => void window.dispatchEvent(new Event('visibilitychange')));
    await world.seedTask({
      id: '88888888-8888-4888-8888-888888888885',
      title: 'Answer me',
      status: 'needs-me',
    });

    await advance(15_000);

    await waitFor(() => expect(shown).toHaveLength(1));
    expect(shown[0]?.title).toBe('Answer me');
    expect(world.eventStreamsOpened).toBe(1);
  });

  it('[web-073] shares one event stream with the board instead of opening its own', async () => {
    world.features = [...world.features, 'attention'];
    await world.setDocument('settings', JSON.stringify({ notifications: { desktop: true } }), 1);
    grant('granted');
    render('/');
    await waitFor(() => expect(world.attentionPolls).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(world.eventStreamsOpened).toBe(1);
  }, 20_000);

  const silentCase = async (options: {
    permission: NotificationPermission;
    enabled: boolean;
    focused: boolean;
  }): Promise<string[]> => {
    world.features = [...world.features, 'attention'];
    await world.setDocument(
      'settings',
      JSON.stringify({ notifications: { desktop: options.enabled } }),
      1,
    );
    const { shown } = grant(options.permission);
    vi.spyOn(document, 'hasFocus').mockReturnValue(options.focused);
    render('/list?status=closed');
    await screen.findByRole('heading', { name: 'Closed' });
    await new Promise((resolve) => setTimeout(resolve, 600));
    await world.seedTask({
      id: '88888888-8888-4888-8888-888888888882',
      title: 'Answer me',
      status: 'needs-me',
    });
    await new Promise((resolve) => setTimeout(resolve, 3600));
    return shown.map((entry) => entry.title);
  };

  it('[web-073] stays silent while the window is in front', async () => {
    expect(await silentCase({ permission: 'granted', enabled: true, focused: true })).toEqual([]);
  }, 20_000);

  it('[web-073] stays silent in a browser that has not granted the permission', async () => {
    expect(await silentCase({ permission: 'denied', enabled: true, focused: false })).toEqual([]);
    expect(world.attentionPolls).toBe(0);
  }, 20_000);

  it('[web-073] stays silent with the setting off', async () => {
    expect(await silentCase({ permission: 'granted', enabled: false, focused: false })).toEqual([]);
    expect(world.attentionPolls).toBe(0);
  }, 20_000);
});

describe('recent icons', () => {
  const openIcons = async (user: ReturnType<typeof render>['user']) => {
    await user.click(await screen.findByRole('button', { name: 'New task' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New task' }));
    await user.click(dialog.getByRole('button', { name: /icon/i }));
    return dialog;
  };

  it('[web-074] shows the recent icons stored on the server and moves a picked icon to the front', async () => {
    await world.setDocument('settings', JSON.stringify({ icons: { recent: ['🔥', '🚀'] } }), 1);
    const { user } = render('/');
    const dialog = await openIcons(user);
    const recent = await dialog.findByRole('group', { name: 'Recent icons' });
    expect(
      within(recent)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['🔥', '🚀']);

    await user.click(dialog.getAllByRole('button', { name: /🧪/ })[0] as HTMLElement);
    await waitFor(() =>
      expect(world.settingsValue().icons).toEqual({ recent: ['🧪', '🔥', '🚀'] }),
    );

    await user.click(dialog.getByRole('button', { name: /icon/i }));
    const reopened = await dialog.findByRole('group', { name: 'Recent icons' });
    await user.click(within(reopened).getByRole('button', { name: /🚀/ }));
    await waitFor(() =>
      expect(world.settingsValue().icons).toEqual({ recent: ['🚀', '🧪', '🔥'] }),
    );
    expect(Object.keys(localStorage).join('\n')).not.toMatch(/recent/i);
  });

  it('[web-235] a recent icon that could not be remembered shows a toast that stays until dismissed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await world.setDocument('settings', JSON.stringify({ icons: { recent: ['🔥'] } }), 1);
    const { user } = render('/');
    const dialog = await openIcons(user);
    await dialog.findByRole('group', { name: 'Recent icons' });
    world.failing.add('document-write');
    await user.click(dialog.getAllByRole('button', { name: /🧪/ })[0] as HTMLElement);

    const toast = await screen.findByRole('alert');
    expect(toast).toHaveAttribute('data-tone', 'danger');
    expect(toast).toHaveTextContent(
      'The icon could not be added to your recent icons. The server could not finish the request.',
    );
    await act(async () => void (await vi.advanceTimersByTimeAsync(6000)));
    expect(screen.getByRole('alert')).toBe(toast);

    await user.click(within(toast).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('[web-267] shows recent Phosphor icons and leaves out a name this client does not ship', async () => {
    await world.setDocument(
      'settings',
      JSON.stringify({ icons: { recent: ['ph:rocket-launch', 'ph:from-the-future', '🚀'] } }),
      1,
    );
    const { user } = render('/');
    const dialog = await openIcons(user);
    const recent = await dialog.findByRole('group', { name: 'Recent icons' });
    expect(
      within(recent)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Rocket launch', 'Rocket 🚀']);
  });

  it('[web-074] keeps at most 24 recent icons', async () => {
    const many = Array.from({ length: 24 }, (_, index) => String.fromCodePoint(0x1f600 + index));
    await world.setDocument('settings', JSON.stringify({ icons: { recent: many } }), 1);
    const { user } = render('/');
    const dialog = await openIcons(user);
    await dialog.findByRole('group', { name: 'Recent icons' });
    await user.click(dialog.getAllByRole('button', { name: /🚀/ })[0] as HTMLElement);
    await waitFor(() => {
      const recent = (world.settingsValue().icons as { recent: string[] }).recent;
      expect(recent).toHaveLength(24);
      expect(recent[0]).toBe('🚀');
      expect(recent).not.toContain(many[23]);
    });
  });

  it('[web-074] offers no recent row on a server without the settings document', async () => {
    world.features = [];
    const { user } = render('/');
    const dialog = await openIcons(user);
    expect(dialog.queryByRole('group', { name: 'Recent icons' })).not.toBeInTheDocument();
  });
});

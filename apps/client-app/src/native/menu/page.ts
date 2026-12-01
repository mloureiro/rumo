import { buildAddMenu, type AddChoice } from './add-menu.js';
import type { CloseReason, MenuBackend } from './backend.js';

export async function mountMenu(root: HTMLElement, backend: MenuBackend): Promise<void> {
  const { pane, layout } = await backend.context();
  let closed = false;
  let choosing = false;

  const close = (reason: CloseReason): void => {
    if (closed) return;
    closed = true;
    void backend.close(reason).catch(() => {
      console.error('menu close failed');
    });
  };

  async function choose(choice: AddChoice): Promise<void> {
    choosing = true;
    try {
      if (choice === 'new-task') {
        await backend.newTask();
      } else {
        if (pane !== layout.focused) await backend.focusPane(pane);
        await backend.open(choice.page);
      }
    } catch {
      console.error('open failed');
    }
    close('choice');
  }

  const menu = buildAddMenu(layout, {
    choose: (choice) => void choose(choice),
    leave: () => close('escape'),
  });
  root.replaceChildren(menu.element);
  await backend.onLayout(() => {
    if (!choosing) close('layout');
  });
  window.addEventListener('blur', () => close('dismiss'));
  await backend.ready(Math.ceil(menu.element.getBoundingClientRect().height));
  menu.items[0]?.focus();
}

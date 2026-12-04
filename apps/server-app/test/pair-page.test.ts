// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const frontend = join(dirname(fileURLToPath(import.meta.url)), '..', 'frontend');

const CODE = {
  type: 'pair-code',
  code: 'ABCD-1234',
  expiresAt: '2026-12-04T10:00:00Z',
  validForSeconds: 600,
};

async function open(pairState: () => Promise<unknown>, writeText = async () => undefined) {
  const page = new DOMParser().parseFromString(
    readFileSync(join(frontend, 'pair.html'), 'utf8'),
    'text/html',
  );
  page.querySelectorAll('script').forEach((script) => script.remove());
  document.body.innerHTML = page.body.innerHTML;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  Object.assign(window, {
    __TAURI_INTERNALS__: { invoke: (command: string) => pairState() ?? command },
  });
  vi.resetModules();
  await import('../frontend/pair.js');
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('Pair a device page', () => {
  it('says why the code could not be copied and keeps the code on screen', async () => {
    await open(
      async () => CODE,
      async () => {
        throw new DOMException('Clipboard blocked', 'NotAllowedError');
      },
    );
    document.querySelector<HTMLButtonElement>('#copy-code')?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.querySelector('#note')?.textContent).toBe('NotAllowedError: Clipboard blocked');
    expect(document.querySelector('#code')?.textContent).toBe('ABCD-1234');
    expect(document.querySelector('#copy-code span')?.textContent).toBe('Copy');
  });

  it('shows the failure panel when the pairing state cannot be read', async () => {
    await open(() => Promise.reject('socket closed'));

    expect(document.querySelector<HTMLElement>('#failed')?.hidden).toBe(false);
    expect(document.querySelector('#reason')?.textContent).toBe('socket closed');
  });
});

import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeEach } from 'vitest';

const realSetTimeout = globalThis.setTimeout;

configure({ asyncUtilTimeout: 4000 });

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const DESKTOP_WIDTH = 1280;
const PHONE_WIDTH = 375;
const EM = 16;

interface MediaState {
  width: number;
  phone: boolean;
  dark: boolean;
  coarse: boolean;
}

export const media: MediaState = {
  width: DESKTOP_WIDTH,
  get phone(): boolean {
    return this.width < 768;
  },
  set phone(value: boolean) {
    this.width = value ? PHONE_WIDTH : DESKTOP_WIDTH;
  },
  dark: false,
  coarse: false,
};

const widthBounds = (query: string): boolean => {
  const bounds = [...query.matchAll(/\((min|max)-width:\s*([\d.]+)em\)/g)];
  return bounds.every(([, edge, em]) => {
    const limit = Number(em) * EM;
    return edge === 'min' ? media.width >= limit : media.width <= limit;
  });
};

const matches = (query: string): boolean => {
  if (query.includes('-width')) return widthBounds(query);
  if (query.includes('prefers-color-scheme: dark')) return media.dark;
  if (query.includes('pointer: coarse')) return media.coarse;
  return false;
};

Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  writable: true,
  value: (query: string): MediaQueryList =>
    ({
      matches: matches(query),
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList,
});

Object.defineProperty(document, 'fonts', {
  configurable: true,
  value: { addEventListener: () => undefined, removeEventListener: () => undefined },
});

class IntersectionObserverStub extends ResizeObserverStub {
  readonly root = null;
  readonly rootMargin = '';
  readonly scrollMargin = '';
  readonly thresholds = [];
  takeRecords(): [] {
    return [];
  }
}

globalThis.ResizeObserver = ResizeObserverStub;
globalThis.IntersectionObserver = IntersectionObserverStub;
window.HTMLElement.prototype.scrollIntoView = () => undefined;

beforeEach(() => {
  media.width = DESKTOP_WIDTH;
  media.dark = false;
  media.coarse = false;
  localStorage.clear();
  globalThis.indexedDB = new IDBFactory();
  delete window.rumoBridge;
});

afterEach(() => {
  cleanup();
});

// TanStack Query hands an update to React in a timer, which must not outlive the window of the test file.
afterAll(() => new Promise<void>((resolve) => realSetTimeout(resolve, 0)));

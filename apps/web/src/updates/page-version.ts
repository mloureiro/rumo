import { useEffect, useRef, useState } from 'react';

import { currentBridge } from '../bridge/index.js';
import { BUILD_COMMIT } from '../build-info.js';
import { PART_VERSION } from '../version.js';

export const PAGE_CHECK_MS = 60_000;
const ANSWER_MS = 10_000;

interface PageBuild {
  readonly version: string;
  readonly commit: string | null;
}

const parsePageBuild = (value: unknown): PageBuild | null => {
  if (typeof value !== 'object' || value === null) return null;
  const { version, commit } = value as Record<string, unknown>;
  if (typeof version !== 'string' || version === '') return null;
  return { version, commit: typeof commit === 'string' && commit !== '' ? commit : null };
};

// The page carries a short commit and `version.json` the whole one.
const sameCommit = (a: string | null, b: string | null): boolean =>
  a === null || b === null || a.startsWith(b) || b.startsWith(a);

// A server that lacks the file answers with the index page, which does not parse as JSON.
async function servedBuild(): Promise<PageBuild | null> {
  try {
    const answer = await fetch('/version.json', {
      cache: 'no-store',
      signal: AbortSignal.timeout(ANSWER_MS),
    });
    return answer.ok ? parsePageBuild(await answer.json()) : null;
  } catch {
    return null;
  }
}

// The client app and the Android app carry their own page, and the development server builds it as it goes.
const servedByThisServer = (): boolean => !import.meta.env.DEV && currentBridge() === null;

export function useNewPage(installedWeb: string | null | undefined): string | null {
  const [newer, setNewer] = useState<string | null>(null);
  const ask = useRef<() => void>(() => undefined);
  const installed = useRef(installedWeb);

  useEffect(() => {
    if (!servedByThisServer()) return undefined;
    let asking = false;
    let left = false;
    const check = (): void => {
      if (document.visibilityState !== 'visible' || asking) return;
      asking = true;
      void servedBuild().then((served) => {
        asking = false;
        if (left || served === null) return;
        const differs = served.version !== PART_VERSION || !sameCommit(served.commit, BUILD_COMMIT);
        setNewer(differs ? served.version : null);
      });
    };
    let timer = setInterval(check, PAGE_CHECK_MS);
    const shown = (): void => {
      if (document.visibilityState !== 'visible') return;
      clearInterval(timer);
      timer = setInterval(check, PAGE_CHECK_MS);
      check();
    };
    document.addEventListener('visibilitychange', shown);
    ask.current = check;
    return () => {
      left = true;
      ask.current = () => undefined;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, []);

  // The update state already says that the server's page changed, so there is no minute to wait.
  useEffect(() => {
    const before = installed.current;
    installed.current = installedWeb;
    if (before != null && installedWeb != null && before !== installedWeb) ask.current();
  }, [installedWeb]);

  return newer;
}

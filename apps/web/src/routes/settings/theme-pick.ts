import { useEffect, useRef, useState } from 'react';

import { useSaveMarks, type SaveMarks } from '../../components/index.js';
import { settingAt, type SettingsData } from '../../pages/index.js';
import {
  THEME_SETTING,
  readMirror,
  resolveTheme,
  setPendingTheme,
  usePendingTheme,
  type ThemeId,
} from '../../theme/index.js';

export const THEME_MARK = 'theme';
export const SLOW_SAVE_MS = 1_000;
export const THEME_NOT_SAVED = 'Not saved. Your saved theme is back.';

export interface ThemePick {
  readonly marks: SaveMarks;
  readonly shown: ThemeId;
  readonly ready: boolean;
  readonly slow: boolean;
  pick(id: ThemeId): void;
}

export function useThemePick(data: SettingsData | null): ThemePick {
  const marks = useSaveMarks({ toast: true });
  const pending = usePendingTheme();
  const [slow, setSlow] = useState(false);
  const latest = useRef(data);
  const wanted = useRef<ThemeId | null>(null);
  const saved = useRef<ThemeId | null>(null);
  const writing = useRef(false);

  latest.current = data;
  const account =
    data?.settings === undefined ? null : resolveTheme(settingAt(data.settings, THEME_SETTING));
  useEffect(() => {
    if (!writing.current) saved.current = account;
  }, [account]);

  const saving = marks.saving === THEME_MARK;
  useEffect(() => {
    if (!saving) {
      setSlow(false);
      return undefined;
    }
    const timer = setTimeout(() => setSlow(true), SLOW_SAVE_MS);
    return () => clearTimeout(timer);
  }, [saving]);

  const write = async (): Promise<boolean> => {
    await Promise.resolve();
    try {
      while (wanted.current !== null && wanted.current !== saved.current) {
        const next = wanted.current;
        await (latest.current as SettingsData).set(THEME_SETTING, next);
        saved.current = next;
      }
      return true;
    } catch {
      return false;
    } finally {
      writing.current = false;
      setPendingTheme(null);
    }
  };

  const pick = (id: ThemeId): void => {
    if (account === null) return;
    if (!writing.current) saved.current = account;
    setPendingTheme(id);
    wanted.current = id;
    if (writing.current) return;
    writing.current = true;
    void marks.apply(THEME_MARK, write, { failed: THEME_NOT_SAVED });
  };

  return {
    marks,
    shown: pending ?? account ?? readMirror(),
    ready: account !== null,
    slow,
    pick,
  };
}

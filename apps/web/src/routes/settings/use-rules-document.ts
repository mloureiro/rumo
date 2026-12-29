import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { loadFailed, useFailure, useUnsavedEdits } from '../../components/index.js';
import { useDraft } from '../../drafts/index.js';
import {
  isVersionConflict,
  loadDocument,
  saveDocument,
  usePage,
  type DocumentName,
  type LoadedDocument,
  type Page,
} from '../../pages/index.js';

export const CHANGED_ELSEWHERE = 'These rules were changed somewhere else since you opened them.';
export const CONFLICT_TEXT = `${CHANGED_ELSEWHERE} Discard your edits to see the current rules.`;

export interface RulesLoad {
  readonly page: Page | null;
  readonly offered: boolean;
  readonly loaded: LoadedDocument | undefined;
  readonly failed: boolean;
  reload(): Promise<unknown>;
}

export function useRulesLoad(name: DocumentName, feature: string): RulesLoad {
  const page = usePage();
  const offered = page?.features.includes(feature) === true;
  const query = useQuery({
    queryKey: [...(page?.base ?? []), 'rules', name],
    enabled: page !== null && offered,
    gcTime: 0,
    queryFn: async ({ signal }): Promise<LoadedDocument> =>
      page === null ? { version: 0, text: null } : loadDocument(page, name, { signal }),
  });
  return {
    page,
    offered,
    loaded: query.data,
    failed: loadFailed(query),
    reload: () => query.refetch(),
  };
}

export interface RulesCodec<Rule> {
  readonly parse: (text: string | null) => readonly Rule[];
  readonly serialize: (rules: readonly Rule[]) => string;
}

export const isReadable = <Rule>(codec: RulesCodec<Rule>, text: string | null): boolean => {
  try {
    codec.parse(text);
    return true;
  } catch {
    return false;
  }
};

export interface RulesEditor<Rule> {
  readonly rules: readonly Rule[];
  readonly savedRules: readonly Rule[];
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly conflict: boolean;
  readonly error: string | null;
  change(rules: readonly Rule[]): void;
  save(): Promise<void>;
  discard(): Promise<void>;
}

export function useRulesEditor<Rule>(
  name: DocumentName,
  load: RulesLoad & { readonly loaded: LoadedDocument },
  codec: RulesCodec<Rule>,
  onSaved?: () => void,
  noun = 'rules',
): RulesEditor<Rule> {
  const queryClient = useQueryClient();
  const base = load.loaded.text ?? '';
  const saved = codec.parse(load.loaded.text);
  const [draft, setDraft] = useDraft(`rules:${name}`, base);
  const [rules, setRules] = useState<readonly Rule[]>(() => {
    if (draft === '') return saved;
    try {
      return codec.parse(draft);
    } catch {
      return saved;
    }
  });
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const { failure, report, clear } = useFailure();
  const serialized = codec.serialize(rules);
  const dirty = serialized !== codec.serialize(saved);

  const change = (next: readonly Rule[]): void => {
    setRules(next);
    const text = codec.serialize(next);
    setDraft(text === codec.serialize(saved) ? '' : text);
  };

  const save = async (): Promise<void> => {
    if (load.page === null) return;
    setSaving(true);
    clear();
    try {
      await saveDocument(load.page, name, serialized, load.loaded.version);
      setDraft('');
      await queryClient.invalidateQueries({ queryKey: [...load.page.base, 'rules', name] });
      onSaved?.();
    } catch (cause) {
      if (isVersionConflict(cause)) {
        setConflict(true);
        report(CONFLICT_TEXT);
      } else report(`The ${noun} could not be saved.`);
    } finally {
      setSaving(false);
    }
  };

  const discard = async (): Promise<void> => {
    setDraft('');
    setConflict(false);
    clear();
    await load.reload();
    setRules(saved);
  };

  useUnsavedEdits(
    dirty ? name.charAt(0).toUpperCase() + name.slice(1) : null,
    () => void discard(),
  );

  return {
    rules,
    savedRules: saved,
    dirty,
    saving,
    conflict,
    error: failure?.sentence ?? null,
    change,
    save,
    discard,
  };
}

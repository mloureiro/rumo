import { useId, useState, type KeyboardEvent, type RefObject } from 'react';

import { matchSkills, slashTokenAt, type Skill } from '../../tasks/catalog-model.js';

export interface ListedSkill extends Skill {
  readonly from?: string;
}

export interface SkillListState {
  readonly id: string;
  readonly open: boolean;
  readonly matches: readonly ListedSkill[];
  readonly selected: number;
  readonly start: number;
  readonly choose: (skill: ListedSkill) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  readonly typed: (caret: number) => void;
  readonly moved: (caret: number) => void;
}

export function useSkillList(props: {
  readonly value: string;
  readonly skills: readonly ListedSkill[];
  readonly field: RefObject<HTMLTextAreaElement | null>;
  readonly onChange: (value: string) => void;
}): SkillListState {
  const { value, skills, field, onChange } = props;
  const id = useId();
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);

  const token = slashTokenAt(value, caret);
  const matches: readonly ListedSkill[] = token === null ? [] : matchSkills(skills, token.query);
  const open = token !== null && matches.length > 0 && dismissed !== `${token.start}:${value}`;
  const selected = Math.min(active, Math.max(0, matches.length - 1));

  const choose = (skill: ListedSkill): void => {
    if (token === null) return;
    const inserted = `/${skill.name} `;
    const position = token.start + inserted.length;
    onChange(`${value.slice(0, token.start)}${inserted}${value.slice(token.end)}`);
    setCaret(position);
    requestAnimationFrame(() => field.current?.setSelectionRange(position, position));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (!open) return;
    const picked = matches[selected];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : matches.length - 1;
      setActive((selected + step) % matches.length);
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && picked !== undefined) {
      event.preventDefault();
      choose(picked);
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setDismissed(`${token.start}:${value}`);
    }
  };

  return {
    id,
    open,
    matches,
    selected,
    start: token?.start ?? 0,
    choose,
    onKeyDown,
    typed: (next) => {
      setCaret(next);
      setActive(0);
    },
    moved: setCaret,
  };
}

import { Textarea } from '@mantine/core';
import { useId, useLayoutEffect, useState, type ReactNode, type RefObject } from 'react';

import { SkillList, useSkillList, type ListedSkill } from '../components/skill-list/index.js';
import { caretPoint, type CaretPoint } from './caret-point.js';

const LIST_WIDTH = 300;
const LIST_GAP = 4;

export function PromptField(props: {
  readonly field: RefObject<HTMLTextAreaElement | null>;
  readonly value: string;
  readonly skills: readonly ListedSkill[];
  readonly onChange: (value: string) => void;
}): ReactNode {
  const { field, value, skills, onChange } = props;
  const id = useId();
  const list = useSkillList({ value, skills, field, onChange });
  const [point, setPoint] = useState<CaretPoint>({ left: 0, bottom: 0 });
  const { open, start } = list;

  useLayoutEffect(() => {
    if (open && field.current !== null) setPoint(caretPoint(field.current, start));
  }, [open, start, field]);

  return (
    <div>
      <label className="rumo-overline" htmlFor={id}>
        Prompt
      </label>
      <div className="rumo-prompt">
        <Textarea
          id={id}
          ref={field}
          autosize
          minRows={5}
          value={value}
          aria-autocomplete="list"
          aria-controls={open ? list.id : undefined}
          aria-activedescendant={open ? `${list.id}-${list.selected}` : undefined}
          data-mantine-stop-propagation={open ? 'true' : undefined}
          data-autofocus
          onChange={(event) => {
            onChange(event.currentTarget.value);
            list.typed(event.currentTarget.selectionStart);
          }}
          onSelect={(event) => list.moved(event.currentTarget.selectionStart)}
          onKeyDown={list.onKeyDown}
        />
        <SkillList
          list={list}
          floating
          style={{
            top: point.bottom + LIST_GAP,
            left: `clamp(0px, ${point.left}px, calc(100% - ${LIST_WIDTH}px))`,
          }}
        />
      </div>
    </div>
  );
}

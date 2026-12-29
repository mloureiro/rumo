import { Textarea } from '@mantine/core';
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';

import { isSubmitKey } from '../../../components/platform.js';
import { SkillList, useSkillList } from '../../../components/skill-list/index.js';
import type { Skill } from '../../../tasks/catalog-model.js';

const ONE_LINE_MAX_PX = 44;

export function ReplyField(props: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onSubmit: () => void;
  readonly onTall: (tall: boolean) => void;
  readonly placeholder: string;
  readonly title: string | undefined;
  readonly suggestion: string | null;
  readonly skills: readonly Skill[];
  readonly maxHeight: string;
  readonly field: RefObject<HTMLTextAreaElement | null>;
}): ReactNode {
  const { value, onChange, onSubmit, onTall, suggestion, skills, field } = props;
  const list = useSkillList({ value, skills, field, onChange });
  const tallAt = useRef<number | null>(null);

  const ghost = value === '' && suggestion !== null;

  useLayoutEffect(() => {
    const since = tallAt.current;
    const wraps = (field.current?.offsetHeight ?? 0) > ONE_LINE_MAX_PX;
    const shortened = since !== null && value.length < since && !value.includes('\n');
    if (value === '' || shortened) tallAt.current = null;
    else if (since === null && wraps) tallAt.current = value.length;
    onTall(tallAt.current !== null);
  }, [value, onTall, field]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (isSubmitKey(event)) {
      event.preventDefault();
      onSubmit();
      return;
    }
    list.onKeyDown(event);
    if (event.defaultPrevented) return;
    if (event.key === 'Tab' && !event.shiftKey && ghost) {
      event.preventDefault();
      onChange(suggestion);
    }
  };

  return (
    <>
      <SkillList list={list} />
      <Textarea
        ref={field}
        aria-label="Reply"
        title={props.title}
        data-ghost={ghost ? '' : undefined}
        classNames={{ input: 'rumo-reply-input' }}
        styles={{ input: { maxHeight: props.maxHeight } }}
        autosize
        minRows={1}
        value={value}
        placeholder={ghost ? suggestion : props.placeholder}
        onChange={(event) => {
          onChange(event.currentTarget.value);
          list.typed(event.currentTarget.selectionStart);
        }}
        onSelect={(event) => list.moved(event.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
      />
    </>
  );
}

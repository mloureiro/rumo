import { UnstyledButton } from '@mantine/core';
import type { CSSProperties, ReactNode } from 'react';

import './skill-list.css';
import type { SkillListState } from './use-skill-list.js';

export const skillOptionId = (listId: string, index: number): string => `${listId}-${index}`;

export function SkillList(props: {
  readonly list: SkillListState;
  readonly floating?: boolean;
  readonly style?: CSSProperties;
}): ReactNode {
  const { list, floating = false, style } = props;
  if (!list.open) return null;
  return (
    <div
      id={list.id}
      role="listbox"
      aria-label="Skills"
      className="rumo-skill-list"
      data-floating={floating ? '' : undefined}
      style={style}
    >
      {list.matches.map((skill, index) => (
        <UnstyledButton
          key={skill.name}
          id={skillOptionId(list.id, index)}
          role="option"
          aria-selected={index === list.selected}
          tabIndex={-1}
          className="rumo-skill-option"
          title={skill.description ?? undefined}
          ref={(node: HTMLElement | null) => {
            if (index === list.selected) node?.scrollIntoView?.({ block: 'nearest' });
          }}
          onMouseDown={(event) => {
            event.preventDefault();
            list.choose(skill);
          }}
        >
          <span className="rumo-skill-name">/{skill.name}</span>
          {(skill.from ?? skill.description) === null ? null : (
            <span className="rumo-skill-note" data-from={skill.from === undefined ? undefined : ''}>
              {skill.from ?? skill.description}
            </span>
          )}
        </UnstyledButton>
      ))}
    </div>
  );
}

import { Menu } from '@mantine/core';
import { useContext, useState, type HTMLAttributes, type ReactNode, type Ref } from 'react';

import {
  ArrowCounterClockwise,
  ArrowDown,
  ArrowLineDown,
  ArrowLineUp,
  ArrowUp,
  DotsSixVertical,
} from '../../components/icons.js';
import { BOX_LOOKS } from '../board/boxes.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { CardControlsContext, MenuControlsContext } from './move-context.js';
import { bottomBarTop, headerBottom } from './drag-geometry.js';
import { menuOf, type PlaceMove } from './move-menu.js';
import './moving.css';

const ICON = 'var(--rumo-icon-md)';

const PLACE_ICONS: Readonly<Record<PlaceMove, typeof ArrowUp>> = {
  top: ArrowLineUp,
  up: ArrowUp,
  down: ArrowDown,
  bottom: ArrowLineDown,
};

const MARGIN = 8;

const between = () => ({
  top: headerBottom() + MARGIN,
  bottom: window.innerHeight - (bottomBarTop() ?? window.innerHeight) + MARGIN,
  left: MARGIN,
  right: MARGIN,
});

function GripItems(props: { readonly card: BoardCard; readonly onMoved: () => void }): ReactNode {
  const controls = useContext(MenuControlsContext);
  if (controls === null) return null;
  const { card } = props;
  const menu = menuOf(card, controls.planAt(card), controls.boxes);
  const run = (act: () => void): void => {
    props.onMoved();
    act();
  };
  return (
    <>
      <Menu.Label>{menu.head}</Menu.Label>
      {menu.places.map((entry) => {
        const Icon = PLACE_ICONS[entry.move];
        const { plan } = entry;
        return (
          <Menu.Item
            key={entry.move}
            leftSection={<Icon size={ICON} weight="bold" aria-hidden="true" />}
            disabled={plan === null}
            onClick={() => {
              if (plan !== null) run(() => controls.move(card, plan));
            }}
          >
            {entry.label}
            {entry.reason === null ? null : (
              <span className="rumo-grip-reason">{entry.reason}</span>
            )}
          </Menu.Item>
        );
      })}
      {menu.boxes.length === 0 ? null : (
        <>
          {menu.places.length === 0 ? null : <Menu.Divider />}
          <Menu.Label>Move to</Menu.Label>
          {menu.boxes.map(({ box, plan }) => {
            const look = BOX_LOOKS[box];
            const Icon = look.icon;
            return (
              <Menu.Item
                key={box}
                leftSection={<Icon size={ICON} weight={look.weight} aria-hidden="true" />}
                onClick={() => run(() => controls.move(card, plan))}
              >
                {look.label}
              </Menu.Item>
            );
          })}
        </>
      )}
      {menu.reopens ? (
        <Menu.Item
          leftSection={<ArrowCounterClockwise size={ICON} weight="bold" aria-hidden="true" />}
          onClick={() => run(() => controls.reopen(card))}
        >
          Reopen
        </Menu.Item>
      ) : null}
    </>
  );
}

export function MoveGrip(props: {
  readonly card: BoardCard;
  readonly buttonRef?: Ref<HTMLButtonElement>;
  readonly buttonProps?: HTMLAttributes<HTMLButtonElement>;
  readonly className?: string;
  readonly picked?: boolean;
}): ReactNode {
  const { card } = props;
  const controls = useContext(CardControlsContext);
  const [opened, setOpened] = useState(false);
  const [moved, setMoved] = useState(false);
  if (controls === null) return null;
  const room = opened ? between() : MARGIN;
  return (
    <Menu
      position="bottom-end"
      middlewares={{
        flip: { padding: room },
        shift: { crossAxis: true, padding: room },
        size: {
          padding: room,
          apply: ({ availableHeight, elements }) => {
            Object.assign(elements.floating.style, {
              maxHeight: `${availableHeight}px`,
              overflowY: 'auto',
            });
          },
        },
      }}
      width={240}
      withinPortal
      opened={opened}
      returnFocus={!moved}
      onChange={(next) => {
        setOpened(next);
        if (!next) return;
        setMoved(false);
        controls.menuOpened(card);
      }}
    >
      <Menu.Target>
        <button
          {...props.buttonProps}
          ref={props.buttonRef}
          type="button"
          className={props.className === undefined ? 'rumo-grip' : `rumo-grip ${props.className}`}
          aria-label={`Move ${card.title}`}
          aria-pressed={props.picked === true ? true : undefined}
          data-move-focus="grip"
          tabIndex={0}
        >
          <DotsSixVertical size={ICON} weight="bold" aria-hidden="true" />
        </button>
      </Menu.Target>
      <Menu.Dropdown onPointerDown={(event) => event.stopPropagation()}>
        <GripItems card={card} onMoved={() => setMoved(true)} />
      </Menu.Dropdown>
    </Menu>
  );
}

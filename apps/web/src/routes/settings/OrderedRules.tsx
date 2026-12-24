import { DndContext, DragOverlay, useDraggable, useDroppable } from '@dnd-kit/core';
import { ActionIcon, Menu, VisuallyHidden } from '@mantine/core';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { ArrowDown, ArrowUp, DotsSixVertical, DotsThree } from '../../components/icons.js';
import { useListReorder, type LandingSide, type ListReorder } from '../list/index.js';
import { moveRule } from './rules-order.js';

const ICON = 'var(--rumo-icon-md)';
const FOCUS_AFTER_MENU_MS = 50;

export interface RuleOrder {
  readonly grip: ReactNode;
  readonly menu: ReactNode;
  readonly landing: LandingSide | null;
  readonly dragging: boolean;
  readonly rowRef: (node: HTMLElement | null) => void;
}

// dnd-kit's own announcements name a rule by its position key; the reorder hook already says the move.
const SILENT = {
  onDragStart: () => undefined,
  onDragOver: () => undefined,
  onDragEnd: () => undefined,
  onDragCancel: () => undefined,
};

const positionOf = (name: string, position: number, total: number): string =>
  `${name} is ${position} of ${total}.`;

function OrderedRule(props: {
  readonly index: number;
  readonly count: number;
  readonly name: string;
  readonly reorder: ListReorder;
  readonly onMenuMove: (to: number) => void;
  readonly gripRef: (node: HTMLButtonElement | null) => void;
  readonly menuRef: (node: HTMLButtonElement | null) => void;
  readonly children: (order: RuleOrder) => ReactNode;
}): ReactNode {
  const { index, count, name, reorder } = props;
  const uid = String(index);
  const drag = useDraggable({ id: uid });
  const drop = useDroppable({ id: uid });
  const first = index === 0;
  const last = index === count - 1;
  return props.children({
    landing: reorder.landingOf(uid),
    dragging: drag.isDragging,
    rowRef: (node) => {
      drag.setNodeRef(node);
      drop.setNodeRef(node);
    },
    grip: (
      <button
        type="button"
        ref={(node) => {
          drag.setActivatorNodeRef(node);
          props.gripRef(node);
        }}
        className="rumo-rule-grip"
        aria-label={`Reorder ${name}`}
        aria-pressed={reorder.pickedUid === uid}
        onKeyDown={reorder.onKeyDown(uid)}
        onBlur={reorder.onBlur(uid)}
        {...drag.listeners}
      >
        <DotsSixVertical size={ICON} weight="bold" aria-hidden="true" />
      </button>
    ),
    menu: (
      <Menu position="bottom-end" width={220}>
        <Menu.Target>
          <ActionIcon
            ref={props.menuRef}
            variant="subtle"
            color="var(--rumo-text-muted)"
            aria-label={`Actions of ${name}`}
          >
            <DotsThree size={ICON} weight="bold" aria-hidden="true" />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item
            disabled={first}
            leftSection={<ArrowUp size={ICON} weight="bold" aria-hidden="true" />}
            rightSection={first ? <span className="rumo-rule-why">Already first.</span> : null}
            onClick={() => props.onMenuMove(index - 1)}
          >
            Move up
          </Menu.Item>
          <Menu.Item
            disabled={last}
            leftSection={<ArrowDown size={ICON} weight="bold" aria-hidden="true" />}
            rightSection={last ? <span className="rumo-rule-why">Already last.</span> : null}
            onClick={() => props.onMenuMove(index + 1)}
          >
            Move down
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    ),
  });
}

export function OrderedRules<Rule>(props: {
  readonly rules: readonly Rule[];
  readonly nameOf: (rule: Rule, index: number) => string;
  readonly onReorder: (rules: readonly Rule[]) => void;
  readonly children: (rule: Rule, index: number, order: RuleOrder) => ReactNode;
}): ReactNode {
  const { rules, nameOf } = props;
  const grips = useRef(new Array<HTMLButtonElement | null>());
  const menus = useRef(new Array<HTMLButtonElement | null>());
  const follow = useRef<{ readonly at: number; readonly menu: boolean } | null>(null);

  const rows = rules.map((rule, index) => ({
    uid: String(index),
    id: String(index),
    serverId: undefined,
    priority: 'normal' as const,
    title: nameOf(rule, index),
  }));
  const reorder = useListReorder(
    rows,
    (row, anchors) => {
      const from = Number(row.id);
      const before = anchors.beforeId === undefined ? rules.length : Number(anchors.beforeId);
      const to = before > from ? before - 1 : before;
      follow.current = { at: to, menu: false };
      props.onReorder(moveRule(rules, from, to));
    },
    positionOf,
  );

  useEffect(() => {
    const target = follow.current;
    if (target === null) return undefined;
    follow.current = null;
    // A closing menu hands focus back to the button it opened from, one tick later.
    const timer = setTimeout(
      () => (target.menu ? menus : grips).current[target.at]?.focus(),
      FOCUS_AFTER_MENU_MS,
    );
    return () => clearTimeout(timer);
  }, [rules]);

  const lifted = reorder.draggingUid === null ? undefined : rows[Number(reorder.draggingUid)];
  return (
    <DndContext {...reorder.dndProps} accessibility={{ announcements: SILENT }}>
      {rules.map((rule, index) => (
        <OrderedRule
          key={index}
          index={index}
          count={rules.length}
          name={nameOf(rule, index)}
          reorder={reorder}
          gripRef={(node) => {
            grips.current[index] = node;
          }}
          menuRef={(node) => {
            menus.current[index] = node;
          }}
          onMenuMove={(to) => {
            reorder.move(index, to);
            follow.current = { at: to, menu: true };
          }}
        >
          {(order) => props.children(rule, index, order)}
        </OrderedRule>
      ))}
      {createPortal(
        <DragOverlay dropAnimation={null}>
          {lifted === undefined ? null : <div className="rumo-rule-lifted">{lifted.title}</div>}
        </DragOverlay>,
        document.body,
      )}
      <VisuallyHidden aria-live="polite">{reorder.said}</VisuallyHidden>
    </DndContext>
  );
}

import { Button, Menu } from '@mantine/core';
import { useState, type MouseEvent, type ReactNode } from 'react';

import { DotsThree } from '../../../components/icons.js';
import { TakeBackDialog } from '../../../components/index.js';
import { submitKeys } from '../../../components/platform.js';
import type { ComposerActionId, ComposerLayout } from './composer-layout.js';

export interface ComposerAction {
  readonly label: string;
  readonly icon: ReactNode;
  readonly disabled: boolean;
  readonly title?: string;
  readonly run: () => void;
}

export type ComposerActionSpecs = Readonly<Record<ComposerActionId, ComposerAction>>;

const DANGER: readonly ComposerActionId[] = ['discard', 'takeBack'];

export function ComposerActions(props: {
  readonly layout: ComposerLayout;
  readonly specs: ComposerActionSpecs;
  readonly machine: string | null;
  readonly phone: boolean;
  readonly onPress: () => void;
  readonly onActivate: (event: MouseEvent) => void;
}): ReactNode {
  const { layout, specs, phone } = props;
  const [takingBack, setTakingBack] = useState(false);
  const [modifier, enter] = submitKeys();
  const hinted = !phone && !layout.offered.includes('takeBack');
  const press = (id: ComposerActionId): void => {
    if (id === 'takeBack') setTakingBack(true);
    else specs[id].run();
  };

  const button = (id: ComposerActionId): ReactNode => {
    const spec = specs[id];
    const filled = id === layout.primary;
    const tone = DANGER.includes(id)
      ? ({ variant: 'subtle', color: 'var(--rumo-danger)' } as const)
      : filled
        ? ({ variant: 'filled', className: 'rumo-task-primary' } as const)
        : ({ variant: 'default' } as const);
    return (
      <Button
        key={id}
        {...tone}
        leftSection={spec.icon}
        rightSection={
          filled && id === layout.sender && hinted ? (
            <kbd className="rumo-composer-key" aria-hidden="true">
              {modifier}
              {enter}
            </kbd>
          ) : undefined
        }
        disabled={spec.disabled}
        title={spec.title}
        onPointerDown={props.onPress}
        onClickCapture={props.onActivate}
        onClick={() => press(id)}
      >
        {spec.label}
      </Button>
    );
  };

  return (
    <>
      {layout.menu.length === 0 ? null : (
        <Menu position="top-start" withinPortal>
          <Menu.Target>
            <Button
              variant="default"
              className="rumo-composer-more"
              aria-label="More"
              onPointerDown={props.onPress}
              onClickCapture={props.onActivate}
            >
              <DotsThree size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            {layout.menu.map((id) => (
              <Menu.Item
                key={id}
                leftSection={specs[id].icon}
                {...(DANGER.includes(id) ? { color: 'var(--rumo-danger)' } : {})}
                disabled={specs[id].disabled}
                onClickCapture={props.onActivate}
                onClick={() => press(id)}
              >
                {specs[id].label}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      )}
      {layout.start.map(button)}
      {layout.end.map(button)}
      <TakeBackDialog
        opened={takingBack}
        machine={props.machine}
        onClose={() => setTakingBack(false)}
        onConfirm={() => {
          setTakingBack(false);
          specs.takeBack.run();
        }}
      />
    </>
  );
}

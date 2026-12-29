import { Button, type ButtonProps } from '@mantine/core';
import { useState, type MouseEvent, type ReactNode } from 'react';

import { TakeBackDialog } from '../../../components/index.js';
import { submitKeys } from '../../../components/platform.js';
import type { ComposerActionId, ComposerLayout } from './composer-layout.js';

export interface ComposerAction {
  readonly label: string;
  readonly icon: ReactNode | null;
  readonly disabled: boolean;
  readonly title?: string;
  readonly run: () => void;
}

export type ComposerActionSpecs = Readonly<Record<ComposerActionId, ComposerAction>>;

type Tone = Pick<ButtonProps, 'variant' | 'color' | 'className'>;

const TONES: Readonly<Partial<Record<ComposerActionId, Tone>>> = {
  discard: { variant: 'subtle', color: 'var(--rumo-danger)' },
  takeBack: { variant: 'default', className: 'rumo-task-danger-button' },
  dismiss: { variant: 'subtle', color: 'var(--rumo-text-strong)' },
};
const PRIMARY: Tone = { variant: 'filled', className: 'rumo-task-primary' };

export function ComposerActions(props: {
  readonly layout: ComposerLayout;
  readonly specs: ComposerActionSpecs;
  readonly machine: string | null;
  readonly phone: boolean;
  readonly silentId: string | undefined;
  readonly onPress: () => void;
  readonly onActivate: (event: MouseEvent) => void;
}): ReactNode {
  const { layout, specs, phone } = props;
  const [takingBack, setTakingBack] = useState(false);
  const [modifier, enter] = submitKeys();
  const hinted = !phone;
  const waits = (id: ComposerActionId): boolean => props.silentId !== undefined && id !== 'start';
  const press = (id: ComposerActionId): void => {
    if (id === 'takeBack') setTakingBack(true);
    else specs[id].run();
  };

  const button = (id: ComposerActionId): ReactNode => {
    const spec = specs[id];
    const filled = id === layout.primary;
    const tone = TONES[id] ?? (filled ? PRIMARY : { variant: 'default' });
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
        disabled={spec.disabled || waits(id)}
        aria-describedby={waits(id) ? props.silentId : undefined}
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

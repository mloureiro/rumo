import type { ModalProps } from '@mantine/core';
import type { ReactNode } from 'react';

import './dialog-frame.css';
import { usePhone } from './layout-tier.js';
import { useViewportInset } from './viewport-inset.js';

export function useDialogFrame(size: number): Partial<ModalProps> {
  const phone = usePhone();
  return {
    size,
    fullScreen: phone,
    withCloseButton: false,
    classNames: { content: 'rumo-dialog', title: 'rumo-dialog-title' },
  };
}

export function DialogBody(props: { readonly children: ReactNode }): ReactNode {
  return <div className="rumo-dialog-body">{props.children}</div>;
}

export function DialogFoot(props: {
  readonly notes?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const phone = usePhone();
  const { bottom: keyboard } = useViewportInset();
  return (
    <div
      className="rumo-dialog-foot"
      style={phone && keyboard > 0 ? { bottom: keyboard, marginBottom: keyboard } : undefined}
    >
      {props.notes}
      <div className="rumo-dialog-actions">{props.children}</div>
    </div>
  );
}

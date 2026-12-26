import { Modal } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { CheckCircle } from '../../components/icons.js';
import { useConfirmSheet } from '../../components/ConfirmDialog.js';
import { usePhone } from '../../components/index.js';
import { IssueMachineForm, type IssuedToken, type IssueRequest } from '../../machines/index.js';

const ICON = 'var(--rumo-icon-md)';

export function IssueMachineDialog(props: {
  readonly request: IssueRequest | null;
  readonly issue: (name: string) => Promise<string>;
  readonly onClose: () => void;
}): ReactNode {
  const { request, issue } = props;
  const phone = usePhone();
  const [shown, setShown] = useState<IssuedToken | null>(null);
  const sheet = phone && request !== null && (request.kind === 'add' || shown !== null);
  const confirmSheet = useConfirmSheet();
  const asking = request?.kind === 'reissue' && shown === null;
  const close = (): void => {
    setShown(null);
    props.onClose();
  };
  return (
    <Modal
      opened={request !== null}
      onClose={close}
      {...(sheet
        ? { fullScreen: true, withCloseButton: false }
        : {
            title:
              shown === null ? (
                request?.kind === 'reissue' ? (
                  `Reissue token for ${request.name}?`
                ) : (
                  'Add machine'
                )
              ) : (
                <span className="rumo-token-title">
                  <CheckCircle size={ICON} weight="fill" aria-hidden="true" />
                  {request?.kind === 'add'
                    ? `${shown.name} is added`
                    : `New token for ${shown.name}`}
                </span>
              ),
          })}
      classNames={
        sheet
          ? { content: 'rumo-sheet', body: 'rumo-sheet-body' }
          : asking
            ? (confirmSheet.classNames ?? {})
            : {}
      }
      centered={!(asking && confirmSheet.centered === false)}
      size="lg"
    >
      {request === null ? null : (
        <IssueMachineForm
          request={request}
          issue={issue}
          onClose={close}
          shown={shown}
          onShown={setShown}
          layout={sheet ? 'sheet' : 'dialog'}
        />
      )}
    </Modal>
  );
}

import { Modal } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { useDialogFrame } from '../../components/DialogFrame.js';
import { CheckCircle } from '../../components/icons.js';
import { IssueMachineForm, type IssuedToken, type IssueRequest } from '../../machines/index.js';
import { ReissueNotes } from './ReissueNotes.js';

const ICON = 'var(--rumo-icon-md)';
const WIDTH = 520;

const askTitle = (request: IssueRequest): string =>
  request.kind === 'reissue' ? `Reissue token for ${request.name}?` : 'Add machine';

const shownTitle = (request: IssueRequest, name: string): string =>
  request.kind === 'add' ? `${name} is added` : `New token for ${name}`;

export function IssueMachineDialog(props: {
  readonly request: IssueRequest | null;
  readonly grant?: boolean;
  readonly issue: (name: string) => Promise<string>;
  readonly onClose: () => void;
}): ReactNode {
  const { request, issue, grant = false } = props;
  const [shown, setShown] = useState<IssuedToken | null>(null);
  const frame = useDialogFrame(WIDTH);
  const close = (): void => {
    setShown(null);
    props.onClose();
  };
  return (
    <Modal
      opened={request !== null}
      onClose={close}
      title={
        request === null ? null : shown === null ? (
          askTitle(request)
        ) : (
          <span className="rumo-token-title">
            <CheckCircle size={ICON} weight="fill" aria-hidden="true" />
            {shownTitle(request, shown.name)}
          </span>
        )
      }
      {...frame}
      withCloseButton={request?.kind === 'add' && shown === null}
    >
      {request === null ? null : (
        <IssueMachineForm
          request={request}
          issue={issue}
          onClose={close}
          shown={shown}
          onShown={setShown}
          layout="dialog"
          notes={
            request.kind === 'reissue' ? <ReissueNotes name={request.name} grant={grant} /> : null
          }
        />
      )}
    </Modal>
  );
}

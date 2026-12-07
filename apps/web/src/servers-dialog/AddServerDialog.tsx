import { Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';

import { Plugs, Plus, WarningCircle } from '../components/icons.js';
import { usePhone } from '../components/layout-tier.js';
import { ADDRESS_PROBLEM_MESSAGES, BLANK_NAME_MESSAGE, useServers } from '../servers/index.js';
import './servers-dialog.css';
import { testAddress } from './test-address.js';

const ICON = 'var(--rumo-icon-md)';

type Notice =
  | { readonly tone: 'problem'; readonly field: 'name' | 'address' | null; readonly text: string }
  | { readonly tone: 'result'; readonly text: string };

function ProblemText(props: { readonly text: string }): ReactNode {
  return (
    <>
      <WarningCircle size={ICON} weight="fill" aria-hidden="true" />
      {props.text}
    </>
  );
}

const PROBLEM_LINE = { role: 'alert', className: 'rumo-servers-problem' } as const;

export function AddServerDialog(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly onAdded: () => void;
}): ReactNode {
  const { opened, onClose, onAdded } = props;
  const { addServer, transportContext } = useServers();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [adding, setAdding] = useState(false);
  const [testing, setTesting] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const addressField = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const backdropPress = useRef(false);
  const phone = usePhone();

  useEffect(() => {
    if (!opened) return;
    generation.current += 1;
    setName('');
    setAddress('');
    setNotice(null);
    setAdding(false);
    setTesting(false);
  }, [opened]);

  const close = (): void => {
    generation.current += 1;
    onClose();
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (adding) return;
    if (name.trim() === '') {
      setNotice({ tone: 'problem', field: 'name', text: BLANK_NAME_MESSAGE });
      nameField.current?.focus();
      return;
    }
    const attempt = generation.current;
    setAdding(true);
    setNotice(null);
    void addServer({ name, address }).then(
      (added) => {
        if (attempt !== generation.current) return;
        setAdding(false);
        if (added.ok) {
          setName('');
          setAddress('');
          setNotice(null);
          onAdded();
          onClose();
          return;
        }
        setNotice({
          tone: 'problem',
          field: 'address',
          text: ADDRESS_PROBLEM_MESSAGES[added.problem],
        });
        addressField.current?.focus();
      },
      (cause: unknown) => {
        if (attempt !== generation.current) return;
        setAdding(false);
        setNotice({
          tone: 'problem',
          field: null,
          text:
            cause instanceof Error && cause.message !== ''
              ? cause.message
              : 'The server was not added.',
        });
      },
    );
  };

  const test = (): void => {
    const attempt = generation.current;
    setTesting(true);
    setNotice(null);
    void testAddress(address, transportContext).then((outcome) => {
      if (attempt !== generation.current) return;
      setTesting(false);
      if (outcome.kind === 'invalid') {
        setNotice({ tone: 'problem', field: 'address', text: outcome.message });
        addressField.current?.focus();
      } else {
        setNotice({ tone: 'result', text: outcome.message });
      }
    });
  };

  const problemOf = (field: 'name' | 'address'): ReactNode =>
    notice?.tone === 'problem' && notice.field === field ? (
      <ProblemText text={notice.text} />
    ) : null;

  const pressedBackdrop = (event: MouseEvent): void => {
    backdropPress.current = event.target === event.currentTarget;
  };
  const releasedBackdrop = (event: MouseEvent): void => {
    const pressed = backdropPress.current;
    backdropPress.current = false;
    if (pressed && event.target === event.currentTarget) close();
  };

  return (
    <Modal
      opened={opened}
      onClose={close}
      title="Add server"
      fullScreen={phone}
      className="rumo-servers-form"
      closeOnClickOutside={false}
      overlayProps={{ onMouseDown: pressedBackdrop, onClick: releasedBackdrop }}
      trapFocus
    >
      <form onSubmit={submit} noValidate>
        <Stack>
          <TextInput
            ref={nameField}
            label="Name"
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            error={problemOf('name')}
            errorProps={PROBLEM_LINE}
            data-autofocus
            autoComplete="off"
          />
          <TextInput
            ref={addressField}
            label="Address"
            value={address}
            onChange={(event) => setAddress(event.currentTarget.value)}
            error={problemOf('address')}
            errorProps={PROBLEM_LINE}
            autoComplete="off"
            inputMode="url"
          />
          {notice?.tone === 'problem' && notice.field === null ? (
            <p {...PROBLEM_LINE}>
              <ProblemText text={notice.text} />
            </p>
          ) : null}
          {notice?.tone === 'result' ? (
            <Text role="status" size="sm">
              {notice.text}
            </Text>
          ) : null}
          <Group justify="flex-end">
            <Button variant="subtle" color="var(--rumo-text)" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="default"
              onClick={test}
              disabled={testing}
              aria-label="Test"
              leftSection={<Plugs size={ICON} weight="bold" aria-hidden="true" />}
            >
              {testing ? 'Testing…' : 'Test'}
            </Button>
            <Button
              type="submit"
              loading={adding}
              leftSection={<Plus size={ICON} weight="bold" aria-hidden="true" />}
            >
              Add server
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

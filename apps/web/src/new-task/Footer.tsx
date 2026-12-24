import { Button } from '@mantine/core';
import type { ReactNode } from 'react';

import { FormFailure } from '../components/FormFailure.js';
import { Plus } from '../components/icons.js';
import { submitKeys } from '../components/platform.js';

const DRAFT_NOTE = 'Unsent text is kept as a draft on this device.';

function CreateKeys(): ReactNode {
  const [modifier, enter] = submitKeys();
  return (
    <span className="rumo-new-task-keys" aria-hidden="true">
      <kbd>{modifier}</kbd>
      <kbd>{enter}</kbd>
    </span>
  );
}

export function Footer(props: {
  readonly phone: boolean;
  readonly canCreate: boolean;
  readonly submitting: boolean;
  readonly failure: string | null;
  readonly onCancel: () => void;
}): ReactNode {
  const { phone, failure } = props;
  const note = <span className="rumo-new-task-note">{DRAFT_NOTE}</span>;
  const create = (
    <Button
      type="submit"
      disabled={!props.canCreate}
      loading={props.submitting}
      fullWidth={phone}
      leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
      rightSection={phone ? undefined : <CreateKeys />}
    >
      Create task
    </Button>
  );
  return (
    <div className="rumo-new-task-foot">
      {phone ? (
        <>
          {create}
          <FormFailure reason={failure} />
          {note}
        </>
      ) : (
        <>
          {note}
          <div className="rumo-new-task-actions">
            <Button variant="subtle" color="var(--rumo-text)" onClick={props.onCancel}>
              Cancel
            </Button>
            {create}
          </div>
          <FormFailure reason={failure} />
        </>
      )}
    </div>
  );
}

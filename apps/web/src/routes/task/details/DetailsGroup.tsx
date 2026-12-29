import { useId, useState, type ReactNode } from 'react';

import { CaretDown } from '../../../components/icons.js';
import { deviceStore } from '../../../storage/index.js';

export const CLOSED_GROUPS_KEY = 'task-details-closed';

const closedGroups = (): readonly string[] =>
  (deviceStore().get(CLOSED_GROUPS_KEY) ?? '').split('|').filter((name) => name !== '');

function useOpen(name: string): readonly [boolean, () => void] {
  const [open, setOpen] = useState(() => !closedGroups().includes(name));
  return [
    open,
    () => {
      const others = closedGroups().filter((closed) => closed !== name);
      deviceStore().set(CLOSED_GROUPS_KEY, (open ? [...others, name] : others).join('|'));
      setOpen(!open);
    },
  ];
}

export function DetailsGroup(props: {
  readonly name: string;
  readonly note?: ReactNode;
  readonly region?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const { name, note, region = true, children } = props;
  const [open, toggle] = useOpen(name);
  const bodyId = useId();
  return (
    <section className="rumo-details-group" aria-label={region ? name : undefined}>
      <div className="rumo-details-head">
        <h2 className="rumo-overline" data-size="md">
          <button
            type="button"
            className="rumo-details-toggle"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={toggle}
          >
            <CaretDown size="13px" weight="bold" aria-hidden="true" />
            {name}
          </button>
        </h2>
        {note === undefined ? null : <span className="rumo-details-head-note">{note}</span>}
      </div>
      <div id={bodyId} className="rumo-details-body" hidden={!open}>
        {children}
      </div>
    </section>
  );
}

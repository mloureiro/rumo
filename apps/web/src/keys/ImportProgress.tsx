import { Progress } from '@mantine/core';
import { useEffect, useState, type ReactNode } from 'react';

import { progressLine, progressPercent, type ImportProgressReport } from './import-progress.js';
import './import-progress.css';

const SHOWN_AFTER_MS = 1000;

export function ImportProgress(props: {
  readonly progress: ImportProgressReport | null;
  readonly note?: string;
}): ReactNode {
  const running = props.progress !== null;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setShown(true), SHOWN_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setShown(false);
    };
  }, [running]);
  if (props.progress === null || !shown) return null;
  return (
    <div className="rumo-import-progress">
      <p className="rumo-import-progress-line" role="status">
        {progressLine(props.progress)}
      </p>
      <Progress
        className="rumo-import-progress-bar"
        value={progressPercent(props.progress)}
        size="sm"
        radius="xl"
        color="var(--rumo-accent)"
        transitionDuration={0}
        aria-label="Import progress"
      />
      {props.note === undefined ? null : <p className="rumo-import-progress-note">{props.note}</p>}
    </div>
  );
}

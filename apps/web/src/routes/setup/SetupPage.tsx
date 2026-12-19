import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { usePageTitle } from '../../components/index.js';
import { useSetupSkip, useSetupState } from '../../setup/index.js';
import { useTaskListOwner } from '../../tasks/task-list.js';
import { SetupGuide } from './SetupGuide.js';

export function SetupPage(): ReactNode {
  usePageTitle('Set up');
  useTaskListOwner();
  const state = useSetupState();
  const { skip } = useSetupSkip();
  const navigate = useNavigate();
  const leave = (): void => void navigate('/');
  if (state === null) return null;
  return (
    <SetupGuide
      state={state}
      titleOrder={1}
      onSkip={() => {
        skip();
        leave();
      }}
      onLeave={leave}
    />
  );
}

export { CONTINUE_SETUP, SetupPointer } from './SetupPointer.js';
export { SAY_HI_PROMPT, SAY_HI_TITLE } from './say-hi.js';
export { SETUP_HREF } from './setup-href.js';
export { useSetupSkip } from './setup-skip.js';
export type { SetupSkip } from './setup-skip.js';
export {
  boardWaitsForSetup,
  hasTaskBeyondGuide,
  missingText,
  setupProjectOf,
  setupState,
  STEP_ORDER,
} from './setup-model.js';
export type {
  SetupFacts,
  SetupMachine,
  SetupProject,
  SetupRequest,
  SetupState,
  SetupTask,
  StepKey,
  StepState,
} from './setup-model.js';
export { useSetupAvailable, useSetupState } from './use-setup-state.js';

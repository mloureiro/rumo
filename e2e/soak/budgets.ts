export const BUDGETS = {
  idleRequestsPerMinute: 40,
  agentRequestsPerMinute: 90,
  idleApiCpuPercent: 5,
  agentApiCpuPercent: 5,
  browserRequestsPerChange: 4,
  workerRequestsPerChange: 10,
  cardMoveMs: 1_700,
  slowListCardMoveMs: 2_000,
  dialogStaysOpenMs: 45_000,
} as const;

export const BUDGETS = {
  idleRequestsPerMinute: 60,
  agentRequestsPerMinute: 150,
  idleApiCpuPercent: 10,
  agentApiCpuPercent: 10,
  browserRequestsPerChange: 4,
  cardMoveMs: 2_000,
  slowListCardMoveMs: 2_000,
  dialogStaysOpenMs: 45_000,
} as const;

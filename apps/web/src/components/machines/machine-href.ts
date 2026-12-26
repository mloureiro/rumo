export const MACHINES_BASE = '/settings/machines';

export const machineHref = (name: string): string => `${MACHINES_BASE}/${encodeURIComponent(name)}`;

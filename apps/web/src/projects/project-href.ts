export const PROJECTS_BASE = '/settings/projects';

export const projectPageHref = (id: string): string => `${PROJECTS_BASE}/${encodeURIComponent(id)}`;

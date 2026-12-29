export const homePath = (path: string): string =>
  path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');

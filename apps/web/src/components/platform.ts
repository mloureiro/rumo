interface PlatformSource {
  readonly platform?: string;
  readonly userAgentData?: { readonly platform?: string };
}

const APPLE = /mac|iphone|ipad|ipod/i;

export function isApplePlatform(source: PlatformSource = navigator): boolean {
  const reported = source.userAgentData?.platform;
  const platform = reported === undefined || reported === '' ? (source.platform ?? '') : reported;
  return APPLE.test(platform);
}

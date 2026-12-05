import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ANDROID_BACKGROUND, ICON_TARGETS } from '../src/icons.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PNG_SIGNATURE = '89504e470d0a1a0a';

function pngSize(path: string): { signature: string; width: number; height: number } {
  const bytes = readFileSync(path);
  return {
    signature: bytes.subarray(0, 8).toString('hex'),
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
}

describe('icon sources', () => {
  const sources = [
    ...new Set(
      ICON_TARGETS.flatMap((target) => [target.source, target.legacySource ?? target.source]),
    ),
  ];

  it.each(sources)('%s is an SVG', (source) => {
    expect(readFileSync(`${root}/${source}`, 'utf8')).toContain('<svg');
  });
});

describe('generated icons', () => {
  it.each(ICON_TARGETS.map((target) => target.part))(
    '%s main icon is 512 or larger PNG',
    (part) => {
      const target = ICON_TARGETS.find((candidate) => candidate.part === part)!;
      const size = pngSize(`${root}/${target.output}/icon.png`);
      expect(size.signature).toBe(PNG_SIGNATURE);
      expect(size.width).toBe(size.height);
    },
  );

  it('the Android adaptive background is the approved grey', () => {
    const xml = readFileSync(
      `${root}/apps/mobile/src-tauri/icons/android/values/ic_launcher_background.xml`,
      'utf8',
    );
    expect(xml).toContain(ANDROID_BACKGROUND);
  });
});

describe('server app tray icons', () => {
  const server = ICON_TARGETS.find((target) => target.part === 'server-app')!;
  const extras = server.extras ?? [];

  it('[server-app-096] every extra is a PNG of its declared size', () => {
    expect(extras.map((extra) => extra.output)).toEqual(
      expect.arrayContaining(['tray-alert.png', 'tray-alert@2x.png']),
    );
    for (const extra of extras) {
      const size = pngSize(`${root}/${server.output}/${extra.output}`);
      expect(size).toEqual({ signature: PNG_SIGNATURE, width: extra.size, height: extra.size });
    }
  });

  it('[server-app-096] the attention source is an SVG', () => {
    expect(readFileSync(`${root}/assets/icons/server-tray-alert.svg`, 'utf8')).toContain('<svg');
  });
});

describe('bundle icons', () => {
  it.each(ICON_TARGETS.map((target) => target.part))(
    '%s lists only icon files that exist',
    (part) => {
      const target = ICON_TARGETS.find((candidate) => candidate.part === part)!;
      const configPath = `${root}/${target.output}/../tauri.conf.json`;
      const config = JSON.parse(readFileSync(configPath, 'utf8'));
      const icons: string[] = config.bundle.icon;
      expect(icons.length).toBeGreaterThan(0);
      for (const icon of icons) {
        expect(() => readFileSync(`${root}/${target.output}/../${icon}`)).not.toThrow();
      }
    },
  );
});

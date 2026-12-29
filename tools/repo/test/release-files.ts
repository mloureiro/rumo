import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export function fakeMinisign(): { bin: string; calls: string } {
  const bin = mkdtempSync(path.join(tmpdir(), 'fake-minisign-'));
  const calls = path.join(bin, 'calls');
  const script = path.join(bin, 'minisign');
  writeFileSync(
    script,
    `#!/bin/sh
echo "$*" >> "${calls}"
if [ "$1" = "-S" ]; then
  read -r password
  echo "stdin $password" >> "${calls}"
  while [ "$1" != "-m" ]; do shift; done
  echo signature > "$2.minisig"
fi
`,
  );
  chmodSync(script, 0o755);
  return { bin, calls };
}

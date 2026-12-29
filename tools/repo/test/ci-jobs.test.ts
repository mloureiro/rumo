import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');

function jobBlock(name: string): string {
  const start = ci.indexOf(`\n  ${name}:\n`);
  expect(start).toBeGreaterThan(-1);
  const rest = ci.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[\w-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

describe('CI jobs', () => {
  it('[repo-006] every push runs format, lint, typecheck and tests for the whole workspace', () => {
    expect(ci).toMatch(/^on:\n {2}push:\n/m);
    const job = jobBlock('check');
    const steps = ['format:check', 'lint', 'typecheck', 'test'].map((script) =>
      job.indexOf(`- run: pnpm ${script}\n`),
    );
    expect(steps.every((at) => at > -1)).toBe(true);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
  });

  it('[repo-006] the install-alone job also typechecks and tests each part', () => {
    const job = jobBlock('install-alone');
    expect(job).toContain('run typecheck');
    expect(job).toMatch(/--filter "@rumo\/\$\{\{ matrix\.package \}\}" test/);
  });

  it.each(['client-app-macos', 'server-app-macos'])('[repo-006] %s builds on macOS', (name) => {
    const job = jobBlock(name);
    expect(job).toContain('runs-on: macos-latest');
    expect(job).toContain('shell:check');
    expect(job).toContain('dtolnay/rust-toolchain@stable');
  });

  it('[repo-006] the server app tests run in its macOS job', () => {
    expect(jobBlock('server-app-macos')).toContain('run: pnpm --filter @rumo/server-app test');
  });

  it('[repo-006] the web phone suite runs in its own job on Chromium and WebKit', () => {
    const job = jobBlock('web-phone');
    expect(job).toContain('needs.changes.outputs.web_phone');
    expect(job).toContain('run: pnpm --filter @rumo/web run phone');
    expect(job).toMatch(/playwright install[^\n]* chromium webkit/);
  });

  it('[repo-022] the soak run has its own job, with a longer window on schedule and manual runs', () => {
    const job = jobBlock('soak');
    expect(job).toContain("if: needs.changes.outputs.soak == 'true'");
    expect(job).toContain('run: pnpm --filter @rumo/e2e e2e:soak');
    expect(job).toMatch(/SOAK_WINDOW_S: .*schedule.*workflow_dispatch.*'300' \|\| '120'/);
    expect(ci).toContain('soak: ${{ steps.plan.outputs.soak }}');
  });
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const installer = fileURLToPath(new URL('../install.sh', import.meta.url));

// Run the shell installer offline in a disposable home. Never clone a repo,
// invoke sudo, or rely on an existing avc in the developer's PATH.
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'avc install '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const bin = path.join(home, 'bin');
  const tmp = path.join(home, 'tmp');
  fs.mkdirSync(bin);
  fs.mkdirSync(tmp);
  function script(name, body) {
    fs.writeFileSync(path.join(bin, name), '#!/bin/bash\nset -eu\n' + body + '\n', { mode: 0o755 });
  }
  script('sudo', 'exit 99');
  script('avc', 'echo stale >> "$HOME/stale"');
  script('git', `
    case "$1" in
      clone) mkdir -p "\${!#}" ;;
      rev-parse) echo local ;;
      *) exit 98 ;;
    esac`);
  script('go', `
    case "$1" in
      version) echo "go version go1.25.6 linux/amd64" ;;
      build) cp "$HOME/bin/built" avc ;;
      *) exit 97 ;;
    esac`);
  script('built', `
    echo "$*" >> "$HOME/calls"
    if [[ "$1" == --version ]]; then echo local; else exit "$SKILL_EXIT"; fi`);
  return {
    home, script,
    run(code = 0) {
      const result = spawnSync('/bin/bash', [installer], {
        cwd: home, encoding: 'utf8',
        env: { HOME: home, TMPDIR: tmp, PATH: bin + ':/usr/bin:/bin',
          AVC_INSTALL_DIR: 'new bin', SKILL_EXIT: String(code) },
      });
      assert.deepEqual(fs.readdirSync(tmp), []);
      assert.equal(result.status, code, result.stdout + result.stderr);
      assert.ok(fs.existsSync(path.join(home, 'new bin', 'avc')));
      assert.ok(!fs.existsSync(path.join(home, 'stale')));
      return fs.readFileSync(path.join(home, 'calls'), 'utf8').trim().split('\n');
    },
  };
}

test('installer uses the new binary for verification and default skill installation', { skip: process.platform === 'win32' }, t => {
  const f = fixture(t);
  assert.deepEqual(f.run(), ['--version', 'install-skill claude codex']);
});

test('installer forwards detected agents and reports skill installation failure', { skip: process.platform === 'win32' }, t => {
  const f = fixture(t);
  f.script('codex', 'exit 96');
  fs.mkdirSync(path.join(f.home, '.gemini'));
  assert.deepEqual(f.run(1), ['--version', 'install-skill codex gemini']);
});

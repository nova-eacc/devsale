import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { FEE_RECIPIENT } from './devsale/program.ts';

const PLACEHOLDER = 'FeeRecipientPLACEHoLDER11111111111111111111';

test('a build without the test feature refuses the placeholder FEE_RECIPIENT', () => {
  const r = spawnSync('cargo', ['check', '--quiet', '-p', 'devsale', '--lib'], { encoding: 'utf8' });
  if (FEE_RECIPIENT.toBase58() === PLACEHOLDER) {
    assert.notEqual(r.status, 0, 'cargo check succeeded with the placeholder');
    assert.match(r.stderr, /FEE_RECIPIENT is still the placeholder/);
  } else {
    assert.equal(r.status, 0, r.stderr);
  }
});

const {mkdtempSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join, resolve} = require('node:path');
const {execFileSync} = require('node:child_process');
const root = resolve(__dirname, '..');
const out = mkdtempSync(join(tmpdir(), 'mentra-pocket-test-'));
try {
  execFileSync('javac', ['-d', out, join(root, 'plugins/pocket-capture/android/PocketPolicy.java'), join(root, 'tests/pocket-native/PocketPolicyTest.java')], {stdio:'inherit'});
  execFileSync('java', ['-cp', out, 'PocketPolicyTest'], {stdio:'inherit'});
} finally { rmSync(out, {recursive:true, force:true}); }

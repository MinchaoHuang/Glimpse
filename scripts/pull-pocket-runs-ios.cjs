// Copies the iOS app's Documents/pocket-runs logs into ./pocket-runs (macOS with Xcode).
// Uses the one iPhone connected by cable or network; set IOS_DEVICE (name or UDID) when several are.
const {copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join, resolve} = require('node:path');
const {execFileSync} = require('node:child_process');
const root = resolve(__dirname, '..');
const bundleId = require('../app.json').expo.ios.bundleIdentifier;
const work = mkdtempSync(join(tmpdir(), 'mentra-pocket-runs-'));
try {
  let device = process.env.IOS_DEVICE;
  if (!device) {
    execFileSync('xcrun', ['devicectl', 'list', 'devices', '--json-output', join(work, 'devices.json')], {stdio: 'ignore'});
    const connected = JSON.parse(readFileSync(join(work, 'devices.json'), 'utf8')).result.devices
      .filter((d) => d.hardwareProperties?.platform === 'iOS' && d.connectionProperties?.tunnelState === 'connected');
    if (connected.length !== 1) {
      console.error(connected.length ? `Several iPhones connected (${connected.map((d) => d.deviceProperties.name).join(', ')}); set IOS_DEVICE.`
        : 'No iPhone connected. Plug it in, unlock it, and try again.');
      process.exit(1);
    }
    device = connected[0].hardwareProperties.udid;
  }
  const copied = join(work, 'copied');
  execFileSync('xcrun', ['devicectl', 'device', 'copy', 'from', '--device', device, '--domain-type', 'appDataContainer',
    '--domain-identifier', bundleId, '--source', 'Documents/pocket-runs', '--destination', copied], {stdio: 'inherit'});
  const target = join(root, 'pocket-runs');
  mkdirSync(target, {recursive: true});
  const logs = readdirSync(copied, {recursive: true}).filter((name) => String(name).endsWith('.jsonl'));
  for (const name of logs) copyFileSync(join(copied, String(name)), join(target, String(name).split('/').pop()));
  console.log(`Copied ${logs.length} run log(s) to pocket-runs/`);
} finally { rmSync(work, {recursive: true, force: true}); }

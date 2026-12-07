import assert from 'node:assert/strict';
import test from 'node:test';
import {photoRoute} from './photoRoute';

const RECEIVER = 'http://192.168.1.20:8787/upload';

test('without a native Wi-Fi lookup the receiver URL and transfer are unchanged', () => {
  assert.deepEqual(photoRoute(RECEIVER, 'auto', undefined), {url: RECEIVER, method: 'auto'});
  assert.deepEqual(photoRoute(RECEIVER, 'ble', undefined), {url: RECEIVER, method: 'ble'});
});

test('each photo follows the phone to its current Wi-Fi address', () => {
  assert.deepEqual(photoRoute(RECEIVER, 'auto', '10.0.0.7'), {url: 'http://10.0.0.7:8787/upload', method: 'auto'});
  assert.deepEqual(photoRoute(RECEIVER, 'auto', '172.20.10.1'), {url: 'http://172.20.10.1:8787/upload', method: 'auto'});
});

test('forced Bluetooth or no Wi-Fi relays through the phone itself', () => {
  assert.deepEqual(photoRoute(RECEIVER, 'ble', '10.0.0.7'), {url: 'http://127.0.0.1:8787/upload', method: 'ble'});
  assert.deepEqual(photoRoute(RECEIVER, 'auto', null), {url: 'http://127.0.0.1:8787/upload', method: 'ble'});
  // A receiver started on cellular still gets a usable loopback URL.
  assert.deepEqual(photoRoute('http://10.120.4.9:8788/upload', 'auto', null), {url: 'http://127.0.0.1:8788/upload', method: 'ble'});
});

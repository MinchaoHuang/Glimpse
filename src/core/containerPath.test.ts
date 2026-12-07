import assert from 'node:assert/strict';
import test from 'node:test';
import {rebaseToRoot} from './containerPath';

const root = 'file:///var/mobile/Containers/Data/Application/NEW-UUID/Documents/mentra-keyframes/';
const old = 'file:///var/mobile/Containers/Data/Application/OLD-UUID/Documents/mentra-keyframes/1-auto-1.jpg';

test('a photo saved by an earlier iOS install moves onto the current container', () => {
  assert.equal(rebaseToRoot(old, root), `${root}1-auto-1.jpg`);
});

test('current, unrelated and nested paths are left alone', () => {
  assert.equal(rebaseToRoot(`${root}2-auto-2.jpg`, root), `${root}2-auto-2.jpg`);
  const other = 'file:///var/mobile/Containers/Data/Application/OLD-UUID/Documents/mentra-journals/a.json';
  assert.equal(rebaseToRoot(other, root), other);
  const nested = 'file:///var/mobile/Containers/Data/Application/OLD-UUID/Documents/mentra-keyframes/sub/a.jpg';
  assert.equal(rebaseToRoot(nested, root), nested);
  assert.equal(rebaseToRoot('content://media/1', root), 'content://media/1');
});

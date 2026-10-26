import assert from 'node:assert/strict';
import test from 'node:test';
import {parseSceneRecord} from './sceneRecord';

const record = {place: 'café', activity: null, objects: ['cup'], people: {count: 2, activity: null}};
test('scene schema preserves uncertainty and accepts fenced JSON', () => {
  assert.deepEqual(parseSceneRecord('```json\n' + JSON.stringify(record) + '\n```'), record);
  assert.equal(parseSceneRecord(JSON.stringify({...record, people: {count: 0, activity: null}})).people.count, 0);
  assert.equal(parseSceneRecord(JSON.stringify({...record, people: {count: null, activity: null}})).people.count, null);
});

test('invalid, truncated, extra, missing, and coercible fields are rejected', () => {
  for (const invalid of [
    {...record, people: {count: '2', activity: null}},
    {...record, people: {count: -1, activity: null}},
    {...record, people: {count: 1.5, activity: null}},
    {...record, objects: 'cup'}, {...record, objects: [null]},
    {...record, place: ''}, {...record, activity: 1}, {...record, gps: 'invented'},
    {place: 'café'}, {...record, objects: Array(13).fill('cup')},
  ]) assert.throws(() => parseSceneRecord(JSON.stringify(invalid)));
  assert.throws(() => parseSceneRecord('{"place":'));
  assert.throws(() => parseSceneRecord('Here is the record: ' + JSON.stringify(record)));
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {MAX_SCENE_OBJECTS, parseSceneRecord, parseStoredScene, SCENE_SCHEMA} from './sceneRecord';

const answer = {objects: ['Laptop', 'laptop', 'coffee  cup'], place: 'desk', activity: 'using computer'};

test('model answer becomes a record: options kept, unclear becomes null, repeats dropped', () => {
  assert.deepEqual(parseSceneRecord('```json\n' + JSON.stringify(answer) + '\n```'),
    {place: 'desk', activity: 'using computer', objects: ['laptop', 'coffee cup'], peopleVisible: false});
  assert.deepEqual(parseSceneRecord(JSON.stringify({objects: [], place: 'unclear', activity: 'unclear'})),
    {place: null, activity: null, objects: [], peopleVisible: false});
});

test('a person is visible when the object list names one', () => {
  const visible = (objects: string[]) => parseSceneRecord(JSON.stringify({...answer, objects})).peopleVisible;
  assert.equal(visible(['monitor', 'person']), true);
  assert.equal(visible(['young woman']), true);
  assert.equal(visible(['two children', 'ball']), true);
  assert.equal(visible(['hand', 'phone']), false);
  assert.equal(visible(['mannequin', 'personal computer']), false);
});

test('driving or a car interior puts the scene in a vehicle', () => {
  const place = (extra: object) => parseSceneRecord(JSON.stringify({...answer, ...extra})).place;
  assert.equal(place({place: 'restaurant', activity: 'driving'}), 'vehicle');
  assert.equal(place({place: 'restaurant', activity: 'unclear', objects: ['car interior', 'screen']}), 'vehicle');
  assert.equal(place({place: 'outdoors', activity: 'walking', objects: ['car', 'street']}), 'outdoors');
});

test('answers outside the schema are rejected', () => {
  for (const invalid of [
    {...answer, place: 'home'}, {...answer, activity: 'visible action'}, {...answer, place: null},
    {...answer, objects: 'cup'}, {...answer, objects: [null]}, {...answer, objects: ['']},
    {...answer, objects: Array(MAX_SCENE_OBJECTS + 1).fill('cup')}, {...answer, people: {count: 1}},
    {objects: ['cup']},
  ]) assert.throws(() => parseSceneRecord(JSON.stringify(invalid)));
  assert.throws(() => parseSceneRecord('{"objects":'));
  assert.throws(() => parseSceneRecord('Here is the record: ' + JSON.stringify(answer)));
});

test('the schema asks for objects before place and activity, and offers unclear', () => {
  assert.deepEqual(SCENE_SCHEMA.required, ['objects', 'place', 'activity']);
  assert.ok(SCENE_SCHEMA.properties.place.enum.includes('unclear'));
  assert.ok(SCENE_SCHEMA.properties.activity.enum.includes('unclear'));
});

test('saved scenes of both versions are read into the current shape', () => {
  const legacy = {place: 'café', activity: null, objects: ['cup'], people: {count: 2, activity: null}};
  assert.deepEqual(parseStoredScene(legacy), {place: 'café', activity: null, objects: ['cup'], peopleVisible: true});
  assert.equal(parseStoredScene({...legacy, people: {count: 0, activity: null}}).peopleVisible, false);
  assert.equal(parseStoredScene({...legacy, people: {count: null, activity: null}}).peopleVisible, null);
  const current = {place: null, activity: null, objects: ['cup'], peopleVisible: false};
  assert.deepEqual(parseStoredScene(current), current);
  for (const invalid of [
    null, {...legacy, people: {count: '2', activity: null}}, {...legacy, people: {count: -1, activity: null}},
    {...legacy, people: {count: 1.5, activity: null}}, {...legacy, objects: Array(13).fill('cup')},
    {...legacy, place: ''}, {...legacy, gps: 'invented'}, {...current, peopleVisible: 'yes'}, {place: 'café'},
  ]) assert.throws(() => parseStoredScene(invalid));
});

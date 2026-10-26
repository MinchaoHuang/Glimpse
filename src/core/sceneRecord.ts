export type SceneRecord = {
  place: string | null;
  activity: string | null;
  objects: string[];
  people: {count: number | null; activity: string | null};
};

export const SCENE_SCHEMA_VERSION = 1;
const nullableText = {type: ['string', 'null']};
export const SCENE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['place', 'activity', 'objects', 'people'],
  properties: {
    place: nullableText,
    activity: nullableText,
    objects: {type: 'array', items: {type: 'string'}, maxItems: 12},
    people: {
      type: 'object', additionalProperties: false, required: ['count', 'activity'],
      properties: {count: {type: ['integer', 'null'], minimum: 0}, activity: nullableText},
    },
  },
};

export function parseJsonObject(text: string): Record<string, unknown> {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const value: unknown = JSON.parse(cleaned);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('The model must return a JSON object.');
  }
  return value as Record<string, unknown>;
}

export function parseSceneRecord(text: string): SceneRecord {
  const value = parseJsonObject(text);
  exactKeys(value, ['place', 'activity', 'objects', 'people']);
  const people = value.people;
  if (!people || typeof people !== 'object' || Array.isArray(people)) {
    throw new Error('people must be an object.');
  }
  const person = people as Record<string, unknown>;
  exactKeys(person, ['count', 'activity']);
  if (person.count !== null &&
    (typeof person.count !== 'number' || !Number.isSafeInteger(person.count) || person.count < 0)) {
    throw new Error('people.count must be a non-negative integer or null.');
  }
  if (!Array.isArray(value.objects) || value.objects.length > 12 ||
    value.objects.some((item) => typeof item !== 'string' || !item.trim() || item.length > 120)) {
    throw new Error('objects must contain no more than 12 short names.');
  }
  return {
    place: textOrNull(value.place),
    activity: textOrNull(value.activity),
    objects: [...new Set((value.objects as string[]).map((item) => item.trim()))],
    people: {count: person.count as number | null, activity: textOrNull(person.activity)},
  };
}

function textOrNull(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !value.trim() || value.length > 240) {
    throw new Error('Description fields must be text of 1–240 characters or null.');
  }
  return value.trim();
}

function exactKeys(value: Record<string, unknown>, keys: string[]) {
  if (Object.keys(value).length !== keys.length || keys.some((key) => !(key in value))) {
    throw new Error(`JSON fields must be: ${keys.join(', ')}.`);
  }
}

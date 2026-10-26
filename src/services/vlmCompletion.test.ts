import assert from 'node:assert/strict';
import test from 'node:test';
import type {LlamaContext} from 'llama.rn';
import {prepareJsonCompletion} from './vlmCompletion';
import {SCENE_SCHEMA} from '../core/sceneRecord';

test('JSON completion preserves image input but excludes the SmolVLM Assistant-prefixed grammar', async () => {
  const messages = [{role: 'user' as const, content: [
    {type: 'image_url' as const, image_url: {url: 'file:///photo.jpg'}},
    {type: 'text' as const, text: 'Describe this photo.'},
  ]}];
  const context: Pick<LlamaContext, 'getFormattedChat'> = {
    getFormattedChat: async (input, _template, options) => {
      assert.deepEqual(input, messages);
      assert.equal(options?.response_format, undefined);
      assert.equal(options?.enable_thinking, false);
      assert.equal(options?.force_pure_content, true);
      return {type: 'jinja', prompt: 'User: <__media__>Describe this photo.\nAssistant:',
        has_media: true, media_paths: ['/photo.jpg'], generation_prompt: 'Assistant:',
        grammar: 'root ::= "Assistant:" "{}"', grammar_lazy: true,
        additional_stops: ['<end_of_utterance>']};
    },
  };
  const request = await prepareJsonCompletion(context, {messages, n_predict: 384,
    response_format: {type: 'json_schema', json_schema: {strict: true, schema: SCENE_SCHEMA}},
    stop: ['<end_of_utterance>']});
  assert.deepEqual(request.media_paths, ['/photo.jpg']);
  assert.match(request.prompt!, /Assistant:$/);
  assert.deepEqual(JSON.parse(request.json_schema!), SCENE_SCHEMA);
  assert.equal(request.messages, undefined);
  assert.equal(request.response_format, undefined);
  assert.equal(request.generation_prompt, undefined);
  assert.equal(request.grammar, undefined);
  assert.equal(request.grammar_lazy, false);
  assert.deepEqual(request.stop, ['<end_of_utterance>']);
  assert.equal(request.n_predict, 384);
});

test('text-only and legacy templates still receive a native JSON constraint', async () => {
  const context: Pick<LlamaContext, 'getFormattedChat'> = {
    getFormattedChat: async () => ({type: 'llama-chat', prompt: 'Write journal:', has_media: false, media_paths: []}),
  };
  const schema = {type: 'object', properties: {summary: {type: 'string'}}};
  const request = await prepareJsonCompletion(context, {messages: [{role: 'user', content: 'Journal'}],
    response_format: {type: 'json_schema', json_schema: {schema}}});
  assert.equal(request.prompt, 'Write journal:');
  assert.deepEqual(JSON.parse(request.json_schema!), schema);
  await assert.rejects(prepareJsonCompletion(context, {prompt: 'Unconstrained'}), /JSON schema/);
});

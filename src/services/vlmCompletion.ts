import type {CompletionParams, LlamaContext} from 'llama.rn';

/** Format image/chat input separately from the grammar for the generated JSON.
 * llama.rn 0.12.1 forwards Jinja's role-prefixed grammar as a user grammar,
 * so the native sampler can generate "Assistant:" again instead of pure JSON.
 */
export async function prepareJsonCompletion(
  context: Pick<LlamaContext, 'getFormattedChat'>,
  params: CompletionParams,
): Promise<CompletionParams> {
  const {messages, response_format: format, ...sampling} = params;
  if (!messages || format?.type !== 'json_schema' || !format.json_schema?.schema) {
    throw new Error('Structured inference requires messages and a JSON schema.');
  }
  const formatted = await context.getFormattedChat(messages, params.chat_template, {
    enable_thinking: false,
    force_pure_content: true,
  });
  return {
    ...sampling,
    prompt: formatted.prompt,
    media_paths: formatted.media_paths,
    stop: [...new Set([...(params.stop ?? []), ...('additional_stops' in formatted ? formatted.additional_stops ?? [] : [])])],
    // Do not forward template grammar, parser, or generation_prompt: the
    // prompt already contains the assistant prefix; only new tokens are JSON.
    grammar: undefined,
    generation_prompt: undefined,
    chat_parser: undefined,
    json_schema: JSON.stringify(format.json_schema.schema),
    grammar_lazy: false,
  };
}

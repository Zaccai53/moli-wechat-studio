(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MoliModelResponseCases = factory();
})(globalThis, function cases() {
  const text = '合成荐语：从具体案例中了解协作的过程与收获。';
  const message = { type: 'message', status: 'completed', content: [{ type: 'output_text', text }] };
  const chat = extra => ({ choices: [{ message: { content: text, ...extra }, finish_reason: 'stop' }] });
  const messages = stop_reason => ({ stop_reason, content: [{ type: 'text', text }] });
  return [
    { name: 'Messages context-window cutoff', protocol: 'messages', rejected: true, data: messages('model_context_window_exceeded') },
    { name: 'Messages paused server turn', protocol: 'messages', rejected: true, data: messages('pause_turn') },
    { name: 'Messages refusal with readable text', protocol: 'messages', rejected: true, data: messages('refusal') },
    { name: 'Messages awaiting a client tool', protocol: 'messages', rejected: true, data: messages('tool_use') },
    { name: 'Chat deprecated function-call stop', protocol: 'chat', rejected: true, data: { choices: [{ finish_reason: 'function_call', message: { content: text } }] } },
    { name: 'Chat refusal alongside text', protocol: 'chat', rejected: true, data: chat({ refusal: 'synthetic-sensitive-upstream-detail' }) },
    { name: 'Chat pending tool without finish metadata', protocol: 'chat', rejected: true, data: { choices: [{ message: { content: text, tool_calls: [{ id: 'synthetic', type: 'function', function: { name: 'lookup', arguments: '{}' } }] } }] } },
    { name: 'Chat legacy function field without finish metadata', protocol: 'chat', rejected: true, data: { choices: [{ message: { content: text, function_call: { name: 'lookup', arguments: '{}' } } }] } },
    { name: 'Chat refusal content block with preceding text', protocol: 'chat', rejected: true, data: { choices: [{ message: { content: [{ type: 'text', text }, { type: 'refusal', refusal: 'synthetic-sensitive-upstream-detail' }] } }] } },
    { name: 'Messages pending tool block without stop metadata', protocol: 'messages', rejected: true, data: { content: [{ type: 'text', text }, { type: 'tool_use', id: 'synthetic', name: 'lookup', input: {} }] } },
    { name: 'Responses incomplete output message', protocol: 'responses', rejected: true, data: { status: 'completed', output: [{ ...message, status: 'incomplete' }] } },
    { name: 'Responses explicit incomplete details', protocol: 'responses', rejected: true, data: { status: 'completed', incomplete_details: { reason: 'max_output_tokens' }, output: [message] } },
    { name: 'Responses error object is not a text success', protocol: 'responses', rejected: true, data: { error: { message: 'synthetic-sensitive-upstream-detail' }, output: [message] } },
    { name: 'Responses refusal alongside text', protocol: 'responses', rejected: true, data: { status: 'completed', output: [{ ...message, content: [...message.content, { type: 'refusal', refusal: 'synthetic-sensitive-upstream-detail' }] }] } },
    { name: 'Responses awaiting a client function', protocol: 'responses', rejected: true, data: { status: 'completed', output: [{ type: 'function_call', status: 'completed', name: 'lookup', arguments: '{}' }, message] } },
    { name: 'Gemini text with an unhandled function call', protocol: 'gemini', rejected: true, data: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text }, { functionCall: { name: 'lookup', args: {} } }] } }] } },
    { name: 'Chat normal completion with empty optional metadata', protocol: 'chat', rejected: false, data: chat({ refusal: null, function_call: null, tool_calls: [] }), text },
    { name: 'Chat compatible proxy omits finish reason', protocol: 'chat', rejected: false, data: { choices: [{ message: { content: text } }] }, text },
    { name: 'Responses completed server search and reasoning', protocol: 'responses', rejected: false, data: { status: 'completed', error: null, incomplete_details: null, output: [{ type: 'reasoning', summary: [] }, { type: 'web_search_call', status: 'completed' }, message] }, text },
    { name: 'Messages completed server tool and stop sequence', protocol: 'messages', rejected: false, data: { stop_reason: 'stop_sequence', content: [{ type: 'server_tool_use', name: 'web_search' }, { type: 'web_search_tool_result', content: [] }, { type: 'text', text }] }, text },
    { name: 'Gemini completed text excludes thoughts', protocol: 'gemini', rejected: false, data: { candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'synthetic hidden thought' }, { text }] } }] }, text },
    { name: 'Custom JSON keeps its configured response contract', protocol: 'custom', rejected: false, data: { status: 'vendor-specific', text }, text }
  ];
});

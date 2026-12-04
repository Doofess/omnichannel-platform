// Preloaded into a hook process by fail-closed.test.mjs (`node --import`): every field read from the parsed payload's
// tool_input throws, so the hook's judging crashes on a payload it could read. A test file, never loaded by a hook.
const parse = JSON.parse;
JSON.parse = function crashProbeParse(...args) {
  const value = parse.apply(this, args);
  if (value && typeof value === 'object' && value.tool_input && typeof value.tool_input === 'object') {
    value.tool_input = new Proxy(value.tool_input, {
      get() {
        throw new Error('crash probe: the test made this field read throw');
      },
    });
  }
  return value;
};

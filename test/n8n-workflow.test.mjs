import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const workflow = JSON.parse(await readFile(new URL('../n8n/interpretation.json', import.meta.url), 'utf8'));
const node = (name) => workflow.nodes.find((item) => item.name === name);

// Evaluate the repository's trusted expressions against fixtures.
// This check does not substitute for running the workflow in n8n.
function evaluate(expression, payload) {
  assert.match(expression, /^=\{\{[\s\S]*\}\}$/);
  return runInNewContext(expression.slice(3, -2), { $json: payload }, { timeout: 100 });
}

test('the n8n workflow sends a Spanish tool request and derives the intent from the selected tool', () => {
  const webhook = node('Interpretation webhook');
  assert.equal(webhook.parameters.authentication, 'headerAuth');
  assert.equal(webhook.parameters.path, 'scheduler-interpret');

  const messages = [{ role: 'user', content: 'Asigna a Carlos mañana en refuerzo' }];
  const outbound = JSON.parse(evaluate(node('Interpret with DeepSeek').parameters.jsonBody, { body: { messages } }));
  assert.deepEqual(outbound.messages, messages);
  assert.equal(outbound.tool_choice, 'required');
  assert.ok(outbound.tools.some((tool) => tool.function.name === 'preview_assign_shift'));

  const expression = node('Return intent').parameters.responseBody;
  const result = evaluate(expression, { choices: [{ message: {
    tool_calls: [{ function: {
      name: 'preview_assign_shift',
      arguments: JSON.stringify({ employee: 'Carlos', date: 'mañana', shiftType: 'refuerzo', action: 'remove' })
    } }]
  } }] });
  assert.equal(result.action, 'create');
  assert.equal(result.employee, 'Carlos');
  assert.equal(result.date, 'mañana');
  assert.equal(result.shiftType, 'refuerzo');
  assert.equal(evaluate(expression, { choices: [{ message: {} }] }).action, undefined);
});

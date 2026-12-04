import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transition, WorkflowError } from './workflow.ts';
import { sumSources } from './ai.ts';

test('happy path walks all four steps', () => {
  let s = transition('doc_check', 'forward', 'operator');
  s = transition(s, 'submit_report', 'lekhpal');
  s = transition(s, 'recommend', 'ri');
  assert.equal(transition(s, 'approve', 'tehsildar'), 'approved');
});

test('wrong role, illegal action and missing note are rejected', () => {
  assert.throws(() => transition('decision', 'approve', 'ri'), WorkflowError);
  assert.throws(() => transition('doc_check', 'approve', 'operator'), WorkflowError);
  assert.throws(() => transition('decision', 'reject', 'tehsildar', '  '), WorkflowError);
  assert.throws(() => transition('approved', 'approve', 'tehsildar'), WorkflowError);
});

test('send back returns the file to the Lekhpal', () => {
  assert.equal(transition('decision', 'send_back', 'tehsildar', 'खतौनी दोबारा देखें'), 'field_verification');
});

test('income total is computed in code, not by the model', () => {
  assert.equal(sumSources([{ annual_amount: 60000 }, { annual_amount: 24000.4 }, { annual_amount: -5 }]), 84000);
});

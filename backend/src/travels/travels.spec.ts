import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, TRAVEL_STATUSES } from './travels.service';

test('parseAmount reads formatted amounts', () => {
  assert.equal(parseAmount('1,234.50'), 1234.5);
  assert.equal(parseAmount('₹ 420'), 420);
  assert.equal(parseAmount(''), 0);
  assert.equal(parseAmount(null), 0);
  assert.equal(parseAmount('abc'), 0);
});

test('travel statuses follow the submission flow', () => {
  assert.deepEqual([...TRAVEL_STATUSES], ['PENDING', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED']);
});

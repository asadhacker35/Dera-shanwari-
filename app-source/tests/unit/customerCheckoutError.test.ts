import assert from 'node:assert/strict';
import test from 'node:test';
import {formatCustomerCheckoutError} from '../../src/lib/customerCheckoutError';

test('Firestore permission denials point to the rules deployment and guest-auth checks', () => {
  const error = Object.assign(new Error('Missing or insufficient permissions.'), {
    code: 'permission-denied',
  });

  const message = formatCustomerCheckoutError(error);
  assert.match(message, /Firebase Firestore Rules/);
  assert.match(message, /app-source\/firestore\.rules/);
  assert.match(message, /Anonymous sign-in/);
});

test('non-permission checkout errors retain their original message', () => {
  assert.equal(
    formatCustomerCheckoutError(new Error('The network request failed.')),
    'Unable to submit order: The network request failed.',
  );
});

test('unknown checkout errors use the WhatsApp fallback guidance', () => {
  assert.equal(
    formatCustomerCheckoutError(null),
    'Unable to submit order right now. Please try WhatsApp Order below.',
  );
});

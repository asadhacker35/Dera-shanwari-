export function formatCustomerCheckoutError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error || '');
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as {code?: unknown}).code || '')
      : '';

  if (/permission-denied|missing or insufficient permissions|permission denied/i.test(`${code} ${message}`)) {
    return 'Order was rejected by Firebase Firestore Rules. Publish app-source/firestore.rules to the configured Firebase project/database; enable Anonymous sign-in if guest checkout is used.';
  }

  return message
    ? `Unable to submit order: ${message}`
    : 'Unable to submit order right now. Please try WhatsApp Order below.';
}

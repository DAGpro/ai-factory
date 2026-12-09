function isDebugEnabled(): boolean {
  const level = process.env.LOG_LEVEL?.toLowerCase();
  return level === 'debug' || Boolean(process.env.DEBUG);
}

export function logDebug(message: string, data?: Record<string, unknown>): void {
  if (!isDebugEnabled()) return;
  if (data) {
    console.error(`[aif:spec] DEBUG ${message} ${JSON.stringify(data)}`);
  } else {
    console.error(`[aif:spec] DEBUG ${message}`);
  }
}

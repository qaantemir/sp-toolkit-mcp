// Defense in depth: the isolated clients never receive the actual credentials.
export function sensitive(text, secrets) {
  if (typeof text !== 'string' || /(?:authorization|bearer|password|api[_-]?key)\s*[:= ]\s*\S{8,}/i.test(text))
    return true;
  const compact = text.replace(/[\s\u200b-\u200f\ufeff]/gu, '');
  return secrets.some(secret => {
    if (!secret) return true;
    const bytes = Buffer.from(secret);
    return [secret, encodeURIComponent(secret), bytes.toString('hex'), bytes.toString('base64url'),
      bytes.toString('base64').replace(/=+$/, '')].some(value => text.includes(value) || compact.includes(value));
  });
}

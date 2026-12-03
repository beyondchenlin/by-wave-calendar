const localDomain = "@tangyou.invalid";

export function usernameAddress(value: string): string | null {
  const name = value.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{2,31}$/.test(name) ? name + localDomain : null;
}

export function tangyouUsername(address: string): string | null {
  const normalized = address.trim().toLowerCase();
  if (!normalized.endsWith(localDomain)) return null;
  const name = normalized.slice(0, -localDomain.length);
  return usernameAddress(name) === normalized ? name : null;
}

export function loginAddress(identifier: string): string {
  return usernameAddress(identifier) ?? identifier.trim().toLowerCase();
}

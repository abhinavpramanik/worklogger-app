const NAME_COOKIE = 'worklog_syncup_name';
const DEVICE_COOKIE = 'worklog_syncup_device';
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export function getCookie(name: string): string {
  if (typeof document === 'undefined') return '';
  const target = `${name}=`;
  const parts = document.cookie ? document.cookie.split('; ') : [];
  for (const part of parts) {
    if (part.startsWith(target)) {
      try {
        return decodeURIComponent(part.slice(target.length));
      } catch {
        return part.slice(target.length);
      }
    }
  }
  return '';
}

export function setCookie(name: string, value: string, maxAgeSeconds = ONE_YEAR_SECONDS): void {
  if (typeof document === 'undefined') return;
  const encoded = encodeURIComponent(value);
  const secureFlag =
    typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${encoded}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax${secureFlag}`;
}

export function deleteCookie(name: string): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=; path=/; max-age=0; SameSite=Lax`;
}

function generateRandomDeviceKey(length = 24): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let result = '';
  for (let i = 0; i < length; i++) {
    result += chars[bytes[i] % chars.length];
  }
  return result;
}

export function getSavedSyncUpName(): string {
  return getCookie(NAME_COOKIE).trim();
}

export function saveSyncUpName(name: string): void {
  const clean = name.trim().slice(0, 120);
  if (clean) {
    setCookie(NAME_COOKIE, clean);
  }
}

export function clearSavedSyncUpName(): void {
  deleteCookie(NAME_COOKIE);
}

export function getOrCreateSyncUpDeviceKey(): string {
  const existing = getCookie(DEVICE_COOKIE).trim();
  if (/^[a-zA-Z0-9_-]{16,64}$/.test(existing)) {
    return existing;
  }
  const fresh = generateRandomDeviceKey(24);
  setCookie(DEVICE_COOKIE, fresh);
  return fresh;
}

import { useSyncExternalStore } from 'react';

export type Appearance = 'light' | 'dark';
const key = 'atlas:appearance';
const event = 'atlas:appearance-change';
const read = (): Appearance => {
  try { return localStorage.getItem(key) === 'dark' ? 'dark' : 'light'; }
  catch { return 'light'; }
};
export function initializeAppearance() {
  document.documentElement.dataset.appearance = read();
}
const subscribe = (callback: () => void) => {
  window.addEventListener(event, callback);
  window.addEventListener('storage', callback);
  return () => { window.removeEventListener(event, callback); window.removeEventListener('storage', callback); };
};
export function useAppearance() {
  const appearance = useSyncExternalStore(subscribe, read, () => 'light' as Appearance);
  const setAppearance = (next: Appearance) => {
    try { localStorage.setItem(key, next); } catch { /* The current tab still changes appearance. */ }
    document.documentElement.dataset.appearance = next;
    window.dispatchEvent(new Event(event));
  };
  return { appearance, setAppearance };
}

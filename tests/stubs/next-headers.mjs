// next/headers works only inside a request. A test that calls a route sets globalThis.testCookies (name to value) instead.
const jar = () => (globalThis.testCookies ??= new Map());

export const cookies = async () => ({
  get: (name) => (jar().has(name) ? { name, value: jar().get(name) } : undefined),
  set: (name, value) => void jar().set(name, value),
  delete: (name) => void jar().delete(name),
});
export const headers = async () => new Headers();
export const draftMode = async () => ({ isEnabled: false, enable() {}, disable() {} });

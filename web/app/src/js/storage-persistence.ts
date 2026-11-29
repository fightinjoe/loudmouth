export type StoragePersistence = 'persisted' | 'refused' | 'unsupported';

let request: Promise<StoragePersistence> | undefined;

/**
 * Asks the browser to exempt this origin's storage, and so the library, from eviction.
 * Asked at most once per page load, so a browser that prompts (Firefox) is not asked again after
 * a refusal. A refusal changes nothing else: the library keeps working as best-effort storage.
 */
export function requestPersistentStorage(): Promise<StoragePersistence> {
  request ??= (async (): Promise<StoragePersistence> => {
    const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
    if (typeof storage?.persist !== 'function' || typeof storage.persisted !== 'function') return 'unsupported';
    try {
      if (await storage.persisted()) return 'persisted';
      return await storage.persist() ? 'persisted' : 'refused';
    } catch {
      return 'refused';
    }
  })();
  return request;
}

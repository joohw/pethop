export function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  function set(next: T) {
    if (Object.is(value, next)) return;
    value = next;
    listeners.forEach((listener) => listener());
  }
  return {
    set,
    update: (fn: (current: T) => T) => set(fn(value)),
    getSnapshot: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }
  };
}

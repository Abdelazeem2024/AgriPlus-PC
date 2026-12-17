/** Each explicit submission owns an identity independently of its values. */
export type WriteRequest = { readonly token: symbol };
let current: WriteRequest | undefined;
export function newWriteRequest(): WriteRequest { return { token: Symbol('write-request') }; }
export function writeRequest(): WriteRequest | undefined { return current; }
export function withWriteRequest<T>(request: WriteRequest, invoke: () => T): T {
  const previous = current;
  current = request;
  try { return invoke(); } finally { current = previous; }
}
export function createWriteGate() {
  const pending = new WeakMap<WriteRequest, Map<string, Promise<unknown>>>();
  return function enqueue<T>(operation: string, request: WriteRequest | undefined, perform: () => Promise<T>): Promise<T> {
    if (!request) return perform();
    let operations = pending.get(request);
    if (!operations) { operations = new Map(); pending.set(request, operations); }
    const existing = operations.get(operation);
    if (existing) return existing as Promise<T>;
    const task = Promise.resolve().then(perform);
    operations.set(operation, task);
    // Completed tokens may be garbage collected, but cannot write again while a caller holds one.
    return task;
  };
}

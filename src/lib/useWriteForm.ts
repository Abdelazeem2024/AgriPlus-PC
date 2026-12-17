import { useRef } from 'react';
import { newWriteRequest, withWriteRequest, type WriteRequest } from './writeRequest';

/** One intent per mounted action, even on a second click before React rerenders. */
export function useWriteForm() {
  const active = useRef(new Map<string, WriteRequest>());
  return <T>(action: string, handler: (write: <R>(invoke: () => R) => R) => Promise<T>): Promise<T> | undefined => {
    if (active.current.has(action)) return;
    const request = newWriteRequest();
    active.current.set(action, request);
    const write = <R,>(invoke: () => R) => withWriteRequest(request, invoke);
    return Promise.resolve().then(() => handler(write)).finally(() => { active.current.delete(action); });
  };
}

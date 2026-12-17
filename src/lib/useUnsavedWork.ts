import { useLayoutEffect } from 'react';
import { registerUnsavedWork } from './unsavedWork';
export function useUnsavedWork(hasWork: boolean): void {
  useLayoutEffect(() => registerUnsavedWork(hasWork), [hasWork]);
}

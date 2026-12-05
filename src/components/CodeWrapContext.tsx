import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { DEFAULT_CODE_WRAP, loadCodeWrap, saveCodeWrap } from './codeWrap.ts';

export interface CodeWrapValue {
  codeWrap: boolean;
  setCodeWrap: (wrap: boolean) => void;
}

// Outside a provider (static renders, tests) blocks use the default and the setter is a no-op.
const CodeWrapContext = createContext<CodeWrapValue>({ codeWrap: DEFAULT_CODE_WRAP, setCodeWrap: () => {} });

export function CodeWrapProvider({ children }: { children: ReactNode }) {
  const [codeWrap, setCodeWrapState] = useState<boolean>(() => loadCodeWrap());

  const setCodeWrap = useCallback((next: boolean) => {
    setCodeWrapState(next);
    saveCodeWrap(next);
  }, []);

  const value = useMemo<CodeWrapValue>(() => ({ codeWrap, setCodeWrap }), [codeWrap, setCodeWrap]);
  return <CodeWrapContext.Provider value={value}>{children}</CodeWrapContext.Provider>;
}

export function useCodeWrap(): CodeWrapValue {
  return useContext(CodeWrapContext);
}

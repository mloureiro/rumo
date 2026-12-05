import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export interface DrilledHeader {
  readonly back: { readonly to: string; readonly label: string };
  readonly title: string;
}

interface DrilledHeaderState {
  readonly header: DrilledHeader | null;
  set(header: DrilledHeader | null): void;
}

const DrilledHeaderContext = createContext<DrilledHeaderState>({
  header: null,
  set: () => undefined,
});

export function DrilledHeaderProvider(props: { readonly children: ReactNode }): ReactNode {
  const [header, set] = useState<DrilledHeader | null>(null);
  const value = useMemo(() => ({ header, set }), [header]);
  return (
    <DrilledHeaderContext.Provider value={value}>{props.children}</DrilledHeaderContext.Provider>
  );
}

export const useDrilledHeader = (): DrilledHeader | null => useContext(DrilledHeaderContext).header;

export function useSetDrilledHeader(header: DrilledHeader | null): void {
  const { set } = useContext(DrilledHeaderContext);
  const to = header?.back.to;
  const label = header?.back.label;
  const title = header?.title;
  useEffect(() => {
    set(
      to === undefined || label === undefined || title === undefined
        ? null
        : { back: { to, label }, title },
    );
    return () => set(null);
  }, [set, to, label, title]);
}

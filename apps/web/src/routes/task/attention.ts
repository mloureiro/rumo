import { useEffect } from 'react';

const ATTENTION_ATTRIBUTE = 'data-rumo-attention';
const NEEDS_ME = 'needs-me';

export const useNeedsMeAttention = (status: string | undefined): void => {
  useEffect(() => {
    if (status !== NEEDS_ME) return undefined;
    const root = document.documentElement;
    root.setAttribute(ATTENTION_ATTRIBUTE, NEEDS_ME);
    return () => root.removeAttribute(ATTENTION_ATTRIBUTE);
  }, [status]);
};

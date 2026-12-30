import type { SVGProps, ReactNode } from 'react';

export function PullRequestClosed(
  props: SVGProps<SVGSVGElement> & { readonly size: string },
): ReactNode {
  const { size, ...rest } = props;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 256 256"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={24}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...rest}
    >
      <circle cx="68" cy="60" r="24" />
      <circle cx="68" cy="196" r="24" />
      <circle cx="196" cy="196" r="24" />
      <path d="M68 84v88M196 172v-52M172 36l48 48M220 36l-48 48" />
    </svg>
  );
}

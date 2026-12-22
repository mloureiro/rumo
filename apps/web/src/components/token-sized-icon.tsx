import type { Icon, IconProps } from '@phosphor-icons/react';
import { forwardRef } from 'react';

export function tokenSizedIcon(Base: Icon): Icon {
  const Wrapped = forwardRef<SVGSVGElement, IconProps>((props, ref) => {
    const { size, style, ...rest } = props;
    if (typeof size === 'string' && size.startsWith('var(')) {
      return <Base ref={ref} {...rest} style={{ width: size, height: size, ...style }} />;
    }
    return <Base ref={ref} {...props} />;
  });
  Wrapped.displayName = `TokenSized(${Base.displayName ?? 'Icon'})`;
  return Wrapped;
}

import type { ButtonHTMLAttributes } from 'react';

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** Accessible name; also the tooltip unless `title` says something else. */
  label: string;
  /** Square side from `--control-h-*`. `sm` matches the other controls in a toolbar row. */
  size?: 'xs' | 'sm';
}

/** A square button holding one icon. The look (ghost, bordered, …) comes from `className`. */
export function IconButton({ label, size = 'sm', title, className, type = 'button', ...rest }: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={title ?? label}
      className={`icon-button size-${size}${className ? ` ${className}` : ''}`}
      {...rest}
    />
  );
}

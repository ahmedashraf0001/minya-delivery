import type { ButtonHTMLAttributes, ReactNode } from 'react';
import './PrimaryButton.css';

interface PrimaryButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  readonly children: ReactNode;
}

export function PrimaryButton({ children, className, type = 'button', ...rest }: PrimaryButtonProps) {
  const classes = className ? `primary-btn ${className}` : 'primary-btn';
  return (
    <button type={type} className={classes} {...rest}>
      <span className="primary-btn__label">{children}</span>
    </button>
  );
}

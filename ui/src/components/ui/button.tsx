import { Button as LiquidButton, type ButtonProps } from '@liquiduikit/react'

type StudioButtonProps = Omit<ButtonProps, 'variant' | 'size'> & {
  variant?: 'default' | 'outline' | 'ghost'
  size?: 'default' | 'sm' | 'icon'
}

export function Button({ variant = 'default', size = 'default', ...props }: StudioButtonProps) {
  return (
    <LiquidButton
      data-slot="button"
      data-size={size}
      variant={variant === 'default' ? 'primary' : variant === 'outline' ? 'glass' : 'ghost'}
      size={size === 'default' ? 'md' : 'sm'}
      {...props}
    />
  )
}

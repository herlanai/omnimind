import { Button as RanyeButton, type ButtonProps } from '@openvibekit/ranyeui'

type StudioButtonProps = Omit<ButtonProps, 'variant' | 'size'> & {
  variant?: 'default' | 'outline' | 'ghost'
  size?: 'default' | 'sm' | 'icon'
}

export function Button({ variant = 'default', size = 'default', ...props }: StudioButtonProps) {
  return (
    <RanyeButton
      data-slot="button"
      data-size={size}
      variant={variant === 'default' ? 'primary' : variant === 'outline' ? 'default' : 'ghost'}
      size={size === 'default' ? 'md' : 'sm'}
      {...props}
    />
  )
}

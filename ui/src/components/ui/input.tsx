import { Input as LiquidInput, type InputProps } from '@liquiduikit/react'

// React focuses during commit, but the browser opens a native dialog afterwards.
export function dialogAutoFocus(field: HTMLInputElement | HTMLTextAreaElement | null) {
  if (field) field.autofocus = true
}

export function Input({ autoFocus, ...props }: InputProps) {
  return <LiquidInput {...props} ref={autoFocus ? dialogAutoFocus : undefined} />
}

// DSH supplies these components and the React singleton to the client factory.
declare module '@deepseek-ai/dsh-client-ui-primitives' {
  import type { ComponentType, ReactElement, ReactNode } from 'react'
  export const Switch: ComponentType<{label: string; checked: boolean; onChange(value: boolean): void; disabled?: boolean}>
  export const MenuItemButton: ComponentType<{ children: ReactNode; onSelect(): void; disabled?: boolean; separatorBefore?: boolean; icon?: ReactNode }>
  export const Tooltip: ComponentType<{label: string; children: ReactElement; portal?: boolean}>
}

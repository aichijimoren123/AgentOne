import { Hand, ShieldAlert, TerminalSquare, type LucideIcon } from 'lucide-react'
import type { ApprovalMode } from '@/types'

export type ApprovalModeOption = {
  value: ApprovalMode
  pillLabel: string
  title: string
  description: string
  icon: LucideIcon
  caution?: boolean
}

export const APPROVAL_MODE_OPTIONS: readonly ApprovalModeOption[] = [
  {
    value: 'ask',
    pillLabel: 'Ask',
    title: 'Ask for approval',
    description: 'Always ask before editing files or running commands',
    icon: Hand,
  },
  {
    value: 'auto',
    pillLabel: 'Auto',
    title: 'Approve for me',
    description: 'Only ask for external files or potentially unsafe commands',
    icon: TerminalSquare,
  },
  {
    value: 'full',
    pillLabel: 'Full access',
    title: 'Full access',
    description: 'Unrestricted access to commands and any file on your computer',
    icon: ShieldAlert,
    caution: true,
  },
]

export function approvalModeTitle(mode: ApprovalMode): string {
  return APPROVAL_MODE_OPTIONS.find((item) => item.value === mode)?.title ?? 'Ask for approval'
}

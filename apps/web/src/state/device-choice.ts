import { create } from 'zustand'
import { readStored, writeStored } from '@/lib/storage'
import type { Terminal } from '@/types'

const DEVICE_KEY = 'agent-desk.phone.device'
const ALL_DEVICES = 'all'

/** Remembers what was last picked in the phone's device sheet: a device, or `null` for All devices. */
export function rememberDevice(id: string | null) {
  writeStored(DEVICE_KEY, id ?? ALL_DEVICES)
}

/**
 * Where a phone lands when the URL names no device: the one last picked, online or not, or All devices if that was
 * the pick. With nothing picked yet, or that device gone from the account, the first one online. `null` with no
 * devices at all: there is nothing to open.
 */
export function landingPath(terminals: Terminal[]): string | null {
  if (terminals.length === 0) return null
  const stored = readStored(DEVICE_KEY)
  if (stored === ALL_DEVICES) return '/hosts'
  const device = terminals.find((item) => item.id === stored) ?? terminals.find((item) => item.online) ?? terminals[0]
  return `/hosts/${encodeURIComponent(device.id)}`
}

export type DeviceSheetPage = 'list' | 'connect'

type DeviceSheetState = {
  open: boolean
  page: DeviceSheetPage
  show: (page?: DeviceSheetPage) => void
  setPage: (page: DeviceSheetPage) => void
  close: () => void
}

/** The phone's Devices sheet. It is mounted above the open device, so it outlives the switch it makes. */
export const useDeviceSheet = create<DeviceSheetState>((set) => ({
  open: false,
  page: 'list',
  show: (page = 'list') => set({ open: true, page }),
  setPage: (page) => set({ page }),
  close: () => set({ open: false }),
}))

import { Desk } from '@/components/shell/Desk'
import { DeskProvider } from '@/state/desk'

export default function App() {
  return (
    <DeskProvider>
      <Desk />
    </DeskProvider>
  )
}

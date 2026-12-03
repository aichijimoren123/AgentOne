import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { SourceTag } from './parts'

type CatalogEntry = Awaited<ReturnType<typeof api.listMcpCatalog>>[number]

/**
 * Servers many people use, added with one click. The entry written is an ordinary HTTP server in
 * `mcp.json`, so the form can still edit it afterwards and the `pi` command line sees the same.
 */
export function McpCatalog({
  projectId,
  scope,
  taken,
  onAdded,
  onCancel,
  onManual,
}: {
  projectId: string
  scope: 'user' | 'project'
  taken: string[]
  onAdded: (result: { servers: unknown[]; errors: string[] }) => void
  onCancel: () => void
  /** Switch to the blank form, for a server that is not in this list. */
  onManual: () => void
}) {
  const [entries, setEntries] = useState<CatalogEntry[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api
      .listMcpCatalog()
      .then(setEntries)
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load the list.')))
  }, [])

  async function add(entry: CatalogEntry) {
    setBusy(entry.id)
    setError(null)
    try {
      // A second copy of one already here gets a number, so nothing is overwritten by accident.
      let name = entry.id
      for (let copy = 2; taken.includes(name); copy += 1) name = `${entry.id}-${copy}`
      const result = await api.saveMcpServer(projectId, name, scope, {
        url: entry.url,
        description: entry.description,
        ...(entry.header ? { headers: { [entry.header.name]: entry.header.example } } : {}),
      })
      onAdded(result)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not add that server.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Add a server</DialogTitle>
        <DialogDescription>
          Saved to {scope === 'project' ? 'this project' : 'every project on this machine'} and checked right away. Ones
          that need an account sign in from their row.
        </DialogDescription>
      </DialogHeader>

      {error ? (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      ) : null}

      {entries === null ? (
        <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <Spinner className="size-3.5" /> Loading…
        </p>
      ) : (
        <ul className="-mx-1 max-h-[60vh] divide-y divide-border-subtle overflow-y-auto">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-start gap-3 px-1 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-medium">{entry.name}</span>
                  {entry.oauth ? <SourceTag>Sign-in</SourceTag> : null}
                  {taken.includes(entry.id) ? <SourceTag>Added</SourceTag> : null}
                </div>
                <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{entry.description}</p>
                {entry.hint ? <p className="mt-1 text-[12px] text-warning">{entry.hint}</p> : null}
              </div>
              <Button
                size="sm"
                variant="outline"
                className="h-7 shrink-0 px-2 text-[12.5px]"
                disabled={busy !== null}
                onClick={() => void add(entry)}
              >
                {busy === entry.id ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <Plus className="size-3.5" aria-hidden="true" />
                )}
                {taken.includes(entry.id) ? 'Add again' : 'Add'}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          Done
        </Button>
        <Button variant="ghost" onClick={onManual}>
          Set one up by hand
        </Button>
      </DialogFooter>
    </>
  )
}

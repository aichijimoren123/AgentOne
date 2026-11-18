import { useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { useAuth } from '@/state/auth-context'
import { useTerminals } from '@/state/terminal-context'
import type { Project } from '@/types'
import { Mono, RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'
import { projectLocation } from '@/lib/project-location'

export function GeneralSection() {
  const { me, logout } = useAuth()
  const { hub, current, profile } = useTerminals()
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmUnpair, setConfirmUnpair] = useState(false)

  useEffect(() => {
    let cancelled = false
    api
      .listProjects()
      .then((list) => {
        if (!cancelled) setProjects(list)
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(errorMessage(reason, 'Could not load projects.'))
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (!me) return null
  // On a hub the folders belong to the terminal being shown.
  const dataDir = hub ? profile?.dataDir : me.dataDir
  const agentDir = hub ? profile?.agentDir : me.agentDir
  const machine = hub ? (current?.label ?? 'the terminal') : 'the server machine'

  return (
    <>
      <SettingsGroup>
        <SettingsRow
          label="This browser"
          hint={
            hub
              ? 'Connected through the hub. Admin changes on a terminal ask for a code printed on that terminal.'
              : me.local
                ? 'Runs on the server machine. Admin changes apply right away.'
                : 'Another device. Admin changes ask for a code printed in the server terminal, unless Devices → Trust paired devices is on.'
          }
        >
          <span className="text-[13px] text-muted-foreground">
            {hub ? 'Via hub' : me.local ? 'Server machine' : 'Remote'}
          </span>
        </SettingsRow>
        <SettingsRow label="Version" hint="Agent Desk running on the server machine.">
          <span className="text-[13px] text-muted-foreground">{me.version}</span>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup
        title={hub ? `Storage on ${machine}` : 'Storage'}
        footer="Logins, models, plugins, and MCP servers live in the pi configuration and are shared with the pi command line."
      >
        <SettingsRow label="Desk data" hint="Chats, paired devices, and pi transcripts.">
          <Mono>{dataDir ?? '…'}</Mono>
        </SettingsRow>
        <SettingsRow label="pi configuration" hint="Credentials, settings, and installed packages.">
          <Mono>{agentDir ?? '…'}</Mono>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup
        title="Projects"
        footer="Folders the agent reads, edits, and runs commands in. New chats use the first one."
      >
        {projects?.map((project) => (
          <SettingsRow key={project.id} label={project.name}>
            <Mono>{projectLocation(project)}</Mono>
          </SettingsRow>
        ))}
        {projects === null && !error ? <SettingsRow label="Loading…" /> : null}
        {error ? <SettingsRow label={<span className="text-destructive">{error}</span>} /> : null}
      </SettingsGroup>

      <div className="flex items-center gap-2 px-2">
        {confirmUnpair ? (
          <>
            <span className="mr-1 text-[13px] text-muted-foreground">
              Unpair this browser? You will need a new code.
            </span>
            <RowButton onClick={() => setConfirmUnpair(false)}>Cancel</RowButton>
            <RowButton
              className="border-destructive/30 text-destructive hover:bg-destructive-subtle hover:text-destructive"
              onClick={() => void logout()}
            >
              Unpair
            </RowButton>
          </>
        ) : (
          <RowButton
            className="text-destructive hover:border-destructive/30 hover:bg-destructive-subtle hover:text-destructive"
            onClick={() => setConfirmUnpair(true)}
          >
            Unpair this browser
          </RowButton>
        )}
      </div>
    </>
  )
}

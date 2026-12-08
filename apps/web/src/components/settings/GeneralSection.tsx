import { useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { useAuth } from '@/state/auth-context'
import { useTerminals } from '@/state/terminal-context'
import type { Project } from '@/types'
import { Mono, SettingsGroup, SettingsRow } from './SettingsGroup'

export function GeneralSection() {
  const { me } = useAuth()
  const { hub, current, profile } = useTerminals()
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const hostOnline = !hub || Boolean(current?.online)

  useEffect(() => {
    if (!hostOnline) {
      setProjects([])
      setError(null)
      return
    }
    let cancelled = false
    api
      .listProjects()
      .then((list) => {
        if (!cancelled) {
          setProjects(list)
          setError(null)
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(errorMessage(reason, 'Could not load projects.'))
      })
    return () => {
      cancelled = true
    }
  }, [hostOnline])

  if (!me) return null
  // On a hub the folders belong to the host being shown.
  const dataDir = hub ? profile?.dataDir : me.dataDir
  const agentDir = hub ? profile?.agentDir : me.agentDir
  const machine = hub ? (current?.label ?? 'the host') : 'the server machine'

  return (
    <>
      <SettingsGroup>
        <SettingsRow
          label="This browser"
          hint={
            hub
              ? 'Signed in to the hub. Admin changes on a host ask for a code printed on that host.'
              : me.local
                ? 'Runs on the server machine. Admin changes apply right away.'
                : 'Another browser. Admin changes ask for a code printed in the server terminal, unless Account → Trust signed-in browsers is on.'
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
        <SettingsRow label="Desk data" hint="Chats, credentials, and pi transcripts.">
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
        {!hostOnline ? (
          <SettingsRow label={`${machine} is offline`} hint="Projects cannot be read until the host reconnects." />
        ) : (
          <>
            {projects?.map((project) => (
              <SettingsRow key={project.id} label={project.name} prose>
                <Mono size="prose">{project.workspacePath}</Mono>
              </SettingsRow>
            ))}
            {projects === null && !error ? <SettingsRow label="Loading…" /> : null}
            {error ? <SettingsRow label={<span className="text-destructive">{error}</span>} /> : null}
          </>
        )}
      </SettingsGroup>
    </>
  )
}

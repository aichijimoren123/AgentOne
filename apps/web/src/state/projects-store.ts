import { create } from 'zustand'
import * as api from '@/api/endpoints'
import { errorMessage } from '@/api/client'
import { readStored, writeStored } from '@/lib/storage'
import type { FolderListing, Project } from '@/types'

const PROJECT_KEY = 'agent-desk.project'
const FOLDER_KEY = 'agent-desk.folder'
/** Where the browser starts when nothing is remembered: the machine's home folder. */
const HOME = '~'

export type FolderTarget = {
  /** SSH host the folder is on; null for the server machine. */
  host: string | null
  /** The folder being browsed, as the machine resolves it. */
  path: string
  home: string
  parent: string | null
  folders: string[]
  truncated: boolean
  loading: boolean
  error: string | null
}

type ProjectsState = {
  /** Folders the agent can work in, with their current git branch. */
  projects: Project[]
  /** The project a new chat will start in. */
  newChatProject: Project | null
  /** Host aliases from the server's ~/.ssh/config. */
  hosts: string[]
  /** The folder the picker is browsing, or null before it opens one. */
  folder: FolderTarget | null
  /** Adds a project and makes it the one new chats start in. Throws with the server's reason. */
  addProject: (name: string, workspacePath: string, host?: string) => Promise<Project>
  /** Re-reads the project list (branches change while the agent works). */
  refresh: () => Promise<void>
  /** Replaces the list from a server event. */
  setProjects: (projects: Project[]) => void
  setNewChatProject: (projectId: string) => void
  /** Starts browsing on a machine: where the user last was, or that machine's home folder. */
  openHost: (host: string | null) => Promise<void>
  /** Lists another folder on the same machine. Resolves with the listing, or null when it failed. */
  openFolder: (path: string) => Promise<FolderListing | null>
  loadHosts: () => Promise<void>
}

/**
 * Projects and the folder browser behind the project picker. Kept outside React so the browser's
 * state (which folder is open, what it contains) survives the popover closing and reopening.
 */
export const useProjects = create<ProjectsState>((set, get) => ({
  projects: [],
  newChatProject: null,
  hosts: [],
  folder: null,

  setProjects: (projects) => set({ projects, newChatProject: pickProject(projects) }),

  refresh: async () => {
    try {
      get().setProjects(await api.listProjects())
    } catch {
      // A dropped connection keeps the list we have; the next event or reload catches up.
    }
  },

  setNewChatProject: (projectId) => {
    writeStored(PROJECT_KEY, projectId)
    set({ newChatProject: pickProject(get().projects, projectId) })
  },

  addProject: async (name, workspacePath, host) => {
    const project = await api.createProject(name, workspacePath, host)
    const projects = get().projects.some((item) => item.id === project.id)
      ? get().projects
      : [...get().projects, project]
    writeStored(PROJECT_KEY, project.id)
    set({ projects, newChatProject: pickProject(projects, project.id) })
    return project
  },

  loadHosts: async () => {
    try {
      set({ hosts: await api.listHosts() })
    } catch {
      set({ hosts: [] })
    }
  },

  openHost: async (host) => {
    // On this machine, start where the user last was; a host starts at its home folder.
    const remembered = host === null ? readStored(FOLDER_KEY) : null
    const listing = await load(set, host, remembered || HOME)
    // The remembered folder may be gone: fall back to home rather than an error.
    if (!listing && remembered) await load(set, host, HOME)
  },

  openFolder: async (path) => {
    const host = get().folder?.host ?? null
    const listing = await load(set, host, path)
    if (listing && host === null) writeStored(FOLDER_KEY, listing.path)
    return listing
  },
}))

/** Lists a folder into the store, keeping the previous listing visible while it loads. */
async function load(
  set: (partial: Partial<ProjectsState>) => void,
  host: string | null,
  path: string,
): Promise<FolderListing | null> {
  const previous = useProjects.getState().folder
  const sameMachine = previous?.host === host
  set({
    folder: {
      host,
      path: sameMachine ? previous.path : path,
      home: sameMachine ? previous.home : '',
      parent: sameMachine ? previous.parent : null,
      folders: sameMachine ? previous.folders : [],
      truncated: false,
      loading: true,
      error: null,
    },
  })
  try {
    const listing = await api.listFolders(path, host)
    set({ folder: { host, ...listing, loading: false, error: null } })
    return listing
  } catch (error) {
    set({
      folder: {
        host,
        path,
        home: sameMachine ? previous.home : '',
        parent: null,
        folders: [],
        truncated: false,
        loading: false,
        error: errorMessage(error, 'Could not read that folder.'),
      },
    })
    return null
  }
}

function pickProject(projects: Project[], preferred?: string) {
  const wanted = preferred ?? readStored(PROJECT_KEY)
  return projects.find((project) => project.id === wanted) ?? projects[0] ?? null
}

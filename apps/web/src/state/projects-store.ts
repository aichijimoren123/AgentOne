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
  /** The folder being browsed, as the server machine resolves it. */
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
  /** The folder the picker is browsing, or null before it opens one. */
  folder: FolderTarget | null
  /** Adds a project and makes it the one new chats start in. Throws with the server's reason. */
  addProject: (name: string, workspacePath: string) => Promise<Project>
  /** Re-reads the project list (branches change while the agent works). */
  refresh: () => Promise<void>
  /** Forgets the list: another device is open, and its own is on the way. */
  clear: () => void
  /** Replaces the list from a server event. */
  setProjects: (projects: Project[]) => void
  setNewChatProject: (projectId: string) => void
  /** Starts browsing: where the user last was, or the home folder. */
  startBrowsing: () => Promise<void>
  /** Lists another folder. Resolves with the listing, or null when it failed. */
  openFolder: (path: string) => Promise<FolderListing | null>
}

/**
 * Projects and the folder browser behind the project picker. Kept outside React so the browser's
 * state (which folder is open, what it contains) survives the popover closing and reopening.
 */
export const useProjects = create<ProjectsState>((set, get) => ({
  projects: [],
  newChatProject: null,
  folder: null,

  clear: () => set({ projects: [], newChatProject: null, folder: null }),

  setProjects: (projects) => set({ projects, newChatProject: pickProject(projects) }),

  refresh: async () => {
    const terminal = api.currentTerminal()
    try {
      const projects = await api.listProjects()
      // Another device was opened while this one answered.
      if (api.currentTerminal() === terminal) get().setProjects(projects)
    } catch {
      // A dropped connection keeps the list we have; the next event or reload catches up.
    }
  },

  setNewChatProject: (projectId) => {
    writeStored(PROJECT_KEY, projectId)
    set({ newChatProject: pickProject(get().projects, projectId) })
  },

  addProject: async (name, workspacePath) => {
    const project = await api.createProject(name, workspacePath)
    const projects = get().projects.some((item) => item.id === project.id)
      ? get().projects
      : [...get().projects, project]
    writeStored(PROJECT_KEY, project.id)
    set({ projects, newChatProject: pickProject(projects, project.id) })
    return project
  },

  startBrowsing: async () => {
    const remembered = readStored(FOLDER_KEY)
    const listing = await load(set, remembered || HOME)
    // The remembered folder may be gone: fall back to home rather than an error.
    if (!listing && remembered) await load(set, HOME)
  },

  openFolder: async (path) => {
    const listing = await load(set, path)
    if (listing) writeStored(FOLDER_KEY, listing.path)
    return listing
  },
}))

/** Lists a folder into the store, keeping the previous listing visible while it loads. */
async function load(set: (partial: Partial<ProjectsState>) => void, path: string): Promise<FolderListing | null> {
  const previous = useProjects.getState().folder
  set({
    folder: {
      path: previous?.path ?? path,
      home: previous?.home ?? '',
      parent: previous?.parent ?? null,
      folders: previous?.folders ?? [],
      truncated: false,
      loading: true,
      error: null,
    },
  })
  try {
    const listing = await api.listFolders(path)
    set({ folder: { ...listing, loading: false, error: null } })
    return listing
  } catch (error) {
    set({
      folder: {
        path,
        home: previous?.home ?? '',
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

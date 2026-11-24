import type { Database } from 'bun:sqlite'
import { createId } from '../db/ids.ts'
import type { ProjectDTO } from '../types.ts'

/** Projects: folders the agent works in. */

type ProjectRow = {
  id: string
  name: string
  slug: string
  workspace_path: string
  created_at: number
}

export function listProjects(db: Database): ProjectDTO[] {
  const rows = db.query(`SELECT * FROM projects ORDER BY name COLLATE NOCASE`).all() as ProjectRow[]
  return rows.map(toProjectDTO)
}

export function getProject(db: Database, id: string) {
  const row = db.query(`SELECT * FROM projects WHERE id = ?`).get(id) as ProjectRow | null
  return row ? toProjectDTO(row) : null
}

export function createProject(db: Database, name: string, workspacePath: string): ProjectDTO {
  const id = createId('proj')
  const slug = uniqueSlug(db, name)
  const createdAt = Date.now()
  db.query(`INSERT INTO projects (id, name, slug, workspace_path, created_at) VALUES (?, ?, ?, ?, ?)`).run(
    id,
    name,
    slug,
    workspacePath,
    createdAt,
  )
  return { id, name, slug, workspacePath, createdAt }
}

function toProjectDTO(row: ProjectRow): ProjectDTO {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    workspacePath: row.workspace_path,
    createdAt: row.created_at,
  }
}

function uniqueSlug(db: Database, name: string) {
  const base = slugify(name)
  let slug = base
  let n = 2
  while (db.query(`SELECT 1 AS ok FROM projects WHERE slug = ?`).get(slug)) {
    slug = `${base}-${n}`
    n += 1
  }
  return slug
}

function slugify(name: string) {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || 'project'
}

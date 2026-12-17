import { expect, test } from 'bun:test'
import { createGitHubApi, type GitHubFetch } from './github-api.ts'
import { accessOf, readInstallations } from './installations.ts'

/** A GitHub that answers exactly these paths (with their query), and 404 for anything else. */
function github(routes: Record<string, unknown>, status: Record<string, number> = {}) {
  const asked: string[] = []
  const fetcher: GitHubFetch = async (input) => {
    const url = new URL(input)
    const path = `${url.pathname}${url.search}`
    asked.push(path)
    if (path in status) return Response.json({ message: 'no' }, { status: status[path] })
    return path in routes ? Response.json(routes[path]) : Response.json({ message: 'Not Found' }, { status: 404 })
  }
  return { api: createGitHubApi('ghu_x', fetcher), asked }
}

test('installations: every repository of an owner, or only the ones chosen, every page of them', async () => {
  const many = Array.from({ length: 100 }, (_, index) => ({ full_name: `acme/repo-${index}` }))
  const gh = github({
    '/user/installations?per_page=100': {
      installations: [
        {
          id: 1,
          html_url: 'https://github.com/settings/installations/1',
          repository_selection: 'all',
          account: { login: 'octo' },
        },
        {
          id: 2,
          html_url: 'https://github.com/organizations/acme/settings/installations/2',
          repository_selection: 'selected',
          account: { login: 'Acme' },
        },
      ],
    },
    '/user/installations/2/repositories?per_page=100&page=1': { repositories: many },
    '/user/installations/2/repositories?per_page=100&page=2': { repositories: [{ full_name: 'Acme/App' }] },
  })
  const installations = await readInstallations(gh.api)
  expect(installations?.map((item) => [item.id, item.owner, item.all, item.repos.size])).toEqual([
    [1, 'octo', true, 0],
    [2, 'Acme', false, 101],
  ])
  // An installation on every repository is not listed repository by repository.
  expect(gh.asked.some((path) => path.startsWith('/user/installations/1/'))).toBe(false)

  const all = installations ?? []
  expect(accessOf(all, { owner: 'octo', name: 'anything' })).toEqual({
    installed: true,
    manageUrl: 'https://github.com/settings/installations/1',
  })
  // Owner and name match whatever their case.
  expect(accessOf(all, { owner: 'acme', name: 'app' })).toEqual({
    installed: true,
    manageUrl: 'https://github.com/organizations/acme/settings/installations/2',
  })
  // Installed on the owner, but this repository was not chosen: add it on that installation's page.
  expect(accessOf(all, { owner: 'acme', name: 'docs' })).toEqual({
    installed: false,
    manageUrl: 'https://github.com/organizations/acme/settings/installations/2',
  })
  // Not installed on the owner at all: no page of its own to send to.
  expect(accessOf(all, { owner: 'someone', name: 'else' })).toEqual({ installed: false, manageUrl: null })
})

test('a token that cannot list installations (a personal token) says nothing about installing', async () => {
  const forbidden = github({}, { '/user/installations?per_page=100': 403 })
  expect(await readInstallations(forbidden.api)).toBeNull()
  const missing = github({})
  expect(await readInstallations(missing.api)).toBeNull()
})

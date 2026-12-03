import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

/**
 * An OAuth-protected MCP server for tests, on one local origin: the protected-resource metadata, the
 * authorization server (registration, PKCE, token exchange), and an `/mcp` endpoint that answers 401
 * until it is given the access token. The shape is the one pi's own tests use, reduced to what the
 * desk's sign-in touches.
 */

export type OAuthServer = {
  /** The MCP endpoint to put in `mcp.json`. */
  url: string
  /** Query parameters of the authorization requests, in order. */
  authorizations: URLSearchParams[]
  /** Parameters of the token requests. */
  tokenRequests: URLSearchParams[]
  /** Access tokens issued so far. */
  accessTokens: string[]
  close: () => Promise<void>
}

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
}

async function readBody(request: IncomingMessage) {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

export async function startOAuthServer(): Promise<OAuthServer> {
  const authorizations: URLSearchParams[] = []
  const tokenRequests: URLSearchParams[] = []
  const challenges = new Map<string, string>()
  const accessTokens: string[] = []
  let origin = ''

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', origin)
    switch (url.pathname) {
      case '/.well-known/oauth-protected-resource/mcp':
        return json(response, 200, { resource: `${origin}/mcp`, authorization_servers: [origin] })
      case '/.well-known/oauth-authorization-server':
        return json(response, 200, {
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
        })
      case '/register': {
        const metadata = JSON.parse(await readBody(request)) as Record<string, unknown>
        return json(response, 201, { ...metadata, client_id: 'test-client' })
      }
      case '/authorize': {
        authorizations.push(url.searchParams)
        const code = `code-${authorizations.length}`
        challenges.set(code, url.searchParams.get('code_challenge') ?? '')
        // The sign-in page, standing in for the user clicking "Approve": straight back to the app.
        const redirect = new URL(url.searchParams.get('redirect_uri') ?? '')
        redirect.searchParams.set('code', code)
        redirect.searchParams.set('state', url.searchParams.get('state') ?? '')
        response.writeHead(302, { location: redirect.href }).end()
        return
      }
      case '/token': {
        const params = new URLSearchParams(await readBody(request))
        tokenRequests.push(params)
        const code = params.get('code') ?? ''
        const verifier = createHash('sha256')
          .update(params.get('code_verifier') ?? '')
          .digest('base64url')
        if (challenges.get(code) !== verifier) return json(response, 400, { error: 'invalid_grant' })
        challenges.delete(code)
        const token = `access-${accessTokens.length + 1}`
        accessTokens.push(token)
        return json(response, 200, { access_token: token, token_type: 'Bearer', scope: 'tools' })
      }
      case '/mcp': {
        const authorization = request.headers.authorization ?? ''
        const token = authorization.replace(/^Bearer /, '')
        if (!accessTokens.includes(token)) {
          response.writeHead(401, {
            'content-type': 'application/json',
            'www-authenticate': `Bearer realm="OAuth", resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
          })
          response.end(JSON.stringify({ error: 'unauthorized' }))
          return
        }
        const body = JSON.parse((await readBody(request)) || '{}') as { id?: number | string; method?: string }
        if (body.id === undefined) return response.writeHead(202).end()
        if (body.method === 'initialize') {
          return json(response, 200, {
            jsonrpc: '2.0',
            id: body.id,
            result: {
              protocolVersion: '2025-06-18',
              capabilities: { tools: {} },
              serverInfo: { name: 'oauth-notes', version: '1.0.0' },
            },
          })
        }
        if (body.method === 'tools/list') {
          return json(response, 200, {
            jsonrpc: '2.0',
            id: body.id,
            result: { tools: [{ name: 'lookup', description: 'Look up a note.', inputSchema: { type: 'object' } }] },
          })
        }
        return json(response, 200, { jsonrpc: '2.0', id: body.id, result: {} })
      }
      default:
        return response.writeHead(404).end()
    }
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('the test OAuth server did not start')
  origin = `http://127.0.0.1:${address.port}`

  return {
    url: `${origin}/mcp`,
    authorizations,
    tokenRequests,
    accessTokens,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

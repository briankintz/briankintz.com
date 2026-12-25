import type { APIRoute } from 'astro'
import { handle } from '../../lib/publish'
import { isConnected, readFile, writeFile } from '../../lib/store'

// The one page that runs on request: Kruft sends the public recipes here, and the site rebuilds with them.
export const prerender = false

async function rebuild(): Promise<boolean> {
  const hook = process.env.DEPLOY_HOOK_URL
  if (!hook) return false
  const res = await fetch(hook, { method: 'POST', signal: AbortSignal.timeout(10_000) }).catch(() => null)
  return res?.ok ?? false
}

const answer: APIRoute = ({ request }) =>
  handle(request, { key: process.env.PUBLISH_KEY, isConnected, read: readFile, write: writeFile, rebuild })

export const GET = answer
export const PUT = answer

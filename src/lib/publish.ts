import { createHash, timingSafeEqual } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { fileSchema, toCookbook, type KruftFile } from './kruft.ts'

const SITE = 'https://briankintz.com'
const MAX_BYTES = 1024 * 1024

export type Deps = {
  key: string | undefined
  isConnected: () => boolean
  read: () => Promise<KruftFile | null>
  write: (file: KruftFile | null) => Promise<void>
  /** Starts a build of the site; false when that didn't work. */
  rebuild: () => Promise<boolean>
}

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })

const digest = (s: string) => createHash('sha256').update(s).digest()

/** Kruft's address for the recipes. GET: what was sent last (404: nothing yet). PUT: takes a new file. */
export async function handle(request: Request, deps: Deps): Promise<Response> {
  if (!deps.key || deps.key.length < 32 || !deps.isConnected()) return answer(503, { error: 'not-configured' })
  const sent = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''
  if (!timingSafeEqual(digest(sent), digest(deps.key))) return answer(401, { error: 'wrong-key' })
  try {
    if (request.method === 'GET') {
      const file = await deps.read()
      // `pages` tells Kruft where an entry's page is.
      return file ? answer(200, { ...file, pages: `${SITE}/cookbook/{slug}` }) : answer(404, { error: 'nothing-yet' })
    }
    return await take(request, deps)
  } catch (e) {
    console.error('Recipes address failed:', e instanceof Error ? e.name : 'error')
    return answer(502, { error: 'failed' })
  }
}

/** 200: nothing new to show. 202: a build is running. Anything else: the site and the stored file are as before. */
async function take(request: Request, deps: Deps): Promise<Response> {
  if (Number(request.headers.get('content-length')) > MAX_BYTES) return answer(413, { error: 'too-large' })
  const body = await request.arrayBuffer()
  if (body.byteLength > MAX_BYTES) return answer(413, { error: 'too-large' })
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder().decode(body))
  } catch {
    return answer(400, { error: 'invalid' })
  }
  const parsed = fileSchema.safeParse(json)
  if (!parsed.success) return answer(400, { error: 'invalid' })
  const next = toCookbook(parsed.data)
  if (next.problems.length) return answer(422, { error: 'problems', problems: next.problems.slice(0, 50) })

  const last = await deps.read()
  await deps.write(parsed.data)
  if (last && isDeepStrictEqual(shown(last), shown(parsed.data))) return answer(200, { status: 'unchanged' })
  if (await deps.rebuild()) return answer(202, { status: 'started' })
  // Back to what the site shows, so that Kruft still offers the update.
  await deps.write(last)
  return answer(502, { error: 'not-rebuilt' })
}

/** Everything the pages show; when an entry was changed isn't on them. */
const shown = (file: KruftFile) => {
  const { cookbook } = toCookbook(file)
  return { ...cookbook, recipes: cookbook.recipes.map((r) => ({ ...r, updatedAt: '' })) }
}

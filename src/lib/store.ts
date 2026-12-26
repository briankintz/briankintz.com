import { BlobNotFoundError, del, get, put } from '@vercel/blob'
import type { KruftFile } from './kruft'

// The recipes as Kruft sent them last, in the project's private Blob store.
const PATH = 'recipes.json'
const timeout = () => AbortSignal.timeout(10_000)

/** Only production is connected to the store; previews and local builds aren't. */
export const isConnected = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID)

/** Past the CDN cache, which may still hold the last version. Null when nothing was sent yet. */
export async function readFile(): Promise<KruftFile | null> {
  if (!isConnected()) return null
  try {
    const found = await get(PATH, { access: 'private', useCache: false, abortSignal: timeout() })
    return found && ((await new Response(found.stream).json()) as KruftFile)
  } catch (e) {
    if (e instanceof BlobNotFoundError) return null
    throw e
  }
}

export async function writeFile(file: KruftFile | null): Promise<void> {
  if (!file) return del(PATH, { abortSignal: timeout() })
  await put(PATH, JSON.stringify(file), {
    access: 'private',
    allowOverwrite: true,
    contentType: 'application/json',
    abortSignal: timeout(),
  })
}

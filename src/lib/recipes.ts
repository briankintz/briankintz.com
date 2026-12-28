import sample from '../data/recipes.fixture.json'
import { fileSchema, toCookbook, type Cookbook } from './kruft'
import { isConnected, readFile } from './store'

// At build time the recipes come from what Kruft sent to /api/recipes. Previews and local builds aren't connected to
// that store and show a few made-up recipes instead. If production can't read the recipes or they have problems, the
// build fails and Vercel keeps serving the last good deployment.
async function load(): Promise<Cookbook> {
  const { cookbook, problems } = toCookbook(await source())
  if (problems.length) throw new Error(`Recipes from Kruft: ${JSON.stringify(problems)}`)
  return cookbook
}

async function source() {
  if (!isConnected() && process.env.VERCEL_ENV !== 'production') return fileSchema.parse(sample)
  const file = await readFile()
  if (!file) throw new Error('No recipes: the store is not connected, or Kruft has not sent any yet')
  return file
}

let cached: Promise<Cookbook> | undefined
/** The cookbook, read once per build. */
export const cookbook = () => (cached ??= load())

export const effortDots = (effort: number) => '●'.repeat(effort) + '○'.repeat(3 - effort)

/** "Serves 4–6" → Serves / 4–6; anything else is what it makes. */
export const yieldMeta = (y: string) =>
  y.startsWith('Serves ') ? { label: 'Serves', value: y.slice(7) } : { label: 'Makes', value: y }

/** "https://www.example.com/x" → "example.com". */
export const sourceLabel = (href: string) => new URL(href).hostname.replace(/^www\./, '')

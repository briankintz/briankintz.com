import { z } from 'astro/zod'
import { toCookbook, type Cookbook } from './kruft'
import { readFile } from './store'

// At build time the recipes come from what Kruft sent to /api/recipes. Until it has sent something, and in builds
// without the store (previews, local), they come from the old address. If that's down or the data doesn't fit, the
// build fails and Vercel keeps serving the last good deployment. RECIPES_URL=fixture builds from a local sample, offline.
const RECIPES_URL = process.env.RECIPES_URL ?? 'https://app.briankintz.com/api/public/recipes'

const group = z.object({ heading: z.string().nullable(), items: z.array(z.string()) })
const recipe = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1),
  tagline: z.string().min(1),
  category: z.string(),
  effort: z.number().int().min(1).max(3),
  yield: z.string().min(1),
  tags: z.array(z.string()).max(3),
  tip: z.string().nullable(), // escaped HTML, like ingredients, steps and variations
  source: z.string().url().nullable(),
  ingredients: z.array(group).min(1),
  steps: z.array(z.object({ html: z.string(), notes: z.array(z.string()) })).min(1),
  variations: z.array(group),
  updatedAt: z.string(),
})
const cookbookSchema = z
  .object({ categories: z.array(z.string()), tags: z.array(z.string()), recipes: z.array(recipe) })
  .superRefine((d, ctx) => {
    for (const r of d.recipes) {
      if (!d.categories.includes(r.category))
        ctx.addIssue({ code: 'custom', message: `${r.slug}: unknown category "${r.category}"` })
      for (const t of r.tags)
        if (!d.tags.includes(t)) ctx.addIssue({ code: 'custom', message: `${r.slug}: unknown tag "${t}"` })
    }
  })

async function load(): Promise<Cookbook> {
  const file = await readFile()
  if (file) {
    const { cookbook, problems } = toCookbook(file)
    if (problems.length) throw new Error(`Recipes from Kruft: ${JSON.stringify(problems)}`)
    return cookbook
  }
  let raw: unknown
  if (RECIPES_URL === 'fixture') raw = (await import('../data/recipes.fixture.json')).default
  else {
    const res = await fetch(RECIPES_URL, { signal: AbortSignal.timeout(20_000) })
    if (!res.ok) throw new Error(`Recipes: ${RECIPES_URL} answered ${res.status}`)
    raw = await res.json()
  }
  const parsed = cookbookSchema.safeParse(raw)
  if (!parsed.success) throw new Error(`Recipes from ${RECIPES_URL} don't validate: ${parsed.error.message}`)
  return parsed.data // ordered by category, then title — the index and prev/next alike
}

let cached: Promise<Cookbook> | undefined
/** The cookbook, fetched once per build. */
export const cookbook = () => (cached ??= load())

export const effortDots = (effort: number) => '●'.repeat(effort) + '○'.repeat(3 - effort)

/** "Serves 4–6" → Serves / 4–6; anything else is what it makes. */
export const yieldMeta = (y: string) =>
  y.startsWith('Serves ') ? { label: 'Serves', value: y.slice(7) } : { label: 'Makes', value: y }

/** "https://www.example.com/x" → "example.com". */
export const sourceLabel = (href: string) => new URL(href).hostname.replace(/^www\./, '')

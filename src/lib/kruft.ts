import { z } from 'astro/zod'

// What Kruft sends when a collection is published: the entries as typed, plus the fields they have. This module turns
// the recipes into what the pages show, and is the only place that makes HTML from them: all text is escaped here.

const value = z.union([
  z.string().max(50_000),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.string().max(1000)).max(200),
])
export const fileSchema = z.object({
  format: z.literal('kruft.collection'),
  version: z.literal(1),
  name: z.string().max(200),
  fields: z
    .array(
      z.object({
        key: z.string().max(100),
        label: z.string().max(200),
        type: z.string().max(50),
        options: z.array(z.string().max(100)).max(200).optional(),
      }),
    )
    .max(200),
  entries: z
    .array(
      z.object({
        slug: z.string().max(100),
        title: z.string().max(300),
        tags: z.array(z.string().max(100)).max(100),
        updatedAt: z.string().max(40),
        fields: z.record(z.string().max(100), value),
      }),
    )
    .max(500),
})
export type KruftFile = z.infer<typeof fileSchema>

export type Group = { heading: string | null; items: string[] }
/** `tip`, `ingredients`, `steps` and `variations` hold HTML; everything else is plain text. */
export type Recipe = {
  slug: string
  title: string
  tagline: string
  category: string
  effort: number
  yield: string
  tags: string[]
  tip: string | null
  source: string | null
  ingredients: Group[]
  steps: { html: string; notes: string[] }[]
  variations: Group[]
  updatedAt: string
}
export type Cookbook = { categories: string[]; tags: string[]; recipes: Recipe[] }

/** Why an entry can't be shown. Kruft shows it next to the entry's title. */
export type Problem = { slug: string; field: string; message: string }

const TAGS_PER_RECIPE = 3

/** The recipes in browsing order (category, then title), or what keeps them from being shown. */
export function toCookbook(file: KruftFile): { cookbook: Cookbook; problems: Problem[] } {
  const categories = file.fields.find((f) => f.key === 'category')?.options ?? []
  const problems: Problem[] = []
  const seen = new Set<string>()
  const recipes = file.entries.map((entry) => {
    const problem = (field: string, message: string) => problems.push({ slug: entry.slug, field, message })
    const text = (key: string) => {
      const v = entry.fields[key]
      return typeof v === 'string' && v.trim() ? v.trim() : null
    }
    const needed = (key: string) => text(key) ?? (problem(key, 'is missing'), '')

    if (!/^[a-z0-9-]+$/.test(entry.slug)) problem('slug', 'may only have a to z, 0 to 9 and hyphens')
    if (seen.has(entry.slug)) problem('slug', 'is used twice')
    seen.add(entry.slug)
    if (!entry.title.trim()) problem('title', 'is missing')
    const category = needed('category')
    if (category && !categories.includes(category)) problem('category', 'is not one of the options')
    const effort = Number(entry.fields.effort)
    if (![1, 2, 3].includes(effort)) problem('effort', 'has to be 1, 2 or 3')
    const source = text('source')
    if (source && !(/^https?:\/\/[^\s"'<>]+$/i.test(source) && URL.canParse(source)))
      problem('source', 'is not a web address')
    const ingredients = readIngredients(needed('ingredients'))
    if (text('ingredients') && !ingredients.some((g) => g.items.length)) problem('ingredients', 'is missing')
    const steps = readSteps(needed('steps'))
    if (text('steps') && !steps.length) problem('steps', 'is missing')
    const tip = text('tip')

    return {
      slug: entry.slug,
      title: entry.title.trim(),
      tagline: needed('tagline'),
      category,
      effort,
      yield: needed('yield'),
      tags: [...entry.tags].sort().slice(0, TAGS_PER_RECIPE),
      tip: tip && html(tip),
      source,
      ingredients,
      steps,
      variations: readBlocks(text('variations') ?? ''),
      updatedAt: entry.updatedAt,
    }
  })
  recipes.sort(
    (a, b) => categories.indexOf(a.category) - categories.indexOf(b.category) || a.title.localeCompare(b.title, 'en'),
  )
  return { cookbook: { categories, tags: [...new Set(recipes.flatMap((r) => r.tags))].sort(), recipes }, problems }
}

const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

/** One ingredient per line. "For the sauce:" and "### Sauce" start a group. */
function readIngredients(text: string): Group[] {
  const groups: Group[] = []
  for (const line of lines(text).map((l) => l.replace(/^[-*•]\s*/, ''))) {
    if (!line) continue
    const heading = /^#{1,6}\s+(.+?):?$/.exec(line)?.[1] ?? (line.endsWith(':') ? line.slice(0, -1) : null)
    if (heading) groups.push({ heading: html(heading, false), items: [] })
    else {
      if (!groups.length) groups.push({ heading: null, items: [] })
      groups.at(-1)!.items.push(html(line, false))
    }
  }
  return groups
}

/** One step per line, without the number it was typed with. Lines that start with ">" are notes on the step above. */
function readSteps(text: string): Recipe['steps'] {
  const steps: Recipe['steps'] = []
  for (const line of lines(text)) {
    if (line.startsWith('>')) {
      const note = line.slice(1).trim()
      if (!note) continue
      if (steps.length) steps.at(-1)!.notes.push(html(note))
      else steps.push({ html: html(note), notes: [] })
    } else {
      const step = line.replace(/^(?:\d+[.)]|[-*•](?!\*))\s*/, '')
      if (step) steps.push({ html: html(step), notes: [] })
    }
  }
  return steps
}

/** Lines under optional headings, e.g. variations. */
function readBlocks(text: string): Group[] {
  const blocks: Group[] = []
  for (const line of lines(text)) {
    const heading = /^#{1,6}\s+(.+?):?$/.exec(line)?.[1] ?? /^([^-*•].{0,60}):$/.exec(line)?.[1]
    if (heading) blocks.push({ heading: html(heading.trim()), items: [] })
    else {
      if (!blocks.length) blocks.push({ heading: null, items: [] })
      blocks.at(-1)!.items.push(html(line.replace(/^[-*•](?!\*)\s*/, '')))
    }
  }
  return blocks
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITIES[c])

/** Curly quotes and a real ellipsis: it’s, ‘x’, “x”, … */
const smart = (s: string) =>
  s
    .replace(/\.\.\./g, '…')
    .replace(/(^|[\s([{\u2014-])'/g, '$1‘')
    .replace(/'/g, '’')
    .replace(/(^|[\s([{\u2014-])"/g, '$1“')
    .replace(/"/g, '”')
const plain = (s: string) => escape(smart(s))

const INLINE = /\*\*(.+?)\*\*|(?<![\w*])_(.+?)_(?!\w)|(?<!\*)\*(?!\*)([^*]+?)\*|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g

/** **bold**, _italic_, *italic* and [text](https://…). Anything else, http links included, stays as typed. */
export function html(text: string, links = true): string {
  let out = ''
  let at = 0
  for (const m of text.matchAll(INLINE)) {
    out += plain(text.slice(at, m.index))
    const italic = m[2] ?? m[3]
    if (m[1] !== undefined) out += `<strong>${plain(m[1])}</strong>`
    else if (italic !== undefined) out += `<em>${plain(italic)}</em>`
    else out += links ? `<a href="${escape(m[5])}">${plain(m[4])}</a>` : plain(m[0])
    at = m.index + m[0].length
  }
  return out + plain(text.slice(at))
}

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { html, toCookbook, type KruftFile } from './kruft.ts'
import { handle, type Deps } from './publish.ts'

const entry = {
  slug: 'pancakes',
  title: 'Pancakes',
  tags: ['sweet', 'quick', 'b', 'a'],
  updatedAt: '2026-12-25T08:00:00.000Z',
  fields: {
    category: 'Breakfast',
    tagline: 'Sunday',
    effort: 1,
    yield: 'Serves 2',
    ingredients: '## Batter\n- 2 eggs\n- 200 g flour\nTo serve:\nsyrup',
    steps: '1. Whisk **well**.\n> Rest it, it\'s "worth it"...\n2) Fry.',
    tip: null,
  } as Record<string, string | number | null>,
}
const file = (over: Partial<typeof entry> = {}, fields = {}): KruftFile => ({
  format: 'kruft.collection',
  version: 1,
  name: 'Recipes',
  fields: [{ key: 'category', label: 'Category', type: 'enum', options: ['Breakfast', 'Desserts'] }],
  entries: [{ ...entry, ...over, fields: { ...entry.fields, ...fields } }],
})

test('a recipe is read as in Kruft', () => {
  const { cookbook, problems } = toCookbook(file())
  assert.deepEqual(problems, [])
  const [r] = cookbook.recipes
  assert.deepEqual(r.ingredients, [
    { heading: 'Batter', items: ['2 eggs', '200 g flour'] },
    { heading: 'To serve', items: ['syrup'] },
  ])
  assert.deepEqual(r.steps, [
    { html: 'Whisk <strong>well</strong>.', notes: ['Rest it, it’s “worth it”…'] },
    { html: 'Fry.', notes: [] },
  ])
  assert.deepEqual(r.tags, ['a', 'b', 'quick'])
  assert.equal(r.tip, null)
})

test('text never becomes markup', () => {
  for (const nasty of [
    '<script>alert(1)</script>',
    '**<img src=x onerror=alert(1)>**',
    '[x"><script>](https://a.b/"onclick="x)',
    '_<b>_ & <a href="javascript:alert(1)">x</a>',
    '[a](javascript:alert(1))',
  ])
    for (const links of [true, false]) {
      const rest = html(nasty, links).replace(/<\/?(?:strong|em)>|<a href="https:\/\/[^\s"'<>]+">|<\/a>/g, '')
      assert.doesNotMatch(rest, /[<>"]/, nasty)
    }
})

test('what is missing or wrong is named', () => {
  const fields = (f: KruftFile) => toCookbook(f).problems.map((p) => p.field)
  assert.deepEqual(fields(file({ title: ' ' })), ['title'])
  assert.deepEqual(fields(file({ slug: '../x' })), ['slug'])
  for (const [key, bad] of [
    ['tagline', ''],
    ['category', 'Other'],
    ['effort', 4],
    ['yield', null],
    ['ingredients', 'Only a heading:'],
    ['steps', '1.'],
    ['source', 'javascript:alert(1)'],
    ['source', 'https://example.com:99999/x'],
  ] as const)
    assert.deepEqual(fields(file({}, { [key]: bad })), [key], key)
  const two = file()
  two.entries.push(two.entries[0])
  assert.deepEqual(fields(two), ['slug'])
})

const key = 'k'.repeat(44)
function site(over: Partial<Deps> = {}) {
  const state = { stored: null as KruftFile | null, builds: 0 }
  const deps: Deps = {
    key,
    isConnected: () => true,
    read: async () => state.stored,
    write: async (f) => void (state.stored = f),
    rebuild: async () => (state.builds++, true),
    ...over,
  }
  const call = (method: string, body?: unknown, auth = `Bearer ${key}`) =>
    handle(
      new Request('https://x/api/recipes', {
        method,
        headers: { authorization: auth },
        body: typeof body === 'string' ? body : body && JSON.stringify(body),
      }),
      deps,
    )
  return { state, call }
}

test('only the key opens the address', async () => {
  const { state, call } = site()
  for (const auth of ['', 'Bearer ', 'Bearer wrong', key, `Basic ${key}`])
    for (const method of ['GET', 'PUT'])
      assert.equal((await call(method, method === 'PUT' ? file() : undefined, auth)).status, 401)
  assert.equal(state.stored, null)
  for (const bad of [undefined, '', 'short'])
    assert.equal((await site({ key: bad }).call('GET', undefined, `Bearer ${bad}`)).status, 503)
  assert.equal((await site({ isConnected: () => false }).call('GET')).status, 503)
})

test('a new file starts a build, the same one does not', async () => {
  const { state, call } = site()
  assert.equal((await call('GET')).status, 404)
  assert.equal((await call('PUT', file())).status, 202)
  assert.equal((await call('PUT', file({ updatedAt: 'later' }))).status, 200)
  assert.equal(state.builds, 1)
  assert.deepEqual(await (await call('GET')).json(), {
    ...file({ updatedAt: 'later' }),
    pages: 'https://briankintz.com/cookbook/{slug}',
  })
  assert.equal((await call('PUT', { ...file(), entries: [] })).status, 202)
})

test('a refused or failed update changes nothing', async () => {
  const { state, call } = site()
  await call('PUT', file())
  for (const [body, status] of [
    ['{', 400],
    [{ ...file(), version: 2 }, 400],
    [file({}, { effort: 9 }), 422],
    ['x'.repeat(1024 * 1024 + 1), 413],
  ] as const)
    assert.equal((await call('PUT', body)).status, status)
  assert.deepEqual(state.stored, file())

  const broken = site({ rebuild: async () => false })
  broken.state.stored = file()
  assert.equal((await broken.call('PUT', file({ title: 'New' }))).status, 502)
  assert.deepEqual(broken.state.stored, file())
})

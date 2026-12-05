import { test, expect } from '@playwright/test'

const titles = ['Hello', 'Hello', 'Asking for directions around town']
const families = [['Greetings', 4], ['Farewells', 4], ['Numbers', 2]]

const pane = page => page.locator('#content-pane')
const tabs = page => page.locator('[data-region="deck-tabs"] [role="tab"]')
const tab = (page, name) => page.getByRole('tab', { name, exact: true })
const bookPage = (page, key) => page.locator(`.book-page[data-tab="${key}"]`)
const sectionTitles = locator => locator.locator('.book-group [data-region="section-title"]')
const reader = page => page.locator('[data-region="textbook-reader"]')
const isFocused = locator => locator.evaluate(el => el === document.activeElement)
const spoken = page => page.evaluate(() => window.__spoken)

test.beforeEach(async ({ page }) => {
  // Records what the app hands to the browser's speech engine.
  await page.addInitScript(() => {
    window.__spoken = []
    window.speechSynthesis.speak = utterance => { window.__spoken.push(utterance.text) }
    window.speechSynthesis.cancel = () => { window.__spoken.length = 0 }
  })
  await page.goto('/')
  await page.waitForFunction(() => !!window.__loudmouth?.ui)
  await page.evaluate(async ({ titles, families }) => {
    const { db, ui } = window.__loudmouth
    const phrase = (text, translation) => ({ id: crypto.randomUUID(), card: { type: 'phrase', lang: 'es', text, translation } })
    const groups = titles.map((title, g) => ({
      id: crypto.randomUUID(),
      title,
      thingsToSay: Array.from({ length: 8 }, (_, index) => {
        const repeated = g === 0 && index < 2
        return repeated
          ? phrase('Hola de nuevo', index === 0 ? 'Hello again' : 'Hi again')
          : phrase(`Hola ${g}-${index}`, `Hello ${g}-${index}`)
      }),
      likelyExchanges: Array.from({ length: 4 }, (_, e) => ({
        id: crypto.randomUUID(),
        title: `Exchange ${g}-${e}`,
        lines: Array.from({ length: 4 }, (_, t) => ({
          speaker: t % 2 ? 'partner' : 'you',
          responses: Array.from({ length: t === 1 ? 2 : 1 }, (_, r) => phrase(`Frase ${g}-${e}-${t}-${r}`, `Line ${g}-${e}-${t}-${r}`)),
        })),
      })),
      words: families.map(([familyTitle, size], f) => ({
        id: crypto.randomUUID(),
        title: familyTitle,
        items: Array.from({ length: size }, (_, w) => ({
          card: { type: 'word', lang: 'es', text: `palabra ${g}-${f}-${w}`, translation: `word ${g}-${f}-${w}`, partOfSpeech: 'noun', senseKey: `sense-${g}-${f}-${w}` },
        })),
      })),
      exampleConversation: [
        { ...phrase(`Hola ${g}.`, 'Hello.'), speaker: 'you' },
        { ...phrase(`Buenos días ${g}.`, 'Good morning.'), speaker: 'partner' },
      ],
    }))
    const deck = await db.commitPhrasebook({ name: 'Gesture check', lang: 'es', groups, selectedIndexes: groups.map((_, index) => index) })
    document.body.dataset.gestureDeckId = deck.id
    ui.transition('content/select-deck', { id: deck.id })
    if (ui.get('shell').exposed === 'background') ui.transition('shell/toggle')
  }, { titles, families })
  await expect(tabs(page)).toHaveCount(4)
  await page.waitForFunction(() => document.querySelector('#content-pane').getBoundingClientRect().left === 0)
})

async function swipe(page, from, to, { cancel = false } = {}) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from[0], y: from[1] }] })
  for (let i = 1; i <= 12; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from[0] + (to[0] - from[0]) * i / 12, y: from[1] + (to[1] - from[1]) * i / 12 }] })
    await page.waitForTimeout(25)
  }
  await cdp.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

test('category tabs show topic-aware sections and follow clicks and arrow keys', async ({ page }) => {
  await expect(tabs(page)).toHaveText(['Words', 'Phrases', 'Exchanges', 'Conversation'])
  await expect(tab(page, 'Words')).toHaveAttribute('aria-selected', 'true')
  const words = bookPage(page, 'words')
  await expect(sectionTitles(words)).toHaveText(titles.flatMap(() => families.map(([title]) => title)))
  await expect(words.locator('.book-group').nth(3).locator('.card-term-english').first()).toHaveText('word 1-0-0')
  await expect(words.locator('.book-group').first().locator('.card-row')).toHaveCount(4)

  await tab(page, 'Phrases').click()
  await expect(reader(page)).toHaveAttribute('data-active-tab', 'phrases')
  const phrases = bookPage(page, 'phrases')
  await expect(phrases).toBeVisible()
  await expect(words).toBeHidden()
  // Topics with the same title stay separate sections.
  await expect(sectionTitles(phrases)).toHaveText(titles)
  await expect(phrases.locator('.book-group').nth(1).locator('.card-term-english').first()).toHaveText('Hello 1-0')

  await page.keyboard.press('ArrowRight')
  await expect(tab(page, 'Exchanges')).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => isFocused(tab(page, 'Exchanges'))).toBe(true)
  await page.keyboard.press('End')
  await expect(tab(page, 'Conversation')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Home')
  await expect(tab(page, 'Words')).toHaveAttribute('aria-selected', 'true')
  await expect(words).toBeVisible()
})

test('exchanges keep alternatives inside their turn and play each turn’s first option', async ({ page }) => {
  await tab(page, 'Exchanges').click()
  const exchanges = bookPage(page, 'exchanges')
  await expect(exchanges.locator('.book-group')).toHaveCount(12)
  const first = exchanges.locator('.book-group').first()
  await expect(first.locator('[data-region="section-title"]')).toHaveText('Exchange 0-0')
  await expect(first.locator('.card-turn')).toHaveCount(4)
  const options = first.locator('.card-turn').nth(1)
  await expect(options).toHaveAttribute('data-speaker', 'partner')
  await expect(options.locator('.card-term-english')).toHaveText(['Line 0-0-1-0', 'Line 0-0-1-1'])
  await expect(first.locator('.card-option-separator')).toHaveCount(1)

  await first.getByRole('button', { name: 'Play exchange: Exchange 0-0' }).click()
  expect(await spoken(page)).toEqual(['Frase 0-0-0-0', 'Frase 0-0-1-0', 'Frase 0-0-2-0', 'Frase 0-0-3-0'])

  // Conversation lines are a dialogue, not alternatives.
  await tab(page, 'Conversation').click()
  const conversation = bookPage(page, 'conversation').locator('.book-group').first()
  await expect(conversation.locator('.card-term-english')).toHaveText(['Hello.', 'Good morning.'])
  expect(await conversation.locator('[data-speaker]').evaluateAll(rows => rows.map(row => row.dataset.speaker))).toEqual(['you', 'partner'])
  await expect(bookPage(page, 'conversation').locator('.card-option-separator')).toHaveCount(0)
})

test('a word row speaks, a phrase row opens its breakdown, and the speak button only speaks', async ({ page }) => {
  await bookPage(page, 'words').locator('.card-row').first().click()
  expect(await spoken(page)).toEqual(['palabra 0-0-0'])

  await tab(page, 'Phrases').click()
  const row = bookPage(page, 'phrases').locator('.card-row-wrapper').nth(2)
  await row.getByRole('button', { name: 'Play pronunciation: Hello 0-2' }).click()
  expect(await spoken(page)).toEqual(['Hola 0-2'])
  expect(await page.evaluate(() => window.__loudmouth.ui.get('details'))).toBeNull()

  const key = await row.getAttribute('data-entry-key')
  await row.getByRole('button', { name: 'Phrase details: Hello 0-2' }).click()
  await expect.poll(() => page.evaluate(() => window.__loudmouth.ui.get('details')?.entry.key)).toBe(key)
})

test('a left swipe reveals the star; Starred appears and In context returns to the entry’s category', async ({ page }) => {
  await tab(page, 'Phrases').click()
  const wrapper = bookPage(page, 'phrases').locator('.book-group').nth(2).locator('.card-row-wrapper').nth(5)
  const key = await wrapper.getAttribute('data-entry-key')
  await wrapper.scrollIntoViewIfNeeded()
  const box = await wrapper.boundingBox()
  const y = box.y + box.height / 2
  await swipe(page, [box.x + box.width - 40, y], [box.x + box.width - 160, y])
  await expect(wrapper).toHaveClass(/card-row-wrapper--swiped/)
  await expect.poll(() => page.evaluate(() => window.__loudmouth.ui.get('shell').exposed)).toBe('foreground')
  await wrapper.getByRole('button', { name: 'Star: Hello 2-5' }).click()
  await expect(tab(page, 'Starred, 1 card')).toBeVisible()
  await expect(wrapper.locator('.card-star')).toHaveAttribute('aria-pressed', 'true')

  await tab(page, 'Starred, 1 card').click()
  const starred = bookPage(page, 'starred')
  await expect(starred.getByRole('button', { name: 'Review starred cards' })).toBeEnabled()
  await expect(starred.locator('.starred-context')).toHaveText('Asking for directions around town')
  await starred.getByRole('button', { name: 'In context ›' }).click()
  await expect(tab(page, 'Phrases')).toHaveAttribute('aria-selected', 'true')
  const row = bookPage(page, 'phrases').locator(`.card-row-wrapper[data-entry-key="${key}"]`)
  await expect(row).toHaveClass(/card-flash/)
  await expect(row).toBeInViewport()
  expect(await reader(page).evaluate(el => el.scrollTop)).toBeGreaterThan(0)
})

test('switching tabs keeps pinned tabs pinned instead of returning to the illustration', async ({ page }) => {
  const bar = page.locator('[data-region="deck-tabs"]')
  const top = (await bar.boundingBox()).y
  await reader(page).evaluate(el => { el.scrollTop = 1200 })
  await expect.poll(async () => (await bar.boundingBox()).y).toBeLessThan(top)
  const pinned = (await bar.boundingBox()).y
  await tab(page, 'Conversation').click()
  await expect.poll(async () => (await bar.boundingBox()).y).toBe(pinned)
  await expect(pane(page).locator('[data-region="content-body"]')).toHaveClass(/phrasebook--collapsed/)
})

test('the title header collapses past 150px of reading and expands below 110px', async ({ page }) => {
  const body = page.locator('#content-pane [data-region="content-body"]')
  const scrollTo = top => reader(page).evaluate((el, top) => { el.scrollTop = top }, top)
  expect(await reader(page).evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(200)
  await scrollTo(140)
  await page.waitForTimeout(100)
  await expect(body).not.toHaveClass(/phrasebook--collapsed/)
  await scrollTo(200)
  await expect(body).toHaveClass(/phrasebook--collapsed/)
  await scrollTo(130)
  await page.waitForTimeout(100)
  await expect(body).toHaveClass(/phrasebook--collapsed/)
  await scrollTo(100)
  await expect(body).not.toHaveClass(/phrasebook--collapsed/)
})

test('reordering one topic’s key phrases from Settings keeps repeated occurrences distinct through Done and reload', async ({ page }) => {
  await tab(page, 'Phrases').click()
  const phrases = bookPage(page, 'phrases')
  const [groupId, otherGroupId] = await phrases.locator('.card-stack[data-reorder-region]').evaluateAll(stacks =>
    stacks.slice(0, 2).map(stack => stack.dataset.reorderRegion.split(':')[1]))
  const rows = phrases.locator(`[data-reorder-region="thingsToSay:${groupId}"] > .card-row-wrapper`)
  const otherRows = phrases.locator(`[data-reorder-region="thingsToSay:${otherGroupId}"] > .card-row-wrapper`)
  const keysOf = locator => locator.evaluateAll(elements => elements.map(row => row.dataset.entryKey))
  await expect(rows).toHaveCount(8)
  const otherKeys = await keysOf(otherRows)
  const repeated = await rows.evaluateAll(elements => elements.slice(0, 2).map(row => ({ cardId: row.dataset.cardId, entryKey: row.dataset.entryKey })))
  expect(repeated[0].cardId).toBe(repeated[1].cardId)
  expect(repeated[0].entryKey).not.toBe(repeated[1].entryKey)
  await expect(rows.nth(0).locator('.card-term-english')).toHaveText('Hello again')
  await expect(rows.nth(1).locator('.card-term-english')).toHaveText('Hi again')

  await page.getByRole('button', { name: 'Phrasebook settings' }).click()
  await page.locator('#ds-reorder-row').click()
  await expect(pane(page)).toHaveAttribute('data-edit-mode', '')
  const first = await rows.nth(0).boundingBox()
  const second = await rows.nth(1).boundingBox()
  const lane = await page.locator('#reorder-handle').boundingBox()
  expect(first.y + first.height / 2).toBeGreaterThan(lane.y)
  await swipe(page, [lane.x + lane.width / 2, first.y + first.height / 2], [lane.x + lane.width / 2, second.y + second.height])
  const keys = await keysOf(rows)
  expect(keys.indexOf(repeated[0].entryKey)).toBeGreaterThan(0)
  expect(keys).toHaveLength(8)
  expect(new Set(keys).size).toBe(8)
  expect(await keysOf(otherRows)).toEqual(otherKeys)

  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(pane(page)).not.toHaveAttribute('data-edit-mode')
  await expect(tab(page, 'Phrases')).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => keysOf(rows)).toEqual(keys)
  const id = await page.evaluate(() => document.body.dataset.gestureDeckId)
  await expect.poll(() => page.evaluate(async ({ deckId, groupId }) => {
    const entries = await window.__loudmouth.db.getCards(deckId)
    return entries
      .filter(entry => entry.occurrence?.groupId === groupId && entry.occurrence.section === 'thingsToSay')
      .map(entry => entry.key)
  }, { deckId: id, groupId })).toEqual(keys)

  await page.reload()
  await page.waitForFunction(() => !!window.__loudmouth?.ui)
  await page.evaluate(id => {
    const { ui } = window.__loudmouth
    ui.transition('content/select-deck', { id })
    ui.transition('content/reload-deck')
    if (ui.get('shell').exposed === 'background') ui.transition('shell/toggle')
  }, id)
  await expect(tabs(page)).toHaveCount(4)
  await expect.poll(() => keysOf(rows)).toEqual(keys)
  await expect.poll(() => keysOf(otherRows)).toEqual(otherKeys)
})

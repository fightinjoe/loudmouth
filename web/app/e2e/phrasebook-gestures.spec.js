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
  await expect(tabs(page)).toHaveText(['Phrases', 'Words', 'Exchanges', 'Conversation'])
  await expect(tab(page, 'Phrases')).toHaveAttribute('aria-selected', 'true')
  const phrases = bookPage(page, 'phrases')
  // Topics with the same title stay separate sections.
  await expect(sectionTitles(phrases)).toHaveText(titles)
  await expect(phrases.locator('.book-group').nth(1).locator('.card-term-english').first()).toHaveText('Hello 1-0')

  await tab(page, 'Words').click()
  await expect(reader(page)).toHaveAttribute('data-active-tab', 'words')
  const words = bookPage(page, 'words')
  await expect(words).toBeVisible()
  await expect(phrases).toBeHidden()
  await expect(sectionTitles(words)).toHaveText(titles.flatMap(() => families.map(([title]) => title)))
  await expect(words.locator('.book-group').nth(3).locator('.card-term-english').first()).toHaveText('word 1-0-0')
  await expect(words.locator('.book-group').first().locator('.card-row')).toHaveCount(4)

  await page.keyboard.press('ArrowRight')
  await expect(tab(page, 'Exchanges')).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => isFocused(tab(page, 'Exchanges'))).toBe(true)
  await page.keyboard.press('End')
  await expect(tab(page, 'Conversation')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Home')
  await expect(tab(page, 'Phrases')).toHaveAttribute('aria-selected', 'true')
  await expect(phrases).toBeVisible()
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

  await expect(first.locator('.book-group-actions')).toBeHidden()
  await first.locator('.book-group-label').click()
  await expect(first).toHaveAttribute('data-group-state', 'expanded')
  await expect(first.locator('.book-group-actions')).toBeVisible()
  const starBox = await first.locator('.book-group-star').boundingBox()
  const speakBox = await first.locator('.book-group-speak').boundingBox()
  expect(starBox.x).toBeLessThan(speakBox.x)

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
  await tab(page, 'Words').click()
  await bookPage(page, 'words').locator('.card-row').first().click()
  expect(await spoken(page)).toEqual(['palabra 0-0-0'])

  await tab(page, 'Phrases').click()
  const firstGroup = bookPage(page, 'phrases').locator('.book-group').first()
  await expect(firstGroup).toHaveAttribute('data-group-state', 'peek')
  await expect(firstGroup.locator('.book-group-more')).toHaveText('+ 6 more phrases')
  await firstGroup.locator('.book-group-more').click()
  await expect(firstGroup).toHaveAttribute('data-group-state', 'expanded')
  const row = bookPage(page, 'phrases').locator('.card-row-wrapper').nth(2)
  await row.getByRole('button', { name: 'Play pronunciation: Hello 0-2' }).click()
  expect(await spoken(page)).toEqual(['Hola 0-2'])
  expect(await page.evaluate(() => window.__loudmouth.ui.get('details'))).toBeNull()

  const key = await row.getAttribute('data-entry-key')
  await row.getByRole('button', { name: 'Phrase details: Hello 0-2' }).click()
  await expect.poll(() => page.evaluate(() => window.__loudmouth.ui.get('details')?.entry.key)).toBe(key)
})

test('groups default to peek on the first section and collapsed on others, toggling collapsed/peek -> expanded -> collapsed', async ({ page }) => {
  await tab(page, 'Words').click()
  const words = bookPage(page, 'words')
  const first = words.locator('.book-group').first()
  const second = words.locator('.book-group').nth(1)
  await expect(first).toHaveAttribute('data-group-state', 'peek')
  await expect(second).toHaveAttribute('data-group-state', 'collapsed')
  await expect(first.locator('.card-row-wrapper:visible')).toHaveCount(2)
  await expect(first.locator('.book-group-more')).toBeVisible()
  await expect(first.locator('.book-group-more')).toHaveText('+ 2 more words')
  expect(await first.locator('.card-stack').evaluate(el => getComputedStyle(el).borderBottomLeftRadius)).toBe('0px')
  await expect(second.locator('.book-group-body')).toBeHidden()
  await expect(first.locator('.book-group-chevron')).toBeVisible()
  await expect(first.locator('.book-group-unfold')).toHaveCount(0)

  // Tapping the more row expands peek to show all cards and restores rounded bottom corners.
  await first.locator('.book-group-more').click()
  await expect(first).toHaveAttribute('data-group-state', 'expanded')
  await expect(first.locator('.card-row-wrapper:visible')).toHaveCount(4)
  await expect(first.locator('.book-group-more')).toBeHidden()
  expect(await first.locator('.card-stack').evaluate(el => getComputedStyle(el).borderBottomLeftRadius)).toBe('20px')

  // collapsed -> expanded -> collapsed (peek is initial-only)
  const secondLabel = second.locator('.book-group-label')
  await secondLabel.click()
  await expect(second).toHaveAttribute('data-group-state', 'expanded')
  await expect(second.locator('.book-group-body')).toBeVisible()
  await expect(second.locator('.card-row-wrapper:visible')).toHaveCount(4)
  await secondLabel.click()
  await expect(second).toHaveAttribute('data-group-state', 'collapsed')
  await expect(second.locator('.book-group-body')).toBeHidden()
})

test('a left swipe reveals the star; Star FAB opens Stars pane and swipe In context returns to the entry’s category', async ({ page }) => {
  await tab(page, 'Phrases').click()
  const readerBox = await reader(page).boundingBox()
  const cx = readerBox.x + readerBox.width / 2
  // Past the 150 px collapse point, as native scrolling would take a reader.
  await swipe(page, [cx, readerBox.y + 640], [cx, readerBox.y + 340])
  await expect(reader(page)).toHaveAttribute('data-header-state', 'collapsed')
  const group = bookPage(page, 'phrases').locator('.book-group').nth(2)
  await expect(group).toHaveAttribute('data-group-state', 'collapsed')
  await group.locator('.book-group-label').click()
  await expect(group).toHaveAttribute('data-group-state', 'expanded')
  const wrapper = group.locator('.card-row-wrapper').nth(5)
  const key = await wrapper.getAttribute('data-entry-key')
  await wrapper.scrollIntoViewIfNeeded()
  const box = await wrapper.boundingBox()
  const y = box.y + box.height / 2
  await swipe(page, [box.x + box.width - 40, y], [box.x + box.width - 160, y])
  await expect(wrapper).toHaveClass(/card-row-wrapper--swiped/)
  await expect.poll(() => page.evaluate(() => window.__loudmouth.ui.get('shell').exposed)).toBe('foreground')
  await wrapper.getByRole('button', { name: 'Star: Hello 2-5' }).click()
  const fab = page.locator('[data-region="stars-fab"]')
  await expect(fab).toHaveAttribute('data-empty', 'false')
  await expect(fab).toHaveAccessibleName('Open 1 Star')
  await expect(wrapper.locator('.card-star')).toHaveAttribute('aria-pressed', 'true')
  // Collapse group again so In context proves it expands directly to expanded.
  await group.locator('.book-group-label').click()
  await expect(group).toHaveAttribute('data-group-state', 'collapsed')

  await fab.click()
  const panel = page.locator('.stars-panel')
  await expect(panel).toBeVisible()
  await expect(panel.locator('[data-region="stars-title"]')).toHaveText('1 Star')
  await expect(panel.locator('[data-region="stars-mode-switch"]')).toBeEnabled()
  await expect(panel.locator('.starred-context')).toHaveText('Asking for directions around town')
  // Toggle Words <-> Cards review switch ON and confirm existing Review card mounts, then back OFF.
  await panel.locator('[data-region="stars-mode-switch"]').click()
  await expect(panel.locator('[data-region="stars-mode-switch"]')).toHaveAttribute('aria-checked', 'true')
  await expect(panel.locator('.review-card')).toBeVisible()
  await panel.locator('[data-region="stars-mode-switch"]').click()
  await expect(panel.locator('[data-region="stars-mode-switch"]')).toHaveAttribute('aria-checked', 'false')

  // Swipe the starred card left inside the Stars action pane to reveal In context & Remove.
  const sheetCard = panel.locator('.card-row-wrapper--stars-actions').first()
  const sheetBox = await sheetCard.boundingBox()
  const sy = sheetBox.y + sheetBox.height / 2
  await swipe(page, [sheetBox.x + sheetBox.width - 30, sy], [sheetBox.x + sheetBox.width - 180, sy])
  await expect(sheetCard).toHaveClass(/card-row-wrapper--swiped/)
  await sheetCard.locator('[data-action="stars/in-context"]').click()
  await expect(panel).toHaveCount(0)
  await expect(tab(page, 'Phrases')).toHaveAttribute('aria-selected', 'true')
  await expect(group).toHaveAttribute('data-group-state', 'expanded')
  const row = bookPage(page, 'phrases').locator(`.card-row-wrapper[data-entry-key="${key}"]`)
  await expect(row).toHaveClass(/card-flash/)
  await expect(row).toBeInViewport()
  await expect(pane(page).locator('[data-region="content-body"]')).toHaveClass(/phrasebook--collapsed/)
  expect(await reader(page).evaluate(el => el.scrollTop)).toBeGreaterThanOrEqual(await pinnedAt(page))
})

/** Scroll offset at which the category tabs pin under the slim bar. */
const pinnedAt = page => page.evaluate(() => {
  const lead = document.querySelector('.phrasebook-lead')
  const bar = document.querySelector('[data-region="book-header"]')
  return Math.round(lead.offsetHeight - bar.offsetHeight)
})
const settledScrollTop = async page => {
  let last = -1
  await expect.poll(async () => {
    const top = await reader(page).evaluate(el => el.scrollTop)
    const settled = top === last
    last = top
    return settled
  }, { intervals: [100] }).toBe(true)
  return last
}

test('switching tabs keeps pinned tabs pinned instead of returning to the illustration', async ({ page }) => {
  const bar = page.locator('[data-region="deck-tabs"]')
  const top = (await bar.boundingBox()).y
  const box = await reader(page).boundingBox()
  const cx = box.x + box.width / 2
  const startY = box.y + Math.min(box.height - 80, 620)
  await swipe(page, [cx, startY], [cx, startY - 300])
  await expect.poll(async () => (await bar.boundingBox()).y).toBeLessThan(top)
  await reader(page).evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect(pane(page).locator('[data-region="content-body"]')).toHaveClass(/phrasebook--collapsed/)
  const pinned = Math.round((await bar.boundingBox()).y)
  await tab(page, 'Conversation').click()
  await expect.poll(async () => Math.round((await bar.boundingBox()).y)).toBe(pinned)
  await expect(pane(page).locator('[data-region="content-body"]')).toHaveClass(/phrasebook--collapsed/)
  expect(await reader(page).evaluate(el => el.scrollTop)).toBe(await pinnedAt(page))
})

test('the page scrolls natively like the library, with 0.5x parallax, a bubble-to-bar crossfade and pinned tabs', async ({ page }) => {
  const body = page.locator('#content-pane [data-region="content-body"]')
  const bubble = page.locator('.phrasebook-lead .phrasebook-bubble-wrap')
  const pill = page.locator('.phrasebook-lead .phrasebook-language')
  const art = page.locator('.phrasebook-lead .phrasebook-art')
  const minibar = page.locator('.phrasebook-minibar')
  const bubbleBox = await bubble.boundingBox()
  const pillBox = await pill.boundingBox()
  // Language pill sits cleanly below the bubble body and to the right of the tail.
  expect(pillBox.y).toBeGreaterThanOrEqual(bubbleBox.y + bubbleBox.height * 0.72)
  expect(pillBox.x).toBeGreaterThan(bubbleBox.x + bubbleBox.width * 0.45)

  const box = await reader(page).boundingBox()
  const cx = box.x + box.width / 2
  const startY = box.y + Math.min(box.height - 80, 640)
  const artOffset = () => art.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m42)

  // A short swipe scrolls the page itself (no detent): the artwork follows at half speed.
  await swipe(page, [cx, startY], [cx, startY - 60])
  const y = await settledScrollTop(page)
  expect(y).toBeGreaterThan(0)
  expect(Math.abs(await artOffset() - y / 2)).toBeLessThanOrEqual(0.5)

  // At the pinning point the bubble has faded out, the slim bar is in, and the tabs sit under it.
  const snapY = await pinnedAt(page)
  await reader(page).evaluate((el, top) => { el.scrollTop = top }, snapY)
  await expect(reader(page)).toHaveAttribute('data-header-state', 'collapsed')
  await expect(body).toHaveClass(/phrasebook--collapsed/)
  await expect.poll(artOffset).toBe(snapY / 2)
  await expect(minibar).toHaveCSS('opacity', '1')
  await expect(bubble).toHaveCSS('opacity', '0')
  const tabsBox = await page.locator('[data-region="deck-tabs"]').boundingBox()
  const barBox = await page.locator('[data-region="book-header"]').boundingBox()
  expect(Math.round(tabsBox.y)).toBe(Math.round(barBox.y + barBox.height))

  // Swiping down from there scrolls back to the illustration.
  await swipe(page, [cx, box.y + 220], [cx, box.y + 620])
  await expect.poll(() => reader(page).evaluate(el => el.scrollTop)).toBeLessThan(110)
  await expect(reader(page)).toHaveAttribute('data-header-state', 'expanded')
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

test('phrasebook base color themes bubble, language pill, selected tab, and group titles', async ({ page }) => {
  const sampleTheme = async (color) => {
    await page.evaluate((nextColor) => {
      const readerEl = document.querySelector('[data-region="textbook-reader"]')
      const bodyEl = document.querySelector('[data-region="content-body"]')
      readerEl.dataset.phrasebookColor = nextColor
      bodyEl.dataset.phrasebookColor = nextColor
    }, color)
    return page.evaluate(() => {
      const top = getComputedStyle(document.querySelector('.phrasebook-bubble-top')).stopColor
      const bottom = getComputedStyle(document.querySelector('.phrasebook-bubble-bottom')).stopColor
      const title = getComputedStyle(document.querySelector('.phrasebook-title')).color
      const pill = getComputedStyle(document.querySelector('.phrasebook-language'))
      const selectedTab = getComputedStyle(document.querySelector('.book-tab[aria-selected="true"]'))
      const groupTitle = getComputedStyle(document.querySelector('.book-group-label'))
      return {
        top,
        bottom,
        title,
        pillBg: pill.backgroundColor,
        pillColor: pill.color,
        tabColor: selectedTab.color,
        tabBorder: selectedTab.borderBottomColor,
        groupTitle: groupTitle.color,
      }
    })
  }

  const green = await sampleTheme('green')
  const blue = await sampleTheme('blue')
  const red = await sampleTheme('red')

  expect(blue.top).toBe('rgb(255, 255, 255)')
  for (const key of ['bottom', 'title', 'pillBg', 'pillColor', 'tabColor', 'tabBorder', 'groupTitle']) {
    expect(blue[key]).not.toBe(green[key])
    expect(red[key]).not.toBe(blue[key])
  }
  expect(blue.pillColor).toBe(blue.tabColor)
  expect(blue.tabColor).toBe(blue.tabBorder)
  expect(blue.tabColor).toBe(blue.groupTitle)
  expect(blue.tabColor).toBe(blue.title)
})

test('starring an exchange and conversation populates Starred and language Starred cards tabs', async ({ page }) => {
  // Star one word, one phrase, one exchange, and one conversation.
  await tab(page, 'Words').click()
  const firstWord = bookPage(page, 'words').locator('.card-row-wrapper').first()
  const wordStar = firstWord.locator('.card-star')
  await wordStar.focus()
  await page.keyboard.press('Enter')
  await expect(wordStar).toHaveAttribute('aria-pressed', 'true')

  await tab(page, 'Phrases').click()
  const firstPhrase = bookPage(page, 'phrases').locator('.card-row-wrapper').first()
  const phraseStar = firstPhrase.locator('.card-star')
  await phraseStar.focus()
  await page.keyboard.press('Enter')
  await expect(phraseStar).toHaveAttribute('aria-pressed', 'true')

  await tab(page, 'Exchanges').click()
  const exchangeGroup = bookPage(page, 'exchanges').locator('.book-group').first()
  await expect(exchangeGroup.locator('.book-group-actions')).toBeHidden()
  await exchangeGroup.locator('.book-group-label').click()
  const exchangeStar = exchangeGroup.locator('.book-group-star')
  await exchangeStar.click()
  await expect(exchangeStar).toHaveAttribute('aria-pressed', 'true')

  await tab(page, 'Conversation').click()
  const convGroup = bookPage(page, 'conversation').locator('.book-group').first()
  await expect(convGroup.locator('.book-group-actions')).toBeHidden()
  await convGroup.locator('.book-group-label').click()
  const convStar = convGroup.locator('.book-group-star')
  await convStar.click()
  await expect(convStar).toHaveAttribute('aria-pressed', 'true')

  // Open Library -> Languages -> Spanish -> Starred cards.
  await page.getByRole('button', { name: 'Library' }).click()
  await page.locator('#nav-tab-languages').click()
  await page.locator('[data-action="nav/browse-lang"][data-lang="es"]').click()
  const starredRow = page.locator('[data-action="content/browse-select"][data-deck-id="lang:es"]')
  await expect(starredRow).toContainText('Starred cards')
  await expect(starredRow).toContainText('4 starred cards')
  await starredRow.click()

  await expect(page.locator('.phrasebook-title')).toHaveText('Starred cards')
  await expect(tabs(page)).toHaveText(['Phrases', 'Words', 'Exchanges', 'Conversations'])
  await expect(bookPage(page, 'phrases').locator('.card-row-wrapper')).toHaveCount(1)
  await tab(page, 'Words').click()
  await expect(bookPage(page, 'words').locator('.card-row-wrapper')).toHaveCount(1)
  await tab(page, 'Exchanges').click()
  await expect(bookPage(page, 'exchanges').locator('.book-group')).toHaveCount(1)
  await tab(page, 'Conversations').click()
  await expect(bookPage(page, 'conversation').locator('.book-group')).toHaveCount(1)
  await expect(page.locator('.card-star, .book-group-star')).toHaveCount(0)
})

test('breakdown sheet animates up from below the viewport and creation seed does not clip descenders', async ({ page }) => {
  // Sample .details-surface Y positions across animation frames as a phrase breakdown opens.
  await page.route('**/phrase-breakdown', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      schemaVersion: 2,
      flags: [],
      chunks: [{
        start: 0, end: 13, text: 'Hola de nuevo', gloss: 'Hello again',
        role: 'greeting', explanation: 'Greeting someone you met earlier.',
        words: [], target: {
          kind: 'chunk',
          card: {
            type: 'chunk', lang: 'es', text: 'Hola de nuevo', translation: 'Hello again',
            source: { snapshot: { lang: 'es', text: 'Hola de nuevo', translation: 'Hello again' }, span: { start: 0, end: 13 } },
            role: 'greeting', explanation: 'Greeting someone you met earlier.',
          },
        },
      }],
      usage: { model: 'test', inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: null, durationMs: 1 },
    }),
  }))

  const samples = await page.evaluate(() => new Promise((resolve) => {
    const surface = document.querySelector('#details-layer .details-surface')
    const trigger = document.querySelector('.book-page[data-tab="phrases"] [data-action="content/open-card"] .card-term')
    const tops = [surface.getBoundingClientRect().top]
    const viewportHeight = window.innerHeight
    trigger.click()
    tops.push(surface.getBoundingClientRect().top)
    const start = performance.now()
    function tick() {
      tops.push(surface.getBoundingClientRect().top)
      if (performance.now() - start < 450) requestAnimationFrame(tick)
      else resolve({ tops, viewportHeight })
    }
    requestAnimationFrame(tick)
  }))

  const finalTop = samples.tops.at(-1)
  expect(samples.tops[0]).toBeGreaterThanOrEqual(samples.viewportHeight - 1)
  expect(samples.tops[1]).toBeGreaterThanOrEqual(samples.viewportHeight - 1)
  expect(finalTop).toBeLessThan(120)
  // At least one intermediate frame sits strictly between the resting top and the viewport bottom.
  const intermediate = samples.tops.filter((y) => y > finalTop + 20 && y < samples.viewportHeight - 20)
  expect(intermediate.length).toBeGreaterThan(0)

  // Close breakdown, open creation, type descenders ("gjpyq"), verify no vertical clipping.
  await page.locator('#details-layer .details-close').click()
  await expect(page.locator('#details-layer')).toHaveAttribute('data-details-state', 'closed')
  await page.evaluate(() => {
    window.__loudmouth.ui.transition('action/open', { kind: 'creation', payload: { lang: 'fr' } })
  })
  const textarea = page.locator('.creation-input-field')
  await expect(textarea).toBeVisible()
  await textarea.fill('gjpyq')
  const metrics = await textarea.evaluate((el) => {
    const style = getComputedStyle(el)
    return {
      fontSize: parseFloat(style.fontSize),
      lineHeight: parseFloat(style.lineHeight),
      paddingBottom: parseFloat(style.paddingBottom),
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
    }
  })
  expect(metrics.lineHeight).toBeGreaterThanOrEqual(metrics.fontSize * 1.45)
  expect(metrics.paddingBottom).toBeGreaterThanOrEqual(4)
  expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight + 1)
})

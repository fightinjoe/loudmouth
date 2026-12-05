import { test, expect } from '@playwright/test'

// Stored content must stay literal through import, reload, export and review.
test('hostile historical source stays inert through the real card lifecycle', async ({ page }) => {
  const payload = '<img src="/security-probe" onerror="window.__injectionExecuted=true">'
  const probeRequests = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/security-probe') probeRequests.push(request.url())
  })
  await page.goto('/')
  await page.waitForFunction(() => !!window.__loudmouth?.ui)
  const {deckId,entryKey,chunkId,phraseId} = await page.evaluate(async payload => {
    const {db,ui} = window.__loudmouth
    const phrase = {type:'phrase',lang:'ja',text:`猫${payload}`,translation:payload,reading:[['猫','ねこ'],[payload,null]],notes:payload}
    const deck = await db.commitPhrasebook({name:payload,lang:'ja',selectedIndexes:[0],groups:[{
      id:crypto.randomUUID(),title:payload,
      thingsToSay:[{id:crypto.randomUUID(),card:phrase}],words:[],
      likelyExchanges:[{id:crypto.randomUUID(),title:payload,lines:[
        {speaker:'you',responses:[{id:crypto.randomUUID(),card:phrase}]},
        {speaker:'partner',responses:[{id:crypto.randomUUID(),card:{type:'phrase',lang:'ja',text:'はい',translation:'Yes'}}]},
      ]}],
      exampleConversation:[
        {id:crypto.randomUUID(),card:phrase,speaker:'you'},
        {id:crypto.randomUUID(),card:{type:'phrase',lang:'ja',text:'はい',translation:'Yes'},speaker:'partner'},
      ],
    }]})
    const [entry] = await db.getCards(deck.id)
    const source = {snapshot:{lang:'ja',text:phrase.text,translation:payload,reading:phrase.reading},ref:{cardId:entry.cardId,occurrenceId:entry.occurrence.id},span:{start:0,end:1}}
    await db.importCards([
      {card:{type:'word',lang:'ja',text:'猫',translation:payload,reading:[['猫','ねこ']],partOfSpeech:'noun',senseKey:'domestic-cat'},sources:[source]},
      {card:{type:'chunk',lang:'ja',text:'猫',translation:payload,reading:[['猫','ねこ']],role:payload,explanation:payload,source}},
    ],deck.id)
    const entries = await db.getCards(deck.id)
    ui.transition('content/select-deck',{id:deck.id})
    ui.transition('shell/close')
    return {deckId:deck.id,entryKey:entry.key,phraseId:entry.cardId,chunkId:entries.find(entry=>entry.card.type==='chunk').cardId}
  },payload)

  // Category pages render the hostile topic and exchange titles and the translation as text.
  await page.getByRole('tab', { name: 'Exchanges' }).click()
  const exchanges = page.locator('.book-page[data-tab="exchanges"]')
  await expect(exchanges.locator('[data-region="section-title"]')).toHaveText(payload)
  await expect(exchanges.locator('.book-group-speak')).toHaveAttribute('aria-label', `Play exchange: ${payload}`)
  await page.getByRole('tab', { name: 'Phrases' }).click()
  const phrases = page.locator('.book-page[data-tab="phrases"]')
  await expect(phrases).toBeVisible()
  await expect(phrases.locator('[data-region="section-title"]')).toHaveText(payload)
  const wrapper = phrases.locator(`.card-row-wrapper[data-entry-key="${entryKey}"]`)
  const row = wrapper.locator('.card-row')
  await expect(row.locator('.card-term-english')).toHaveText(payload)
  await expect(row.locator('.card-term-target rt')).toHaveText('ねこ')
  await expect(row.locator('.card-term-target')).toContainText(payload)
  await expect(page.locator('img[src="/security-probe"], [onerror], [onmouseover]')).toHaveCount(0)
  // The star sits in the row's tray; keyboard focus reveals it.
  await wrapper.locator('.card-star').press('Enter')
  await expect.poll(()=>page.evaluate(async deckId=>{
    const entries = await window.__loudmouth.db.getReviewCards(deckId)
    return entries.map(entry=>entry.cardId)
  },deckId)).toEqual([phraseId])

  await page.reload()
  await expect(page.locator('.book-page[data-tab="phrases"] [data-region="section-title"]')).toHaveText(payload)
  await page.evaluate(async deckId=>{
    const {db,ui}=window.__loudmouth
    ui.transition('action/open',{kind:'review',payload:{deck:await db.db.decks.get(deckId),cards:await db.getReviewCards(deckId)}})
  },deckId)
  await expect(page.locator('.review-panel-inner')).toContainText(payload)
  await page.locator('[data-action="review/toggle-reveal"]').click()
  await expect(page.locator('.review-panel-inner rt')).toHaveText('ねこ')
  await page.evaluate(()=>window.__loudmouth.ui.transition('action/close'))

  // Source remains historical after its parent occurrence is removed; export cannot turn it into HTML.
  await page.evaluate(async ({deckId,phraseId,chunkId})=>{
    const {db,ui}=window.__loudmouth
    await db.removeCardFromDeck(phraseId, deckId)
    await db.toggleCardStar(deckId,{cardId:chunkId})
    ui.transition('action/open',{kind:'settings',payload:{
      deck:await db.db.decks.get(deckId),cards:await db.getCards(deckId),
    }})
  },{deckId,phraseId,chunkId})
  await page.locator('#ds-export-row').click()
  const batch=JSON.parse(await page.locator('.json-pane-textarea').inputValue())
  expect(batch.schemaVersion).toBe(2)
  const chunk=batch.cards.find(entry=>entry.card.type==='chunk')
  expect(chunk.card.source.snapshot.text).toBe(`猫${payload}`)
  expect(chunk.card.role).toBe(payload)
  await page.evaluate(()=>window.__loudmouth.ui.transition('action/close'))
  await page.evaluate(async deckId=>{
    const {db,ui}=window.__loudmouth
    ui.transition('action/open',{kind:'review',payload:{deck:await db.db.decks.get(deckId),cards:await db.getReviewCards(deckId)}})
  },deckId)
  await expect(page.locator('.review-panel-inner mark')).toHaveText('____')
  await expect(page.locator('.review-panel-inner')).toContainText(payload)
  await page.locator('[data-action="review/toggle-reveal"]').click()
  await expect(page.locator('.review-panel-inner mark')).toContainText('猫')
  await expect(page.locator('.review-panel-inner')).toContainText(payload)
  await expect(page.locator('img[src="/security-probe"], [onerror], [onmouseover]')).toHaveCount(0)
  expect(await page.evaluate(()=>window.__injectionExecuted===true)).toBe(false)
  expect(probeRequests).toEqual([])
})

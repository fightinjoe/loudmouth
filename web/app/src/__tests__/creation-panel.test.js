// @vitest-environment happy-dom
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

const { commitPhrasebook, setDeckIllustration, getDecks } = vi.hoisted(() => ({
  commitPhrasebook: vi.fn(),
  setDeckIllustration: vi.fn(),
  getDecks: vi.fn(),
}));
vi.mock("../js/db", async (importOriginal) => ({
  ...(await importOriginal()),
  commitPhrasebook,
  setDeckIllustration,
  getDecks,
}));

const { getContext, getTopics, generatePhrasebook, getPhrasebookTitle, generatePhrasebookImage } = vi.hoisted(() => ({
  getContext: vi.fn(),
  getTopics: vi.fn(),
  getPhrasebookTitle: vi.fn(),
  generatePhrasebook: vi.fn(),
  generatePhrasebookImage: vi.fn(),
}));
vi.mock("../js/phrasebook-api", () => ({
  getContext,
  getTopics,
  generatePhrasebook,
  getPhrasebookTitle,
  generatePhrasebookImage,
}));

import { createDb } from "../js/db";
import {
  getLastAbility,
  setLastAbility,
  getLastCreationLanguage,
  setLastCreationLanguage,
  getLastReadingDisplay,
  setLastReadingDisplay,
  CREATION_LANGUAGE_KEY,
} from "../js/preferences";
import { ABILITY_QUESTION } from "../js/ability";
import { openCreationPanel, CREATION_SUGGESTIONS, suggestionsForLanguage } from "../components/creation-panel";
import { STAMP_ARTWORK, STAMP_PLAN } from "../stories/support/stamp-artwork";

const usage = {
  model: "fixture",
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  costUsd: null,
  durationMs: 0,
};

const sampleQuestionsResponse = {
  artwork: STAMP_PLAN,
  usage,
  questions: [
    { label: "Salsa scene", options: ["Latin America (neutral)", "Cuban style"] },
  ],
  checklist: [
    { label: "Ask someone to dance", checked: true },
    { label: "Dance/step vocabulary", checked: false },
  ],
};

const fixtureIds = new Map();
function fixtureUuid(label) {
  if (!fixtureIds.has(label)) {
    fixtureIds.set(label, `00000000-0000-4000-8000-${String(fixtureIds.size + 1).padStart(12, "0")}`);
  }
  return fixtureIds.get(label);
}

function phrase(id, text, translation, speaker = "you") {
  return { id: fixtureUuid(id), card: { type: "phrase", lang: "es-419", text, translation }, speaker };
}

function source(phraseDraft, start, end) {
  return {
    snapshot: {
      lang: phraseDraft.card.lang,
      text: phraseDraft.card.text,
      translation: phraseDraft.card.translation,
    },
    ref: { occurrenceId: phraseDraft.id },
    span: { start, end },
  };
}

function word(text, translation, senseKey, evidence) {
  return {
    card: {
      type: "word",
      lang: "es-419",
      text,
      translation,
      partOfSpeech: "noun",
      senseKey,
    },
    ...(evidence ? { sources: [evidence] } : {}),
  };
}

function exchange(id, question, answer) {
  return { id: fixtureUuid(id), title: "A likely reply", lines: [
    { speaker: "you", responses: [{ id: fixtureUuid(`${id}-you`), card: question.card }] },
    { speaker: "partner", responses: [{ id: fixtureUuid(`${id}-partner`), card: answer.card }] },
  ] };
}

const firstPhrase = phrase("draft-phrase-1", "¿Bailas?", "Would you like to dance?");
const secondPhrase = phrase("draft-phrase-2", "Paso básico", "Basic step", "partner");
const sampleGenerateResponse = {
  schemaVersion: 4,
  title: "Provider title is not used for naming",
  groups: [
    {
      id: fixtureUuid("draft-group-1"),
      title: "Ask someone to dance",
      thingsToSay: [{ id: fixtureUuid("essential-1"), card: { ...firstPhrase.card, text: "¿Quieres bailar?", translation: "Do you want to dance?" } }],
      likelyExchanges: [exchange("exchange-1", firstPhrase, phrase("unused", "Sí, gracias.", "Yes, thank you."))],
      exampleConversation: [firstPhrase, phrase("reply-1", "Sí, gracias.", "Yes, thank you.", "partner")],
      words: [{ id: fixtureUuid("family-1"), title: "Dancing", items: [word("bailar", "dance", "dance", source(firstPhrase, 1, 7)), word("baile", "a dance", "dance-event")] }],
    },
    {
      id: fixtureUuid("draft-group-2"),
      title: "Dance/step vocabulary",
      thingsToSay: [{ id: fixtureUuid("essential-2"), card: { ...secondPhrase.card } }],
      likelyExchanges: [exchange("exchange-2", phrase("unused", "¿Cuál es el paso?", "What is the step?"), secondPhrase)],
      exampleConversation: [phrase("question-2", "¿Cuál es el paso?", "What is the step?"), secondPhrase],
      words: [{ id: fixtureUuid("family-2"), title: "Steps", items: [word("paso", "step", "step", source(secondPhrase, 0, 4)), word("pasito", "little step", "little-step")] }],
    },
  ],
  usage,
  flags: [],
};

const committedDeck = {
  id: "committed-deck",
  name: "Salsa Social Dancing",
  lang: "es-419",
  createdAt: "2026-01-01T00:00:00.000Z",
  mode: "study",
  order: "default",
  readingDisplay: "reading",
  generation: {
    seed: "salsa dancing",
    ability: "none",
    answers: { "Salsa scene": "Latin America (neutral)" },
  },
};

let appElement;
let actualCommitPhrasebook;
let actualSetDeckIllustration;

beforeAll(async () => {
  ({ commitPhrasebook: actualCommitPhrasebook, setDeckIllustration: actualSetDeckIllustration } = await vi.importActual("../js/db"));
});

beforeEach(() => {
  document.body.innerHTML = "";
  appElement = document.createElement("div");
  document.body.appendChild(appElement);
  localStorage.clear();
  sessionStorage.clear();
  getDecks.mockReset();
  getDecks.mockResolvedValue([]);
  commitPhrasebook.mockReset();
  commitPhrasebook.mockResolvedValue(committedDeck);
  getContext.mockReset();
  getTopics.mockReset();
  getTopics.mockImplementation(async ({ draftTopics }) => ({
    checklist: draftTopics.map((item) => ({ ...item })),
    usage,
  }));
  getPhrasebookTitle.mockReset();
  getPhrasebookTitle.mockReturnValue(new Promise(() => {}));
  generatePhrasebook.mockReset();
  generatePhrasebook.mockReturnValue(new Promise(() => {}));
  generatePhrasebookImage.mockReset();
  generatePhrasebookImage.mockReturnValue(new Promise(() => {}));
  setDeckIllustration.mockReset();
  setDeckIllustration.mockResolvedValue(true);
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function typeAndSubmitTopic(topic) {
  const input = appElement.querySelector(".creation-input-field");
  input.value = topic;
  input.dispatchEvent(new Event("input"));
  appElement.querySelector('[data-action="creation/submit-topic"]').click();
}

function choosePreset(index = 0) {
  appElement.querySelector(
    `input[type="radio"][data-action="creation/answer"][data-option="${index}"]`,
  ).click();
}

async function gotoChecklist() {
  for (let page = 0; page < 20; page += 1) {
    if (appElement.querySelector('[data-action="creation/submit-context"]')) return;
    const next = appElement.querySelector('[data-action="creation/next-question"]');
    expect(next).not.toBeNull();
    if (next.disabled) choosePreset();
    next.click();
    if (appElement.querySelector(".creation-status")) {
      await vi.waitFor(() => expect(appElement.querySelector('[data-action="creation/submit-context"]')).not.toBeNull());
      return;
    }
  }
  throw new Error("Question navigation did not reach the checklist");
}

async function openQuestions({
  context = sampleQuestionsResponse,
  params = { lang: "es-419", ability: "none" },
  onCreated = () => {},
  onDismiss = () => {},
  onIllustrationUpdated = () => {},
} = {}) {
  getContext.mockResolvedValueOnce({ artwork: sampleQuestionsResponse.artwork, usage, ...context });
  const sheet = openCreationPanel(appElement, params, onCreated, onDismiss, onIllustrationUpdated);
  typeAndSubmitTopic("salsa dancing");
  await vi.waitFor(() => expect(appElement.querySelector(".creation-question")).toBeTruthy());
  return sheet;
}

async function waitForCommit() {
  await vi.waitFor(() => expect(commitPhrasebook).toHaveBeenCalledTimes(1), { timeout: 2500 });
}

function createStore() {
  const store = createDb({ indexedDB: new IDBFactory(), IDBKeyRange });
  return store.open().then(() => store);
}

const languageOpen = () => appElement.querySelector(".creation-panel-inner").dataset.languageOpen === "true";
const selectedLanguage = () => appElement.querySelector('[data-action="creation/language"][aria-pressed="true"]')?.value;
const languageToggle = () => appElement.querySelector('[data-action="creation/toggle-language"]');

function chooseLanguage(value) {
  languageToggle().click();
  expect(languageOpen()).toBe(true);
  appElement.querySelector(`[data-action="creation/language"][value="${value}"]`).click();
}

describe("openCreationPanel — language selection", () => {
  it("expands the picker with no language selected when no language is remembered and no phrasebook exists", async () => {
    const decks = deferred();
    getDecks.mockReturnValueOnce(decks.promise);
    const sheet = openCreationPanel(appElement, {}, () => {});
    expect(sheet.panel.classList.contains("bottom-sheet--full")).toBe(true);
    expect(appElement.querySelector(".creation-input-field")).toBeNull();
    decks.resolve([]);
    await vi.waitFor(() => expect(languageOpen()).toBe(true));
    const options = [...appElement.querySelectorAll('[data-action="creation/language"]')];
    expect(options.length).toBeGreaterThan(0);
    expect(options.every((option) => option.getAttribute("aria-pressed") === "false")).toBe(true);
    expect(selectedLanguage()).toBeUndefined();
    expect(languageToggle().getAttribute("aria-expanded")).toBe("true");
    expect(languageToggle().getAttribute("aria-label")).toBe("Choose language");
    expect(languageToggle().textContent).toContain("Choose language");
    expect(document.activeElement).toBe(options[0]);
    expect(appElement.querySelector(".creation-input-field")).not.toBeNull();
    expect(getLastCreationLanguage()).toBeUndefined();

    appElement.querySelector('[data-action="creation/language"][value="es-419"]').click();
    expect(languageOpen()).toBe(false);
    expect(selectedLanguage()).toBe("es-419");
    expect(getLastCreationLanguage()).toBe("es-419");
    expect(languageToggle().textContent).toContain("Spanish (Latin America)");
    expect(languageToggle().getAttribute("aria-label")).toBe("Language: Spanish (Latin America)");
    expect(languageToggle().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(languageToggle());
    sheet.close();
  });

  it("lists all 7 active picker languages alphabetically and excludes legacy es", async () => {
    const sheet = openCreationPanel(appElement, {}, () => {});
    await vi.waitFor(() => expect(languageOpen()).toBe(true));
    const options = [...appElement.querySelectorAll('[data-action="creation/language"]')];
    expect(options.map((option) => option.value)).toEqual([
      "zh", "cs", "fr", "ja", "es-419", "es-ES", "uk",
    ]);
    expect(appElement.querySelector('[data-action="creation/language"][value="es"]')).toBeNull();
    sheet.close();
  });

  it("opens the picker when legacy es is stored, newest in library, or passed explicitly", async () => {
    localStorage.setItem(CREATION_LANGUAGE_KEY, "es");
    getDecks.mockResolvedValueOnce([{ ...committedDeck, id: "legacy", lang: "es" }]);
    const first = openCreationPanel(appElement, {}, () => {});
    await vi.waitFor(() => expect(languageOpen()).toBe(true));
    expect(selectedLanguage()).toBeUndefined();
    first.dispose();

    const second = openCreationPanel(appElement, { lang: "es" }, () => {});
    expect(languageOpen()).toBe(true);
    expect(selectedLanguage()).toBeUndefined();
    second.dispose();
  });

  it("keeps a selected situation through first-run language selection without starting requests early", async () => {
    const seed = "Dinner with my partner’s parents";
    getContext.mockResolvedValueOnce(sampleQuestionsResponse);
    const sheet = openCreationPanel(appElement, { seed }, () => {});
    await vi.waitFor(() => expect(languageOpen()).toBe(true));
    expect(selectedLanguage()).toBeUndefined();
    expect(getContext).not.toHaveBeenCalled();
    expect(getPhrasebookTitle).not.toHaveBeenCalled();

    appElement.querySelector('[data-action="creation/language"][value="es-419"]').click();
    const input = appElement.querySelector(".creation-input-field");
    expect(input.value).toBe(seed);
    expect(appElement.querySelector('[data-action="creation/submit-topic"]').disabled).toBe(false);
    expect(getContext).not.toHaveBeenCalled();
    appElement.querySelector('[data-action="creation/submit-topic"]').click();
    await vi.waitFor(() => expect(appElement.querySelector(".creation-question")).not.toBeNull());
    expect(getContext).toHaveBeenCalledTimes(1);
    expect(getContext.mock.calls[0][0]).toMatchObject({ seed, language: "es-419" });
    expect(getPhrasebookTitle).toHaveBeenCalledTimes(1);
    expect(getPhrasebookTitle.mock.calls[0][0].seed).toBe(seed);
    sheet.close();
  });

  it("requires choosing a language before submitting when the first-run picker is dismissed", async () => {
    getContext.mockReturnValueOnce(new Promise(() => {}));
    const sheet = openCreationPanel(appElement, {}, () => {});
    await vi.waitFor(() => expect(languageOpen()).toBe(true));
    expect(selectedLanguage()).toBeUndefined();
    appElement.querySelector('[data-action="creation/language"]')
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(languageOpen()).toBe(false);
    expect(getLastCreationLanguage()).toBeUndefined();
    expect(selectedLanguage()).toBeUndefined();

    typeAndSubmitTopic("ordering ramen");
    expect(getContext).not.toHaveBeenCalled();
    expect(getPhrasebookTitle).not.toHaveBeenCalled();
    expect(getLastCreationLanguage()).toBeUndefined();
    expect(languageOpen()).toBe(true);

    appElement.querySelector('[data-action="creation/language"][value="ja"]').click();
    expect(languageOpen()).toBe(false);
    expect(getLastCreationLanguage()).toBe("ja");
    expect(appElement.querySelector(".creation-input-field").value).toBe("ordering ramen");
    appElement.querySelector('[data-action="creation/submit-topic"]').click();
    expect(getContext).toHaveBeenCalledTimes(1);
    expect(getContext.mock.calls[0][0].language).toBe("ja");
    sheet.close();
  });

  it("opens a seeded situation directly for an explicitly selected language", () => {
    const seed = "Surf lessons in Costa Rica";
    const sheet = openCreationPanel(appElement, { lang: "es-419", seed }, () => {});
    expect(appElement.querySelector(".creation-input-field").value).toBe(seed);
    expect(languageOpen()).toBe(false);
    expect(getDecks).not.toHaveBeenCalled();
    expect(getContext).not.toHaveBeenCalled();
    sheet.close();
  });

  it("starts at the prompt with a remembered language and its ability without reading the library", async () => {
    setLastCreationLanguage("ja");
    setLastAbility("es-419", "none");
    setLastAbility("ja", "basics");
    getContext.mockResolvedValueOnce(sampleQuestionsResponse);
    const sheet = openCreationPanel(appElement, {}, () => {});
    expect(appElement.querySelector(".creation-input-field")).not.toBeNull();
    expect(getDecks).not.toHaveBeenCalled();
    expect(languageOpen()).toBe(false);
    expect(languageToggle().textContent).toContain("Japanese");
    typeAndSubmitTopic("salsa dancing");
    await vi.waitFor(() => expect(appElement.querySelector(".creation-question")).not.toBeNull());
    expect(getContext.mock.calls[0][0]).toMatchObject({ language: "ja", ability: "basics" });
    await gotoChecklist();
    expect(generatePhrasebook.mock.calls[0][0]).toMatchObject({ language: "ja", ability: "basics" });
    sheet.close();
  });

  it("falls back to the most recently created saved phrasebook rather than the most recently accessed one", async () => {
    getDecks.mockResolvedValueOnce([
      { ...committedDeck, id: "older", lang: "es", lastAccessedAt: "2026-04-01T00:00:00.000Z" },
      { ...committedDeck, id: "newer", lang: "cs", createdAt: "2026-03-01T00:00:00.000Z" },
      { ...committedDeck, id: "middle", lang: "ja", createdAt: "2026-02-01T00:00:00.000Z" },
    ]);
    getContext.mockReturnValueOnce(new Promise(() => {}));
    const sheet = openCreationPanel(appElement, {}, () => {});
    await vi.waitFor(() => expect(appElement.querySelector(".creation-input-field")).not.toBeNull());
    expect(languageOpen()).toBe(false);
    typeAndSubmitTopic("ordering coffee");
    expect(getContext.mock.calls[0][0].language).toBe("cs");
    sheet.close();
  });

  it("keeps a failed library lookup in the same pane and retries instead of silently choosing a language", async () => {
    getDecks.mockRejectedValueOnce(new Error("Library unavailable"));
    const sheet = openCreationPanel(appElement, {}, () => {});
    await vi.waitFor(() => expect(appElement.querySelector(".creation-error")?.textContent).toContain("Library unavailable"));
    expect(appElement.querySelector(".creation-input-field")).toBeNull();
    expect(appElement.querySelector('[data-action="creation/language"]')).toBeNull();
    appElement.querySelector('[data-action="creation/retry"]').click();
    await vi.waitFor(() => expect(languageOpen()).toBe(true));
    expect(appElement.querySelectorAll(".creation-panel")).toHaveLength(1);
    expect(selectedLanguage()).toBeUndefined();
    sheet.close();
  });

  it("dismisses the creation pane by swiping down while the language picker is open", async () => {
    const onDismiss = vi.fn();
    const sheet = openCreationPanel(appElement, {}, () => {}, onDismiss);
    await vi.waitFor(() => expect(languageOpen()).toBe(true));
    const option = appElement.querySelector('[data-action="creation/language"]');
    const dispatchTouch = (type, x, y) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      const touches = [{ clientX: x, clientY: y }];
      touches.item = (index) => touches[index];
      Object.assign(event, { touches, changedTouches: touches });
      option.dispatchEvent(event);
      return event;
    };

    dispatchTouch("touchstart", 120, 100);
    const move = dispatchTouch("touchmove", 120, 210);
    expect(move.defaultPrevented).toBe(true);
    expect(sheet.panel.dataset.dragging).toBe("");
    expect(sheet.panel.style.transform).toBe("translateY(110px)");
    dispatchTouch("touchend", 120, 210);

    expect(sheet.panel.inert).toBe(true);
    await vi.waitFor(() => expect(sheet.panel.isConnected).toBe(false));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("keeps Try again disabled for the server's Retry-After wait while Cancel stays available", async () => {
    getContext.mockRejectedValueOnce(Object.assign(new Error("Please wait 30 seconds before trying again."), { retryAfterSeconds: 30 }));
    const sheet = openCreationPanel(appElement, { lang: "es-419", ability: "none" }, () => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      typeAndSubmitTopic("salsa dancing");
      await vi.waitFor(() => expect(appElement.querySelector(".creation-error")).not.toBeNull());
      const retry = appElement.querySelector('[data-action="creation/retry"]');
      expect(retry.disabled).toBe(true);
      expect(appElement.querySelector('[data-action="creation/cancel"]').disabled).toBe(false);
      vi.advanceTimersByTime(30_000);
      expect(retry.disabled).toBe(false);
    } finally {
      vi.useRealTimers();
      sheet.close();
    }
  });

  it("dismisses the picker with an outside tap that does not also activate its target", () => {
    const sheet = openCreationPanel(appElement, { lang: "es-419", ability: "none" }, () => {});
    languageToggle().click();
    expect(languageOpen()).toBe(true);
    const suggestion = appElement.querySelector('[data-action="creation/suggestion"]');
    suggestion.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    suggestion.click();
    expect(languageOpen()).toBe(false);
    expect(getContext).not.toHaveBeenCalled();
    expect(appElement.querySelector(".creation-input-field").value).toBe("");
    sheet.close();
  });

  it("preserves the prompt and cached context when the same language is chosen again", async () => {
    setLastCreationLanguage("es-419");
    const sheet = await openQuestions();
    await gotoChecklist();
    const generation = generatePhrasebook.mock.calls[0][0];
    const art = generatePhrasebookImage.mock.calls[0][0];
    appElement.querySelector('[data-action="creation/back"]').click();
    appElement.querySelector('[data-action="creation/back"]').click();
    expect(selectedLanguage()).toBe("es-419");
    chooseLanguage("es-419");
    expect(languageOpen()).toBe(false);
    expect(appElement.querySelector(".creation-input-field").value).toBe("salsa dancing");
    expect(languageToggle().textContent).toContain("Spanish (Latin America)");
    typeAndSubmitTopic("salsa dancing");
    await gotoChecklist();
    expect(getContext).toHaveBeenCalledTimes(1);
    expect(getTopics).toHaveBeenCalledTimes(1);
    expect(generatePhrasebook).toHaveBeenCalledTimes(1);
    expect(generation.signal.aborted).toBe(false);
    expect(art.signal.aborted).toBe(false);
    sheet.close();
  });

  it("invalidates old-language context, answers, checklist, generation, and art when a new language is chosen", async () => {
    setLastCreationLanguage("ja");
    setLastAbility("ja", "conversational");
    setLastReadingDisplay("ja", "reading");
    setLastAbility("es-419", "basics");
    const oldGeneration = deferred();
    const newResponse = {
      ...sampleGenerateResponse,
      groups: [{ ...sampleGenerateResponse.groups[0], id: fixtureUuid("new-language-group") }],
    };
    generatePhrasebook.mockReturnValueOnce(oldGeneration.promise).mockResolvedValueOnce(newResponse);
    await openQuestions({ params: { lang: "ja" } });
    await gotoChecklist();
    appElement.querySelectorAll('[data-action="creation/toggle-checklist-item"]')[1].click();
    const oldRequest = generatePhrasebook.mock.calls[0][0];
    const oldArt = generatePhrasebookImage.mock.calls[0][0];
    appElement.querySelector('[data-action="creation/back"]').click();
    appElement.querySelector('[data-action="creation/back"]').click();
    languageToggle().click();
    expect(oldRequest.signal.aborted).toBe(false);
    expect(oldArt.signal.aborted).toBe(false);
    expect(getLastCreationLanguage()).toBe("ja");
    appElement.querySelector('[data-action="creation/language"][value="es-419"]').click();
    expect(oldRequest.signal.aborted).toBe(true);
    expect(oldArt.signal.aborted).toBe(true);
    expect(getPhrasebookTitle.mock.calls[0][0].signal.aborted).toBe(true);
    expect(getLastCreationLanguage()).toBe("es-419");
    expect(appElement.querySelector(".creation-input-field").value).toBe("salsa dancing");
    getContext.mockResolvedValueOnce({
      ...sampleQuestionsResponse,
      questions: [{ label: "Partner", options: ["Friend", "Stranger"] }],
      checklist: [{ label: "New context", checked: true }],
    });
    typeAndSubmitTopic("salsa dancing");
    await vi.waitFor(() => expect(appElement.querySelector(".creation-question")).not.toBeNull());
    expect(getContext).toHaveBeenCalledTimes(2);
    expect(getContext.mock.calls[1][0]).toMatchObject({ seed: "salsa dancing", language: "es-419", ability: "basics" });
    expect(appElement.querySelector('input[type="radio"]:checked')).toBeNull();
    oldGeneration.resolve(sampleGenerateResponse);
    await Promise.resolve();
    await gotoChecklist();
    expect(generatePhrasebook.mock.calls[1][0]).toMatchObject({
      language: "es-419", ability: "basics", answers: { Partner: "Friend" }, checklist: ["New context"],
    });
    appElement.querySelector('[data-action="creation/submit-context"]').click();
    await waitForCommit();
    expect(commitPhrasebook.mock.calls[0][0]).toMatchObject({
      lang: "es-419",
      generation: { seed: "salsa dancing", ability: "basics", answers: { Partner: "Friend" } },
      groups: newResponse.groups,
      selectedIndexes: [0],
    });
    expect(getLastAbility("ja")).toBe("conversational");
    expect(getLastAbility("es-419")).toBe("basics");
  });

  it("asks for ability after switching to a language without a saved ability rather than reusing the initial override", async () => {
    const sheet = await openQuestions({ params: { lang: "es-419", ability: "none" } });
    appElement.querySelector('[data-action="creation/back"]').click();
    chooseLanguage("ja");
    getContext.mockResolvedValueOnce(sampleQuestionsResponse);
    typeAndSubmitTopic("salsa dancing");
    await vi.waitFor(() => expect(appElement.querySelector(".creation-question-label")?.textContent).toBe(ABILITY_QUESTION));
    expect(getContext.mock.calls[1][0].language).toBe("ja");
    expect(getContext.mock.calls[1][0]).not.toHaveProperty("ability");
    choosePreset(2);
    expect(generatePhrasebook).not.toHaveBeenCalled();
    appElement.querySelector('[data-action="creation/next-question"]').click();
    await gotoChecklist();
    expect(generatePhrasebook.mock.calls[0][0]).toMatchObject({ language: "ja", ability: "conversational" });
    expect(getLastAbility("ja")).toBeUndefined();
    sheet.close();
  });
});

describe("openCreationPanel — input and context", () => {
  it.each([
    "Your generation allowance or active-request limit has been reached. Please wait 120 seconds before trying again.",
    "This browser could not be verified or is not supported. Allow verification scripts, then try again. Saved content is still available.",
    "The connection was lost. Generation may already have consumed your allowance. Check your library before choosing to try again.",
  ])("renders protected failure guidance without replaying context: %s", async (message) => {
    getContext.mockRejectedValueOnce(new Error(message));
    const sheet = openCreationPanel(appElement, { lang: "es-419", ability: "none" }, () => {});
    typeAndSubmitTopic("dinner with family");
    await vi.waitFor(() => expect(appElement.querySelector('[role="alert"]')?.textContent).toContain(message));
    await Promise.resolve();
    expect(getContext).toHaveBeenCalledOnce();
    expect(commitPhrasebook).not.toHaveBeenCalled();
    sheet.close();
  });
  it("shows the mistakes notice on the situation step and keeps it once the situation is fixed", async () => {
    const first = openCreationPanel(appElement, { lang: "es-419", ability: "none" }, () => {});
    expect(appElement.querySelector(".creation-lookup .creation-notice")?.textContent).toBe("HatchPhrase can make mistakes.");
    first.dispose();
    const sheet = await openQuestions();
    expect(appElement.querySelector(".creation-term-text")).not.toBeNull();
    expect(appElement.querySelector(".creation-lookup .creation-notice")?.textContent).toBe("HatchPhrase can make mistakes.");
    sheet.close();
  });

  it("enables topic submission only for input", () => {
    openCreationPanel(appElement, { lang: "es-419", ability: "none" }, () => {});
    const submit = appElement.querySelector('[data-action="creation/submit-topic"]');
    expect(submit.disabled).toBe(true);

    const input = appElement.querySelector(".creation-input-field");
    input.value = "salsa dancing";
    input.dispatchEvent(new Event("input"));
    expect(submit.disabled).toBe(false);

    appElement.querySelector('[data-action="creation/clear"]').click();
    const clearedInput = appElement.querySelector(".creation-input-field");
    expect(clearedInput.value).toBe("");
    expect(appElement.querySelector('[data-action="creation/submit-topic"]').disabled).toBe(true);
    expect(document.activeElement).toBe(clearedInput);
    expect(getContext).not.toHaveBeenCalled();
  });

  it("renders hostile labels and option values literally", async () => {
    const hostileLabel = 'label"><img src=x onerror="window.__injected=true">';
    const hostileOption = 'option" autofocus onfocus="window.__injected=true';
    await openQuestions({
      context: {
        questions: [{ label: hostileLabel, options: [hostileOption] }],
        checklist: [{ label: hostileLabel, checked: true }],
      },
    });

    const radio = appElement.querySelector('input[data-action="creation/answer"]');
    expect(appElement.querySelector("img")).toBeNull();
    expect(appElement.querySelector(".creation-question-label").textContent).toBe(hostileLabel);
    expect(radio.value).toBe(hostileOption);
    expect(radio.hasAttribute("autofocus")).toBe(false);
    expect(radio.hasAttribute("onfocus")).toBe(false);

    await gotoChecklist();
    expect(appElement.querySelector(".creation-checklist-item").textContent).toContain(hostileLabel);
    expect(appElement.querySelector("img")).toBeNull();
  });

  it("asks one unanswered question at a time and preserves answers through Previous and Next", async () => {
    await openQuestions({
      context: {
        questions: [
          { label: "Scene", options: ["Social dancing", "Class"] },
          { label: "Partner", options: ["Friend", "Stranger"] },
        ],
        checklist: sampleQuestionsResponse.checklist,
      },
    });

    expect(appElement.querySelectorAll(".creation-question")).toHaveLength(1);
    expect(appElement.querySelector(".creation-question-label").textContent).toBe("Scene");
    expect(appElement.querySelector('input[type="radio"]:checked')).toBeNull();
    expect(appElement.querySelector('[data-action="creation/next-question"]').disabled).toBe(true);
    expect(generatePhrasebook).not.toHaveBeenCalled();

    choosePreset(1);
    expect(appElement.querySelector(".creation-question-label").textContent).toBe("Scene");
    expect(appElement.querySelector('[data-action="creation/next-question"]').disabled).toBe(false);
    expect(generatePhrasebook).not.toHaveBeenCalled();
    appElement.querySelector('[data-action="creation/next-question"]').click();
    expect(appElement.querySelector(".creation-question-label").textContent).toBe("Partner");
    expect(appElement.querySelector('input[type="radio"]:checked')).toBeNull();
    expect(appElement.querySelector('[data-action="creation/next-question"]').disabled).toBe(true);
    expect(generatePhrasebook).not.toHaveBeenCalled();

    appElement.querySelector('[data-action="creation/previous-question"]').click();
    expect(appElement.querySelector(".creation-question-label").textContent).toBe("Scene");
    expect(appElement.querySelector('input[type="radio"]:checked').value).toBe("Class");
    expect(appElement.querySelector('[data-action="creation/next-question"]').disabled).toBe(false);
    appElement.querySelector('[data-action="creation/next-question"]').click();
    expect(appElement.querySelector(".creation-question-label").textContent).toBe("Partner");
    expect(appElement.querySelector('input[type="radio"]:checked')).toBeNull();

    choosePreset(0);
    expect(appElement.querySelector('[data-action="creation/submit-context"]')).toBeNull();
    expect(generatePhrasebook).not.toHaveBeenCalled();
    appElement.querySelector('[data-action="creation/next-question"]').click();
    await vi.waitFor(() => expect(appElement.querySelector('[data-action="creation/submit-context"]')).not.toBeNull());
    expect(generatePhrasebook.mock.calls[0][0].answers).toEqual({
      Scene: "Class",
      Partner: "Friend",
    });
    expect(commitPhrasebook).not.toHaveBeenCalled();

    appElement.querySelector('[data-action="creation/back"]').click();
    expect(appElement.querySelector(".creation-question-label").textContent).toBe("Partner");
    expect(appElement.querySelector('input[type="radio"]:checked').value).toBe("Friend");
    appElement.querySelector('[data-action="creation/previous-question"]').click();
    expect(appElement.querySelector('input[type="radio"]:checked').value).toBe("Class");
    await gotoChecklist();
    expect(getTopics).toHaveBeenCalledTimes(1);
    expect(generatePhrasebook).toHaveBeenCalledTimes(1);
  });

  it("gates blank Other answers and saves escaped custom text entered without choosing its radio", async () => {
    const customAnswer = 'Dance "socials"><img src=x onerror="window.__injected=true">';
    generatePhrasebook.mockResolvedValueOnce(sampleGenerateResponse);
    await openQuestions();

    const radios = [...appElement.querySelectorAll('input[type="radio"]')];
    expect(radios.at(-1).dataset.action).toBe("creation/other");
    let input = appElement.querySelector(".creation-other-input");
    input.value = " \t ";
    input.dispatchEvent(new Event("input"));
    expect(appElement.querySelector('[data-action="creation/other"]').checked).toBe(true);
    expect(appElement.querySelector('[data-action="creation/next-question"]').disabled).toBe(true);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(appElement.querySelector(".creation-question")).not.toBeNull();
    expect(generatePhrasebook).not.toHaveBeenCalled();

    input = appElement.querySelector(".creation-other-input");
    input.value = `  ${customAnswer}  `;
    input.dispatchEvent(new Event("input"));
    expect(appElement.querySelector('[data-action="creation/next-question"]').disabled).toBe(false);
    expect(generatePhrasebook).not.toHaveBeenCalled();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => expect(appElement.querySelector('[data-action="creation/submit-context"]')).not.toBeNull());
    expect(generatePhrasebook.mock.calls[0][0].answers).toEqual({ "Salsa scene": customAnswer });

    appElement.querySelector('[data-action="creation/back"]').click();
    input = appElement.querySelector(".creation-other-input");
    expect(appElement.querySelector('[data-action="creation/other"]').checked).toBe(true);
    expect(input.value.trim()).toBe(customAnswer);
    expect(input.hasAttribute("onerror")).toBe(false);
    expect(appElement.querySelector("img")).toBeNull();
    appElement.querySelector('[data-action="creation/next-question"]').click();
    expect(generatePhrasebook).toHaveBeenCalledTimes(1);
    appElement.querySelector('[data-action="creation/submit-context"]').click();
    await waitForCommit();
    expect(commitPhrasebook.mock.calls[0][0].generation.answers)
      .toEqual({ "Salsa scene": customAnswer });
  });

  it("keeps __proto__ as a literal answer key in the frozen generation request", async () => {
    await openQuestions({
      context: {
        questions: [{ label: "__proto__", options: ["family", "friends"] }],
        checklist: [{ label: "Greetings", checked: true }],
      },
    });
    choosePreset(1);
    appElement.querySelector('[data-action="creation/next-question"]').click();
    await vi.waitFor(() => expect(appElement.querySelector('[data-action="creation/submit-context"]')).not.toBeNull());

    const generation = generatePhrasebook.mock.calls[0][0];
    expect(Object.hasOwn(getTopics.mock.calls[0][0].answers, "__proto__")).toBe(true);
    expect(getTopics.mock.calls[0][0].answers.__proto__).toBe("friends");
    expect(Object.hasOwn(generation.answers, "__proto__")).toBe(true);
    expect(generation.answers.__proto__).toBe("friends");

    appElement.querySelector('[data-action="creation/back"]').click();
    choosePreset(0);
    expect(generation.signal.aborted).toBe(true);
    expect(generation.answers.__proto__).toBe("friends");
  });

  it("exposes checklist selection and keeps keyboard focus on the changed conversation", async () => {
    const sheet = await openQuestions();
    await gotoChecklist();
    const selector = '[data-action="creation/toggle-checklist-item"][data-index="1"]';
    const row = appElement.querySelector(selector);
    expect(row.getAttribute("aria-pressed")).toBe("false");
    row.focus();
    row.click();
    const selectedRow = appElement.querySelector(selector);
    expect(selectedRow.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(selectedRow);
    selectedRow.click();
    expect(appElement.querySelector(selector).getAttribute("aria-pressed")).toBe("false");
    expect(document.activeElement).toBe(appElement.querySelector(selector));
    expect(generatePhrasebook).toHaveBeenCalledTimes(1);
    sheet.close();
  });

  it("caps checklist selection at six and never permits zero selected groups", async () => {
    await openQuestions({
      context: {
        questions: [{ label: "Style", options: ["Any"] }],
        checklist: Array.from({ length: 9 }, (_, index) => ({
          label: `Topic ${index}`,
          checked: index === 0,
        })),
      },
    });
    await gotoChecklist();
    const rows = appElement.querySelectorAll('[data-action="creation/toggle-checklist-item"]');
    rows[0].click();
    expect(rows[0].dataset.checked).toBe("true");
    for (let index = 1; index < rows.length; index += 1) {
      appElement.querySelectorAll('[data-action="creation/toggle-checklist-item"]')[index].click();
    }
    expect([...appElement.querySelectorAll(".creation-checklist-item")]
      .filter((row) => row.dataset.checked === "true")).toHaveLength(6);
  });
});

describe("openCreationPanel — speculative generation", () => {
  it("reuses pending and ready generation while answers remain unchanged", async () => {
    const generated = deferred();
    generatePhrasebook.mockReturnValueOnce(generated.promise);
    await openQuestions();

    await gotoChecklist();
    const signal = generatePhrasebook.mock.calls[0][0].signal;
    appElement.querySelector('[data-action="creation/back"]').click();
    await gotoChecklist();
    expect(getTopics).toHaveBeenCalledTimes(1);
    expect(generatePhrasebook).toHaveBeenCalledTimes(1);
    expect(signal.aborted).toBe(false);

    generated.resolve(sampleGenerateResponse);
    await Promise.resolve();
    await Promise.resolve();
    appElement.querySelector('[data-action="creation/back"]').click();
    await gotoChecklist();
    expect(getTopics).toHaveBeenCalledTimes(1);
    expect(generatePhrasebook).toHaveBeenCalledTimes(1);
    expect(commitPhrasebook).not.toHaveBeenCalled();
  });

  it("aborts superseded generation and ignores its late response", async () => {
    const oldRequest = deferred();
    const newRequest = deferred();
    generatePhrasebook
      .mockReturnValueOnce(oldRequest.promise)
      .mockReturnValueOnce(newRequest.promise);
    await openQuestions();

    await gotoChecklist();
    const oldSignal = generatePhrasebook.mock.calls[0][0].signal;
    appElement.querySelector('[data-action="creation/back"]').click();
    choosePreset(1);
    expect(oldSignal.aborted).toBe(true);
    expect(generatePhrasebook).toHaveBeenCalledTimes(1);
    appElement.querySelector('[data-action="creation/next-question"]').click();

    oldRequest.resolve(sampleGenerateResponse);
    await vi.waitFor(() => expect(appElement.querySelector('[data-action="creation/submit-context"]')).not.toBeNull());
    expect(commitPhrasebook).not.toHaveBeenCalled();
    expect(getTopics).toHaveBeenCalledTimes(2);
    expect(generatePhrasebook).toHaveBeenCalledTimes(2);
    expect(generatePhrasebook.mock.calls[1][0].answers).toEqual({ "Salsa scene": "Cuban style" });

    newRequest.resolve(sampleGenerateResponse);
  });

  it("invalidates speculation immediately when a retained Other answer becomes blank", async () => {
    await openQuestions();
    appElement.querySelector('[data-action="creation/other"]').click();
    expect(appElement.querySelector(".creation-question")).not.toBeNull();
    expect(appElement.querySelector('[data-action="creation/next-question"]').disabled).toBe(true);
    let input = appElement.querySelector(".creation-other-input");
    input.value = "Local salsa night";
    input.dispatchEvent(new Event("input"));
    appElement.querySelector('[data-action="creation/next-question"]').click();
    await vi.waitFor(() => expect(appElement.querySelector('[data-action="creation/submit-context"]')).not.toBeNull());
    const original = generatePhrasebook.mock.calls[0][0];

    appElement.querySelector('[data-action="creation/back"]').click();
    input = appElement.querySelector(".creation-other-input");
    input.value = "   ";
    input.dispatchEvent(new Event("input"));
    expect(original.signal.aborted).toBe(true);
    expect(original.answers).toEqual({ "Salsa scene": "Local salsa night" });
    expect(appElement.querySelector('[data-action="creation/next-question"]').disabled).toBe(true);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(generatePhrasebook).toHaveBeenCalledTimes(1);

    input = appElement.querySelector(".creation-other-input");
    input.value = "  Outdoor festival  ";
    input.dispatchEvent(new Event("input"));
    expect(generatePhrasebook).toHaveBeenCalledTimes(1);
    appElement.querySelector('[data-action="creation/next-question"]').click();
    await vi.waitFor(() => expect(appElement.querySelector('[data-action="creation/submit-context"]')).not.toBeNull());
    expect(generatePhrasebook).toHaveBeenCalledTimes(2);
    expect(generatePhrasebook.mock.calls[1][0].answers)
      .toEqual({ "Salsa scene": "Outdoor festival" });
  });

  it("keeps background generation errors off the checklist until Continue, then retries intact", async () => {
    generatePhrasebook
      .mockRejectedValueOnce(new Error("LLM request failed"))
      .mockResolvedValueOnce(sampleGenerateResponse);
    await openQuestions();
    await gotoChecklist();
    appElement.querySelectorAll('[data-action="creation/toggle-checklist-item"]')[1].click();
    await Promise.resolve();
    await Promise.resolve();
    expect(appElement.querySelector(".creation-error")).toBeNull();

    appElement.querySelector('[data-action="creation/submit-context"]').click();
    expect(appElement.querySelector(".creation-error").textContent).toContain("LLM request failed");
    appElement.querySelector('[data-action="creation/retry"]').click();
    expect(generatePhrasebook).toHaveBeenCalledTimes(2);
    expect([...appElement.querySelectorAll(".creation-checklist-item")]
      .map((row) => row.dataset.checked)).toEqual(["true", "true"]);
  });

  it("returns to the editable situation when Back is pressed while context is pending", async () => {
    const context = deferred();
    getContext.mockReturnValueOnce(context.promise);
    openCreationPanel(appElement, { lang: "es-419", ability: "none" }, () => {});
    typeAndSubmitTopic("dinner with family");
    expect(appElement.querySelector(".creation-generating")).not.toBeNull();
    const contextSignal = getContext.mock.calls[0][0].signal;
    appElement.querySelector('[data-action="creation/back"]').click();
    expect(contextSignal.aborted).toBe(true);
    expect(appElement.querySelector(".creation-input-field").value).toBe("dinner with family");
    context.resolve(sampleQuestionsResponse);
    await Promise.resolve();
    await Promise.resolve();
    expect(appElement.querySelector(".creation-question")).toBeNull();
    expect(generatePhrasebookImage).not.toHaveBeenCalled();
    expect(generatePhrasebook).not.toHaveBeenCalled();
  });

  it("submits a suggestion as the situation", async () => {
    getContext.mockResolvedValueOnce(sampleQuestionsResponse);
    openCreationPanel(appElement, { lang: "es-419", ability: "none", seed: "half-typed" }, () => {});
    appElement.querySelector('[data-action="creation/suggestion"][data-seed="Salsa dancing in Mexico City"]').click();
    expect(getContext.mock.calls[0][0]).toMatchObject({ seed: "Salsa dancing in Mexico City", language: "es-419" });
    expect(appElement.querySelector(".creation-term-text").textContent).toBe("Salsa dancing in Mexico City");
    await vi.waitFor(() => expect(appElement.querySelector(".creation-question")).not.toBeNull());
  });

  it.each(["scrim", "dispose"])("cancels pending preparation synchronously through %s", async (dismissal) => {
    const context = deferred();
    getContext.mockReturnValueOnce(context.promise);
    const onDismiss = vi.fn();
    const onCreated = vi.fn();
    const sheet = openCreationPanel(
      appElement, { lang: "es-419", ability: "none" }, onCreated, onDismiss,
    );
    typeAndSubmitTopic("dinner with family");
    const contextSignal = getContext.mock.calls[0][0].signal;
    const titleSignal = getPhrasebookTitle.mock.calls[0][0].signal;

    if (dismissal === "scrim") sheet.scrim.click();
    else sheet.dispose();

    expect(contextSignal.aborted).toBe(true);
    expect(titleSignal.aborted).toBe(true);
    if (dismissal === "dispose") expect(onDismiss).not.toHaveBeenCalled();
    sheet.dispose();
    sheet.dispose();
    expect(sheet.panel.isConnected).toBe(false);
    expect(sheet.scrim.isConnected).toBe(false);

    const replacement = openCreationPanel(appElement, { lang: "ja", seed: "New scene" }, () => {});
    context.resolve(sampleQuestionsResponse);
    await Promise.resolve();
    await Promise.resolve();
    expect(replacement.panel.querySelector(".creation-input-field").value).toBe("New scene");
    expect(generatePhrasebookImage).not.toHaveBeenCalled();
    expect(commitPhrasebook).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
    if (dismissal === "dispose") expect(onDismiss).not.toHaveBeenCalled();
    replacement.dispose();
  });

  it("immediately aborts speculative generation and unbound art on owner disposal", async () => {
    const generated = deferred();
    generatePhrasebook.mockReturnValueOnce(generated.promise);
    const onDismiss = vi.fn();
    const sheet = await openQuestions({ onDismiss });
    await gotoChecklist();
    sheet.dispose();
    expect(generatePhrasebook.mock.calls[0][0].signal.aborted).toBe(true);
    expect(generatePhrasebookImage.mock.calls[0][0].signal.aborted).toBe(true);
    generated.resolve(sampleGenerateResponse);
    await Promise.resolve();
    expect(commitPhrasebook).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(appElement.children).toHaveLength(0);
  });

  it("aborts context, title, and generation work on dismissal", async () => {
    const context = deferred();
    getContext.mockReturnValueOnce(context.promise);
    const first = openCreationPanel(appElement, { lang: "es-419", ability: "none" }, () => {});
    typeAndSubmitTopic("salsa dancing");
    const contextSignal = getContext.mock.calls[0][0].signal;
    const titleSignal = getPhrasebookTitle.mock.calls[0][0].signal;
    first.close();
    expect(contextSignal.aborted).toBe(true);
    expect(titleSignal.aborted).toBe(true);

    document.body.innerHTML = "";
    appElement = document.createElement("div");
    document.body.appendChild(appElement);
    const phrasebook = deferred();
    generatePhrasebook.mockReturnValueOnce(phrasebook.promise);
    const second = await openQuestions();
    await gotoChecklist();
    const phrasebookSignal = generatePhrasebook.mock.calls.at(-1)[0].signal;
    second.close();
    expect(phrasebookSignal.aborted).toBe(true);
    expect(generatePhrasebookImage.mock.calls.at(-1)[0].signal.aborted).toBe(true);
    phrasebook.resolve(sampleGenerateResponse);
    await Promise.resolve();
    expect(commitPhrasebook).not.toHaveBeenCalled();
  });
});

describe("openCreationPanel — atomic commit lifetime", () => {
  it("commits selected duplicate-title groups with frozen generation context", async () => {
    const store = await createStore();
    commitPhrasebook.mockImplementation((input, options) =>
      actualCommitPhrasebook(input, { ...options, store }));
    getPhrasebookTitle.mockResolvedValueOnce({ title: "Salsa Social Dancing" });

    const selectedFirst = phrase("selected-first", "Hola", "Hello");
    const discarded = phrase("discarded", "Adiós", "Goodbye");
    const selectedThird = phrase("selected-third", "Hola", "Hi there", "partner");
    const response = {
      schemaVersion: 4,
      title: "Ignored provider title",
      groups: [
        {
          id: fixtureUuid("same-a"),
          title: "Same title",
          thingsToSay: [{ id: fixtureUuid("essential-first"), card: selectedFirst.card }],
          likelyExchanges: [exchange("exchange-first", selectedFirst, phrase("unused", "Buenas.", "Hi."))],
          exampleConversation: [selectedFirst, phrase("reply-first", "Buenas.", "Hi.", "partner")],
          words: [{ id: fixtureUuid("family-first"), title: "Greetings", items: [word("hola", "hello", "greeting", source(selectedFirst, 0, 4)), word("saludo", "greeting", "salutation")] }],
        },
        {
          id: fixtureUuid("discarded-group"),
          title: "Discarded",
          thingsToSay: [{ id: fixtureUuid("essential-discarded"), card: discarded.card }],
          likelyExchanges: [exchange("exchange-discarded", discarded, phrase("unused", "Hasta luego.", "See you."))],
          exampleConversation: [discarded, phrase("reply-discarded", "Hasta luego.", "See you.", "partner")],
          words: [{ id: fixtureUuid("family-discarded"), title: "Farewells", items: [word("adiós", "goodbye", "farewell", source(discarded, 0, 5)), word("despedida", "farewell", "parting")] }],
        },
        {
          id: fixtureUuid("same-c"),
          title: "Same title",
          thingsToSay: [{ id: fixtureUuid("essential-third"), card: selectedThird.card }],
          likelyExchanges: [exchange("exchange-third", phrase("unused", "Buenas.", "Hi."), selectedThird)],
          exampleConversation: [phrase("question-third", "Buenas.", "Hi."), selectedThird],
          words: [{ id: fixtureUuid("family-third"), title: "Greetings", items: [word("hola", "hi", "greeting", source(selectedThird, 0, 4)), word("saludo", "greeting", "salutation")] }],
        },
      ],
      usage,
    };
    generatePhrasebook.mockResolvedValueOnce(response);
    let createdDeck = null;
    await openQuestions({
      context: {
        questions: sampleQuestionsResponse.questions,
        checklist: [
          { label: "Same title", checked: true },
          { label: "Discarded", checked: false },
          { label: "Same title", checked: false },
        ],
      },
      onCreated: (deck) => { createdDeck = deck; },
    });
    choosePreset(1);
    appElement.querySelector('[data-action="creation/next-question"]').click();
    await vi.waitFor(() => expect(appElement.querySelector('[data-action="creation/submit-context"]')).not.toBeNull());
    appElement.querySelectorAll('[data-action="creation/toggle-checklist-item"]')[2].click();
    appElement.querySelector('[data-action="creation/submit-context"]').click();
    await waitForCommit();
    await vi.waitFor(() => expect(createdDeck).toBeTruthy());

    expect(createdDeck.name).toBe("Salsa Social Dancing");
    expect(createdDeck.generation).toEqual({
      seed: "salsa dancing",
      ability: "none",
      answers: { "Salsa scene": "Cuban style" },
    });
    expect((await store.groups.where("deckId").equals(createdDeck.id).sortBy("position"))
      .map((group) => group.title)).toEqual(["Same title", "Same title"]);
    const occurrences = await store.occurrences.where("deckId").equals(createdDeck.id).toArray();
    expect(occurrences.filter((occurrence) => occurrence.section === "thingsToSay")
      .map((occurrence) => occurrence.translation).sort()).toEqual(["Hello", "Hi there"]);
    expect(occurrences.filter((occurrence) => occurrence.section === "exampleConversation")).toHaveLength(4);
    expect(await store.topicWords.where("deckId").equals(createdDeck.id).count()).toBe(4);
    expect(await store.cards.where("type").equals("word").count()).toBe(2);
    expect(await store.provenance.where("deckId").equals(createdDeck.id).count()).toBe(2);
    expect(getLastAbility("es-419")).toBe("none");
    store.close();
  });

  it("coalesces repeated Continue clicks into one commit", async () => {
    generatePhrasebook.mockResolvedValueOnce(sampleGenerateResponse);
    await openQuestions();
    await gotoChecklist();
    const continueButton = appElement.querySelector('[data-action="creation/submit-context"]');
    continueButton.click();
    continueButton.click();
    await waitForCommit();
    expect(commitPhrasebook).toHaveBeenCalledTimes(1);
  });

  it("aborts a real in-flight transaction on dismissal and leaves no rows", async () => {
    const store = await createStore();
    const settled = deferred();
    let commitSignal;
    commitPhrasebook.mockImplementation(async (input, options) => {
      commitSignal = options.signal;
      try {
        return await actualCommitPhrasebook(input, { ...options, store });
      } finally {
        settled.resolve();
      }
    });
    generatePhrasebook.mockResolvedValueOnce(sampleGenerateResponse);
    let created = false;
    const sheet = await openQuestions({ onCreated: () => { created = true; } });
    store.cards.hook("creating", () => sheet.close());
    await gotoChecklist();
    appElement.querySelector('[data-action="creation/submit-context"]').click();
    await settled.promise;

    expect(commitSignal.aborted).toBe(true);
    expect(await store.decks.count()).toBe(0);
    expect(await store.cards.count()).toBe(0);
    expect(await store.memberships.count()).toBe(0);
    expect(created).toBe(false);
    expect(getLastAbility("es-419")).toBeUndefined();
    await vi.waitFor(() => expect(generatePhrasebookImage.mock.calls[0][0].signal.aborted).toBe(true));
    store.close();
  });

  it("retains a transaction that completed before dismissal and remembers ability at that boundary", async () => {
    const store = await createStore();
    let sheet;
    let durableDeck;
    commitPhrasebook.mockImplementation(async (input, options) => {
      durableDeck = await actualCommitPhrasebook(input, { ...options, store });
      sheet.close();
      return durableDeck;
    });
    generatePhrasebook.mockResolvedValueOnce(sampleGenerateResponse);
    let created = false;
    sheet = await openQuestions({ onCreated: () => { created = true; } });
    await gotoChecklist();
    appElement.querySelector('[data-action="creation/submit-context"]').click();
    await waitForCommit();
    await vi.waitFor(() => expect(durableDeck).toBeTruthy());

    expect(await store.decks.get(durableDeck.id)).toEqual(durableDeck);
    expect(await store.cards.count()).toBeGreaterThan(0);
    expect(getLastAbility("es-419")).toBe("none");
    expect(created).toBe(false);
    expect(generatePhrasebookImage.mock.calls[0][0].signal.aborted).toBe(false);
    store.close();
  });

  it("surfaces transactional failure without rows or remembered ability", async () => {
    const store = await createStore();
    store.memberships.hook("creating", () => {
      throw new Error("Storage full");
    });
    commitPhrasebook.mockImplementation((input, options) =>
      actualCommitPhrasebook(input, { ...options, store }));
    generatePhrasebook.mockResolvedValueOnce(sampleGenerateResponse);
    await openQuestions();
    await gotoChecklist();
    appElement.querySelector('[data-action="creation/submit-context"]').click();
    await waitForCommit();
    await vi.waitFor(() => expect(appElement.querySelector(".creation-error")?.textContent)
      .toContain("Storage full"));

    expect(await store.decks.count()).toBe(0);
    expect(await store.cards.count()).toBe(0);
    expect(getLastAbility("es-419")).toBeUndefined();
    store.close();
  });
});

describe("openCreationPanel — title and ability", () => {
  it("freezes an available independent title when final creation starts", async () => {
    getPhrasebookTitle.mockResolvedValueOnce({ title: "Salsa Nights" });
    generatePhrasebook.mockResolvedValueOnce(sampleGenerateResponse);
    await openQuestions();
    await Promise.resolve();
    await gotoChecklist();
    appElement.querySelector('[data-action="creation/submit-context"]').click();
    await waitForCommit();

    expect(commitPhrasebook.mock.calls[0][0].name).toBe("Salsa Nights");
    expect(getPhrasebookTitle.mock.calls[0][0].signal.aborted).toBe(true);
  });

  it("falls back to the trimmed seed without waiting for naming", async () => {
    generatePhrasebook.mockResolvedValueOnce(sampleGenerateResponse);
    await openQuestions();
    await gotoChecklist();
    appElement.querySelector('[data-action="creation/submit-context"]').click();
    await waitForCommit();
    expect(commitPhrasebook.mock.calls[0][0].name).toBe("salsa dancing");
  });

  it("asks for an unsaved ability and remembers it only after commit succeeds", async () => {
    generatePhrasebook.mockResolvedValueOnce(sampleGenerateResponse);
    const committing = deferred();
    commitPhrasebook.mockReturnValueOnce(committing.promise);
    await openQuestions({ params: { lang: "es-419" } });
    expect(appElement.querySelector(".creation-question-label").textContent).toBe(ABILITY_QUESTION);
    expect(appElement.querySelector('input[type="radio"]:checked')).toBeNull();
    expect(appElement.querySelector('[data-action="creation/other"]')).toBeNull();
    expect(appElement.querySelector(".creation-other-input")).toBeNull();
    choosePreset(2);
    await gotoChecklist();
    expect(generatePhrasebook.mock.calls[0][0].ability).toBe("conversational");
    expect(getLastAbility("es-419")).toBeUndefined();

    appElement.querySelector('[data-action="creation/submit-context"]').click();
    await waitForCommit();
    expect(getLastAbility("es-419")).toBeUndefined();
    committing.resolve({
      ...committedDeck,
      generation: {
        ...committedDeck.generation,
        ability: "conversational",
      },
    });
    await vi.waitFor(() => expect(getLastAbility("es-419")).toBe("conversational"));
  });

  it("uses a remembered ability for both requests without asking again", async () => {
    setLastAbility("es-419", "basics");
    await openQuestions({ params: { lang: "es-419" } });
    expect(appElement.querySelector(".creation-question-label").textContent)
      .toBe(sampleQuestionsResponse.questions[0].label);
    expect(getContext).toHaveBeenCalledWith(expect.objectContaining({ ability: "basics" }));
    await gotoChecklist();
    expect(generatePhrasebook).toHaveBeenCalledWith(expect.objectContaining({ ability: "basics" }));
  });
});

describe("openCreationPanel — independent cover work", () => {
  it("creates and saves a phrasebook when the HTTP origin has no randomUUID", async () => {
    const store = await createStore();
    commitPhrasebook.mockImplementation((input, options) => actualCommitPhrasebook(input, { ...options, store }));
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    try {
      generatePhrasebook.mockResolvedValueOnce(sampleGenerateResponse);
      let created;
      await openQuestions({ onCreated: (deck) => { created = deck; } });
      await gotoChecklist();
      appElement.querySelector('[data-action="creation/submit-context"]').click();
      await vi.waitFor(() => expect(created).toBeTruthy(), { timeout: 2500 });
      const saved = await store.decks.get(created.id);
      expect(saved.illustration).toMatchObject({ kind: "stamps", color: STAMP_PLAN.color, stamps: STAMP_PLAN.stamps, state: "pending" });
      expect(saved.illustration.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect((await store.groups.where("deckId").equals(created.id).toArray()).map(group => group.title))
        .toEqual(["Ask someone to dance"]);
      await vi.waitFor(() => expect(appElement.querySelector(".creation-generating")).toBeNull());
    } finally {
      vi.unstubAllGlobals();
      store.close();
    }
  });

  it("shows an initialization error after context resolves and allows a fresh attempt", async () => {
    const entropy = vi.spyOn(crypto, "getRandomValues").mockImplementationOnce(() => {
      throw new Error("Randomness unavailable");
    });
    const sheet = openCreationPanel(appElement, { lang: "es-419", ability: "none" }, () => {});
    try {
      getContext.mockResolvedValue(sampleQuestionsResponse);
      typeAndSubmitTopic("salsa dancing");
      await vi.waitFor(() => expect(appElement.querySelector(".creation-error")?.textContent)
        .toContain("Randomness unavailable"));
      expect(appElement.querySelector(".creation-generating")).toBeNull();
      appElement.querySelector('[data-action="creation/retry"]').click();
      typeAndSubmitTopic("salsa dancing");
      await vi.waitFor(() => expect(appElement.querySelector(".creation-question-label")?.textContent)
        .toBe("Salsa scene"));
    } finally {
      entropy.mockRestore();
      sheet.close();
    }
  });

  it("reuses context art across answer changes and same-seed navigation, but cancels a replaced seed", async () => {
    await openQuestions();
    const originalSignal = generatePhrasebookImage.mock.calls[0][0].signal;
    expect(generatePhrasebookImage.mock.calls[0][0].stamps).toEqual(STAMP_PLAN.stamps);
    await gotoChecklist();
    appElement.querySelector('[data-action="creation/back"]').click();
    choosePreset(1);
    appElement.querySelector('[data-action="creation/next-question"]').click();
    await vi.waitFor(() => expect(appElement.querySelector('[data-action="creation/submit-context"]')).not.toBeNull());
    expect(generatePhrasebookImage).toHaveBeenCalledTimes(1);
    appElement.querySelector('[data-action="creation/back"]').click();
    appElement.querySelector('[data-action="creation/back"]').click();
    typeAndSubmitTopic("salsa dancing");
    expect(getContext).toHaveBeenCalledTimes(1);
    expect(generatePhrasebookImage).toHaveBeenCalledTimes(1);
    expect(originalSignal.aborted).toBe(false);

    appElement.querySelector('[data-action="creation/back"]').click();
    getContext.mockResolvedValueOnce({ ...sampleQuestionsResponse, artwork: { ...STAMP_PLAN, color: "blue" } });
    typeAndSubmitTopic("visiting a pharmacy");
    await vi.waitFor(() => expect(generatePhrasebookImage).toHaveBeenCalledTimes(2));
    expect(originalSignal.aborted).toBe(true);
    expect(generatePhrasebookImage.mock.calls[1][0].signal.aborted).toBe(false);
  });

  it.each([false, true])("saves delayed bound art after closing, with owner disposal %s", async (disposeOwner) => {
    const store = await createStore();
    commitPhrasebook.mockImplementation((input, options) => actualCommitPhrasebook(input, { ...options, store }));
    setDeckIllustration.mockImplementation((deckId, requestId, next) => actualSetDeckIllustration(deckId, requestId, next, store));
    const art = deferred();
    generatePhrasebookImage.mockReturnValueOnce(art.promise);
    generatePhrasebook.mockResolvedValueOnce(sampleGenerateResponse);
    const updated = vi.fn();
    let created;
    const sheet = await openQuestions({ onCreated: (deck) => { created = deck; }, onIllustrationUpdated: updated });
    await gotoChecklist();
    appElement.querySelector('[data-action="creation/submit-context"]').click();
    await vi.waitFor(() => expect(created).toBeTruthy(), { timeout: 2500 });
    if (disposeOwner) sheet.dispose();
    expect(created.illustration.state).toBe("pending");
    expect(generatePhrasebookImage.mock.calls[0][0].signal.aborted).toBe(false);
    art.resolve({ artwork: STAMP_ARTWORK });
    await vi.waitFor(async () => expect((await store.decks.get(created.id)).illustration.artwork).toEqual(STAMP_ARTWORK));
    if (disposeOwner) expect(updated).not.toHaveBeenCalled();
    else await vi.waitFor(() => expect(updated).toHaveBeenCalledWith(created.id, expect.objectContaining({ kind: "stamps", state: "ready", artwork: STAMP_ARTWORK })));
    store.close();
  });

  it("commits text with a failed illustration without retrying image providers", async () => {
    generatePhrasebookImage.mockRejectedValueOnce(new Error("Image unavailable"));
    generatePhrasebook.mockResolvedValueOnce(sampleGenerateResponse);
    let created = false;
    await openQuestions({ onCreated: () => { created = true; } });
    await gotoChecklist();
    appElement.querySelector('[data-action="creation/submit-context"]').click();
    await vi.waitFor(() => expect(created).toBe(true), { timeout: 2500 });
    expect(commitPhrasebook.mock.calls[0][0].illustration.state).toBe("failed");
    expect(generatePhrasebookImage).toHaveBeenCalledTimes(1);
  });

  it("aborts unbound art immediately when dismissed during the final text wait", async () => {
    const sheet = await openQuestions();
    await gotoChecklist();
    appElement.querySelector('[data-action="creation/submit-context"]').click();
    sheet.close();
    expect(generatePhrasebookImage.mock.calls[0][0].signal.aborted).toBe(true);
    expect(commitPhrasebook).not.toHaveBeenCalled();
  });
});

describe("openCreationPanel — post-context topics", () => {
  it("shows Choosing topics… while /topics is pending, renders revised topics, and sends them to /phrasebook", async () => {
    const topicsDeferred = deferred();
    getTopics.mockReturnValueOnce(topicsDeferred.promise);
    const sheet = await openQuestions();
    choosePreset(1);
    appElement.querySelector('[data-action="creation/next-question"]').click();

    expect(appElement.querySelector(".creation-panel-inner").dataset.step).toBe("choosing-topics");
    expect(appElement.querySelector(".creation-status-copy").textContent).toBe("Choosing topics…");
    expect(generatePhrasebook).not.toHaveBeenCalled();
    expect(getTopics).toHaveBeenCalledTimes(1);
    expect(getTopics.mock.calls[0][0]).toMatchObject({
      seed: "salsa dancing",
      language: "es-419",
      ability: "none",
      answers: { "Salsa scene": "Cuban style" },
      draftTopics: sampleQuestionsResponse.checklist,
    });

    const revised = [
      { label: "Ask for a Cuban-style dance", checked: true },
      { label: "Follow casino turns", checked: true },
      { label: "Thank your partner", checked: false },
    ];
    topicsDeferred.resolve({ checklist: revised, usage });
    await vi.waitFor(() => expect(appElement.querySelector(".creation-checklist")).not.toBeNull());
    expect([...appElement.querySelectorAll(".creation-checklist-item")].map((row) => row.textContent.trim()))
      .toEqual(revised.map((item) => item.label));
    expect(generatePhrasebook).toHaveBeenCalledTimes(1);
    expect(generatePhrasebook.mock.calls[0][0].checklist).toEqual(revised.map((item) => item.label));
    sheet.close();
  });

  it("revises from the original /context draft topics when an answer changes", async () => {
    const firstRevised = [
      { label: "Social warm-up", checked: true },
      { label: "Lead basic turns", checked: true },
    ];
    const secondRevised = [
      { label: "Cuban casino steps", checked: true },
      { label: "Rueda calls", checked: true },
    ];
    getTopics
      .mockResolvedValueOnce({ checklist: firstRevised, usage })
      .mockResolvedValueOnce({ checklist: secondRevised, usage });
    const sheet = await openQuestions();
    choosePreset(0);
    appElement.querySelector('[data-action="creation/next-question"]').click();
    await vi.waitFor(() => expect(appElement.querySelector(".creation-checklist")).not.toBeNull());
    expect([...appElement.querySelectorAll(".creation-checklist-item")].map((row) => row.textContent.trim()))
      .toEqual(["Social warm-up", "Lead basic turns"]);

    appElement.querySelector('[data-action="creation/back"]').click();
    choosePreset(1);
    appElement.querySelector('[data-action="creation/next-question"]').click();
    await vi.waitFor(() => expect([...appElement.querySelectorAll(".creation-checklist-item")].map((row) => row.textContent.trim()))
      .toEqual(["Cuban casino steps", "Rueda calls"]));

    expect(getTopics).toHaveBeenCalledTimes(2);
    expect(getTopics.mock.calls[1][0].draftTopics).toEqual(sampleQuestionsResponse.checklist);
    expect(generatePhrasebook.mock.calls[1][0].checklist).toEqual(["Cuban casino steps", "Rueda calls"]);
    sheet.close();
  });

  it("aborts in-flight /topics when Back is pressed and returns to the last question", async () => {
    const topicsDeferred = deferred();
    getTopics.mockReturnValueOnce(topicsDeferred.promise);
    const sheet = await openQuestions({
      context: {
        questions: [
          { label: "Scene", options: ["Social dancing", "Class"] },
          { label: "Partner", options: ["Friend", "Stranger"] },
        ],
        checklist: sampleQuestionsResponse.checklist,
      },
    });
    choosePreset(0);
    appElement.querySelector('[data-action="creation/next-question"]').click();
    choosePreset(1);
    appElement.querySelector('[data-action="creation/next-question"]').click();

    expect(appElement.querySelector(".creation-panel-inner").dataset.step).toBe("choosing-topics");
    const topicsSignal = getTopics.mock.calls[0][0].signal;
    appElement.querySelector('[data-action="creation/back"]').click();

    expect(topicsSignal.aborted).toBe(true);
    expect(appElement.querySelector(".creation-question-label").textContent).toBe("Partner");
    expect(appElement.querySelector('input[type="radio"]:checked').value).toBe("Stranger");
    topicsDeferred.resolve({ checklist: [{ label: "Stale topic", checked: true }], usage });
    await Promise.resolve();
    await Promise.resolve();
    expect(appElement.querySelector(".creation-checklist")).toBeNull();
    expect(generatePhrasebook).not.toHaveBeenCalled();
    sheet.close();
  });

  it("shows error with Retry-After on /topics failure, retries with preserved answers, and lets Back return to the last question", async () => {
    getTopics
      .mockRejectedValueOnce(Object.assign(new Error("Please wait 15 seconds before trying again."), { retryAfterSeconds: 15 }))
      .mockResolvedValueOnce({ checklist: [{ label: "Recovered topic", checked: true }], usage });
    const sheet = await openQuestions();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      choosePreset(1);
      appElement.querySelector('[data-action="creation/next-question"]').click();
      await vi.waitFor(() => expect(appElement.querySelector(".creation-error")).not.toBeNull());
      const retry = appElement.querySelector('[data-action="creation/retry"]');
      expect(retry.disabled).toBe(true);
      expect(appElement.querySelector('[data-action="creation/cancel"]').disabled).toBe(false);
      vi.advanceTimersByTime(15_000);
      expect(retry.disabled).toBe(false);

      retry.click();
      await vi.waitFor(() => expect(appElement.querySelector(".creation-checklist")).not.toBeNull());
      expect(getTopics).toHaveBeenCalledTimes(2);
      expect(getTopics.mock.calls[1][0]).toMatchObject({
        answers: { "Salsa scene": "Cuban style" },
        draftTopics: sampleQuestionsResponse.checklist,
      });
      expect(appElement.querySelector(".creation-checklist-item").textContent.trim()).toBe("Recovered topic");
    } finally {
      vi.useRealTimers();
      sheet.close();
    }

    document.body.innerHTML = "";
    appElement = document.createElement("div");
    document.body.appendChild(appElement);
    getTopics.mockRejectedValueOnce(new Error("Topics service unavailable"));
    const second = await openQuestions();
    choosePreset(0);
    appElement.querySelector('[data-action="creation/next-question"]').click();
    await vi.waitFor(() => expect(appElement.querySelector(".creation-error")).not.toBeNull());
    appElement.querySelector('[data-action="creation/back"]').click();
    expect(appElement.querySelector(".creation-question-label").textContent).toBe("Salsa scene");
    expect(appElement.querySelector('input[type="radio"]:checked').value).toBe("Latin America (neutral)");
    second.close();
  });

  it("aborts in-flight /topics when dismissed via scrim or dispose", async () => {
    const topicsDeferred = deferred();
    getTopics.mockReturnValueOnce(topicsDeferred.promise);
    const sheet = await openQuestions();
    choosePreset(0);
    appElement.querySelector('[data-action="creation/next-question"]').click();
    const signal = getTopics.mock.calls[0][0].signal;

    sheet.scrim.click();
    expect(signal.aborted).toBe(true);
    topicsDeferred.resolve({ checklist: [{ label: "Late topic", checked: true }], usage });
    await Promise.resolve();
    await Promise.resolve();
    expect(generatePhrasebook).not.toHaveBeenCalled();
  });
});

describe("openCreationPanel — language-relative suggestions", () => {
  it("provides 8 language-relative suggestions without fascist uncle and updates live on language switch", async () => {
    expect(CREATION_SUGGESTIONS).toHaveLength(8);
    expect(CREATION_SUGGESTIONS.join(" ")).not.toMatch(/fascist/i);
    expect(suggestionsForLanguage("ja")).toContain("Vegan dining in Tokyo");
    expect(suggestionsForLanguage("zh")).toContain("Vegan dining in Taipei");
    expect(suggestionsForLanguage("fr")).toContain("Vegan dining in Paris");
    expect(suggestionsForLanguage("es-ES")).toContain("Vegan dining in Madrid");
    expect(suggestionsForLanguage("es-419")).toContain("Vegan dining in Mexico City");
    expect(suggestionsForLanguage("cs")).toContain("Vegan dining in Prague");
    expect(suggestionsForLanguage("uk")).toContain("Vegan dining in Kyiv");

    getContext.mockResolvedValueOnce(sampleQuestionsResponse);
    const sheet = openCreationPanel(appElement, { lang: "ja", ability: "none", seed: "draft text" }, () => {});
    const seeds = () => [...appElement.querySelectorAll('[data-action="creation/suggestion"]')]
      .map((button) => button.dataset.seed);
    expect(seeds()).toHaveLength(8);
    expect(seeds()).toContain("Vegan dining in Tokyo");

    chooseLanguage("fr");
    expect(appElement.querySelector(".creation-input-field").value).toBe("draft text");
    expect(seeds()).toContain("Vegan dining in Paris");
    expect(seeds()).toContain("Surf vacation in Biarritz");
    expect(seeds()).not.toContain("Vegan dining in Tokyo");

    appElement.querySelector('[data-action="creation/suggestion"][data-seed="Vegan dining in Paris"]').click();
    expect(getContext).toHaveBeenCalledWith(expect.objectContaining({
      seed: "Vegan dining in Paris",
      language: "fr",
    }));
    sheet.close();
  });
});

describe("openCreationPanel — checklist default selection", () => {
  it("defaults only the first checklist topic to checked while still generating all topics", async () => {
    getTopics.mockResolvedValueOnce({
      checklist: [
        { label: "First topic", checked: true },
        { label: "Second topic", checked: true },
        { label: "Third topic", checked: true },
      ],
      usage,
    });
    const sheet = await openQuestions();
    await gotoChecklist();
    const rows = [...appElement.querySelectorAll('[data-action="creation/toggle-checklist-item"]')];
    expect(rows.map((row) => row.dataset.checked)).toEqual(["true", "false", "false"]);
    expect(rows.map((row) => row.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
    expect(generatePhrasebook.mock.calls[0][0].checklist).toEqual([
      "First topic",
      "Second topic",
      "Third topic",
    ]);
    sheet.close();
  });
});

describe("openCreationPanel — script-reading question and readingDisplay", () => {
  it.each([
    ["ja", "Can you read Hiragana and Katakana?"],
    ["uk", "Can you read Cyrillic?"],
  ])("asks %s script-reading after ability, omits Other, excludes from API, and remembers readingDisplay on commit", async (lang, expectedQuestion) => {
    generatePhrasebook.mockResolvedValue(sampleGenerateResponse);
    const sheet = await openQuestions({
      params: { lang },
      context: {
        questions: [
          { label: expectedQuestion, options: ["Model choice"] },
          { label: "Setting", options: ["Casual", "Formal"] },
        ],
        checklist: sampleQuestionsResponse.checklist,
      },
    });

    // 1. Ability question first
    expect(appElement.querySelector(".creation-question-label").textContent).toBe(ABILITY_QUESTION);
    choosePreset(1);
    appElement.querySelector('[data-action="creation/next-question"]').click();

    // 2. Client-owned script-reading question second (Yes/No only, no Other)
    expect(appElement.querySelector(".creation-question-label").textContent).toBe(expectedQuestion);
    expect([...appElement.querySelectorAll('[data-action="creation/answer"]')].map((radio) => radio.value))
      .toEqual(["Yes", "No"]);
    expect(appElement.querySelector('[data-action="creation/other"]')).toBeNull();
    expect(appElement.querySelector(".creation-other-input")).toBeNull();
    choosePreset(1); // "No"
    appElement.querySelector('[data-action="creation/next-question"]').click();

    // 3. Model context question third
    expect(appElement.querySelector(".creation-question-label").textContent).toBe("Setting");
    choosePreset(0);
    appElement.querySelector('[data-action="creation/next-question"]').click();
    await vi.waitFor(() => expect(appElement.querySelector(".creation-checklist")).not.toBeNull());

    // Script-reading answer is never sent to /topics or /phrasebook
    expect(getTopics.mock.calls[0][0].answers).toEqual({ Setting: "Casual" });
    expect(generatePhrasebook.mock.calls[0][0].answers).toEqual({ Setting: "Casual" });

    // Going back and flipping script-reading Yes <-> No does not re-fetch /topics or /phrasebook
    appElement.querySelector('[data-action="creation/back"]').click(); // Setting
    appElement.querySelector('[data-action="creation/back"]').click(); // Script reading
    expect(appElement.querySelector(".creation-question-label").textContent).toBe(expectedQuestion);
    choosePreset(0); // "Yes"
    choosePreset(1); // back to "No"
    await gotoChecklist();
    expect(getTopics).toHaveBeenCalledTimes(1);
    expect(generatePhrasebook).toHaveBeenCalledTimes(1);
    expect(getLastReadingDisplay(lang)).toBeUndefined();

    // Committing persists readingDisplay: "romanization" and remembers it per language
    appElement.querySelector('[data-action="creation/submit-context"]').click();
    await waitForCommit();
    expect(commitPhrasebook.mock.calls[0][0]).toMatchObject({
      lang,
      readingDisplay: "romanization",
      generation: { seed: "salsa dancing", ability: "basics", answers: { Setting: "Casual" } },
    });
    await vi.waitFor(() => expect(getLastReadingDisplay(lang)).toBe("romanization"));
    sheet.close();

    // Second creation in the same language skips both ability and script-reading questions
    commitPhrasebook.mockClear();
    const second = await openQuestions({
      params: { lang },
      context: {
        questions: [{ label: "Setting", options: ["Casual", "Formal"] }],
        checklist: sampleQuestionsResponse.checklist,
      },
    });
    expect(appElement.querySelector(".creation-question-label").textContent).toBe("Setting");
    await gotoChecklist();
    appElement.querySelector('[data-action="creation/submit-context"]').click();
    await waitForCommit();
    expect(commitPhrasebook.mock.calls[0][0].readingDisplay).toBe("romanization");
    second.close();
  });

  it("commits readingDisplay 'reading' when the learner answers Yes to script reading", async () => {
    generatePhrasebook.mockResolvedValueOnce(sampleGenerateResponse);
    const sheet = await openQuestions({ params: { lang: "uk", ability: "basics" } });
    expect(appElement.querySelector(".creation-question-label").textContent).toBe("Can you read Cyrillic?");
    choosePreset(0); // "Yes"
    await gotoChecklist();
    appElement.querySelector('[data-action="creation/submit-context"]').click();
    await waitForCommit();
    expect(commitPhrasebook.mock.calls[0][0].readingDisplay).toBe("reading");
    await vi.waitFor(() => expect(getLastReadingDisplay("uk")).toBe("reading"));
    sheet.close();
  });

  it("does not ask a script-reading question for French, Spanish variants, Chinese, or Czech", async () => {
    for (const lang of ["fr", "es-419", "es-ES", "zh", "cs"]) {
      const sheet = await openQuestions({ params: { lang, ability: "basics" } });
      expect(appElement.querySelector(".creation-question-label").textContent).toBe("Salsa scene");
      sheet.dispose();
    }
  });
});

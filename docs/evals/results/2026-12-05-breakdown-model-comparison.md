---
kind: record
status: current
summary: "Breakdown model comparison on the production prompt: Gemini 3.5 Flash Lite stays the only model near the 3–4 s target (3.5 s); DeepSeek V4.1 Flash is valid 12/12 at a third of the cost but 5.1 s with a 10.7 s tail; with reduced reasoning Gemini 3.8 Flash (low) and Gemini 4 Hydrogen (minimal) are valid 12/12 with good notes but take 10–17 s; GPT-5.6 Luna and default-thinking Gemini 3.8 Flash take 19–23 s."
verified: 2026-12-05
---

# Breakdown models compared

On 2026-12-05 the owner asked how other models compare with production Gemini 3.5 Flash Lite on quality and speed for `/phrase-breakdown`, then asked for reduced-reasoning runs of Gemini 3.8 Flash and Gemini 4 Hydrogen in place of Luna, and approved the paid runs. No production setting changed.

**Outcome:** informational; no model change decided. A setting to switch the breakdown model without a code change is a [backlog todo](../../todo/backlog/provider-switching.md).

## Method

- **Runner:** `api/evals/scripts/eval-phrase-breakdown.js`, the four fixtures, three samples each, the production prompt adopted the same day ([grammar and examples record](2026-12-05-breakdown-grammar-examples.md)).
- **Models and routes:**
  - Gemini 3.5 Flash Lite: Vertex AI, the production adapter. Numbers are from the adoption record's v3 round, which used the same prompt.
  - DeepSeek V4.1 Flash: OpenRouter through the production adapter (`--backend=deepseek-v4.1-flash`), no JSON mode or schema for breakdowns. Cost is at the adapter's capped list rates.
  - Gemini 3.8 Flash: Vertex AI, the production adapter (`--backend=g-flash`), default thinking. Its output tokens include thinking tokens.
  - GPT-5.6 Luna: OpenRouter (`--openrouter-model=openai/gpt-5.6-luna`), default reasoning, no JSON mode, because the direct OpenAI key may be stale. Cost is OpenRouter's reported charge.
  - Gemini 3.8 Flash at low thinking: Vertex AI (`--backend=g-flash --reasoning=low`). Vertex rejects `MINIMAL` for this model with 400 "Thinking level is unsupported", so a first minimal round failed on all 12 calls without charge; `LOW` is its lowest level, and the Gemini adapter now accepts `reasoning: 'low'`.
  - Gemini 4 Hydrogen at minimal effort: OpenRouter (`--openrouter-model=google/gemini-4-hydrogen --reasoning=minimal`), list price $1.50 / $7.50 per million tokens. It still spent 882–1,892 reasoning tokens per call. One probe call (742 reasoning tokens) preceded the round.
- **Fixes during the run:** the first Luna pass recorded its reasoning-token count inside the wire usage block, which the validator rejects. The saved raw replies were revalidated offline with the production validators; no call was repeated. The runner now keeps reasoning tokens beside usage.
- **Review:** the assistant read every sample; judgments are the assistant's, not a native speaker's.

## Results

| | Gemini 3.5 Flash Lite | DeepSeek V4.1 Flash | Gemini 3.8 Flash | Gemini 3.8 Flash, low | Gemini 4 Hydrogen, minimal | GPT-5.6 Luna |
|---|---|---|---|---|---|---|
| Valid runs | 11/12 | 12/12 | 9/12 | 12/12 | 12/12 | 11/12 |
| Repeated-Word findings | 5 | 0 | 2 | 3 | 6 | 6 |
| Call time mean / median / slowest | 3.48 / 3.23 / 5.33 s | 5.11 / 4.16 / 10.66 s | 22.83 / 24.24 / 29.95 s | 13.09 / 10.18 / 46.35 s | 17.40 / 17.43 / 23.61 s | 18.59 / 17.71 / 28.94 s |
| Output tokens per call | 1,228 | 1,009 | 3,263 (with thinking) | 1,154 (with thinking) | 2,579 (1,355 reasoning) | 2,090 (516–1,034 reasoning) |
| Cost per breakdown | $0.0036 | $0.0013 | $0.0135 | $0.0056 | $0.0219 | $0.0026 |
| Grammar notes / examples per phrase | 1.0 / 1.9 | 1.8 / 4.2 | 1.2 / 3.1 | 2.0 / 4.0 | 1.9 / 3.5 | 2.6 / 4.1 |

The paid runs for this comparison cost $0.55: DeepSeek $0.016, Gemini 3.8 Flash $0.162 at default thinking and $0.067 at low, Luna $0.031, and Gemini 4 Hydrogen $0.277 including the probe.

## Findings

- **Gemini 3.5 Flash Lite** remains the only model near the 3–4 s target. Its weak spot is Japanese Word readings on the restaurant fixture.
- **DeepSeek V4.1 Flash** keeps larger constructions together (me gustaría probar la sopa, 肉も魚も), has no repeated Words and writes the fullest grammar notes, but two notes were wrong (a godan polite-negative rule, and "mucho hambre"), one example copied the source phrase, it ignores the 1–2 example limit, and OpenRouter host routing gives a 7–11 s tail. Serving breakdowns from it needs a code change (`getBackendName` excludes it) and ideally JSON enforcement.
- **Gemini 3.8 Flash** wrote the most natural, context-aware examples (犬も猫も飼っていません, 卵も乳製品も食べられません), but default thinking makes it 6–9 times slower and three replies were cut off at the 4,096-token cap mid-JSON.
- **Gemini 3.8 Flash at low thinking** fixes the cut-off replies (12/12) and keeps good notes and examples (お酒もタバコもやりません, Quisiera ver el menú), but is still about 3 times slower than Flash Lite, the Spanish soup fixture averaged 22.7 s with one 46 s call, and it sometimes ignores the rules (examples that drop the chunk's construction, such as 肉が好きです for 肉も; grammar notes for は).
- **Gemini 4 Hydrogen at minimal effort** gives the cleanest teaching: accurate notes, idiomatic examples and labelled contrasts ("more direct", "casual"), with no wrong readings found. It is 5 times slower than Flash Lite and 6 times the cost, because it reasons even at minimal effort.
- **GPT-5.6 Luna** follows the example rules least: grammar notes and examples for は, la and です, word-by-word Japanese splits in one run, and wrong whole-word readings (好き(す), 行きましょう(い)). At default reasoning it is about 5 times slower than Flash Lite for a similar cost.

---
kind: spec
status: current
summary: "POST /phrasebook-image contract: one two-ink stamp sheet from the /context artwork plan via OpenRouter, cut on the server into a sprite PNG and a tiling layout."
sources: [api/src/phrasebook-image/index.js, api/src/phrasebook-image/prompt.js, api/src/phrasebook-image/stamps.js, api/src/phrasebook-image/tile.js, api/src/phrasebook-image/token.js, api/src/protection/work.js, api/src/schema/index.ts]
verified: 2026-12-11
---

# POST /phrasebook-image

## Purpose and boundaries

Independent artwork generation for a new phrasebook: the eight stamp subjects that [`/context`](context.md) planned become one generated sheet of rubber-stamp prints, which the server cuts into a sprite of ink masks and a layout for a tiled background and an emblem. The endpoint makes one image-provider call and no language-model prompt call. Image failure remains failed artwork generation even when creation can continue without it. Rendering (palette, tint, lattice, emblem) belongs to the clients ([web architecture](../web/architecture.md), [iOS architecture](../ios/architecture.md)); client binding, cancellation and late artwork belong to [guided creation](../web/guided-creation.md#guided-creation); persistence belongs to [library storage and lifecycle](../library-lifecycle.md#illustration-persistence). See the [API overview](../api-design.md) for routing and outcome conventions.

The server owns the model, provider, prompt, aspect ratio and output. Only server-side `OPENROUTER_API_KEY` is required. The call goes to OpenRouter chat completions (`IMAGE_MODEL`, `IMAGE_PROVIDER`, `IMAGE_MAX_TOKENS`, `IMAGE_MAX_PRICE` in `api/src/phrasebook-image/index.js`): `google/gemini-3.1-flash-lite-image` with `modalities: ['image', 'text']`, `max_tokens: 2048`, `reasoning: { effort: 'minimal' }` and a 16:9 aspect ratio, pinned to OpenRouter's `google-vertex/global` provider with `allow_fallbacks: false`, `data_collection: 'deny'` and `max_price` caps (`prompt: 0.25`, `completion: 1.5` USD/M). The [provider endpoints](https://openrouter.ai/api/v1/models/google/gemini-3.1-flash-lite-image/endpoints) list per-token prices; a sheet measured $0.0337 ([stamp-sheet evaluation](../evals/results/2026-12-08-stamp-sheet-models.md)), and the reported cost is authoritative.

## Request and response

### Request

```json
{"stamps":[{"subject":"a surfboard standing upright","size":"large"},{"subject":"a scarlet macaw","size":"large","accent":"the macaw's feathers"}, "…six more"]}
```

The body must be `{stamps, token?}`, the `PhrasebookImageRequest` type in `api/src/schema/index.ts`, checked by `validatePhrasebookImageRequest`: 8 stamps, each with a trimmed nonblank `subject` (at most `MAX_STAMP_SUBJECT` UTF-16 units), a `size` from `STAMP_SIZES` and an optional trimmed `accent` (at most `MAX_STAMP_ACCENT`), with at most `MAX_STAMP_ACCENTS` accents, plus `token` — a stateless HMAC-SHA256 artwork token (`api/src/phrasebook-image/token.js`, 15-minute TTL) minted by `/context` over the exact serialized `stamps` array. In protected staging and production environments (`PROTECTION_ENV` `staging` or `production`), a valid non-expired `token` matching `stamps` is mandatory before admission (`400` otherwise); local/unit calls omit it unless present. Any other field, including a free-text prompt, model, provider or URL, is rejected with 400. Clients send the `stamps` and `token` that `/context` returned, in order; the request carries no colour, because colour is applied when rendering.

The server builds the sheet prompt from the stamps (`buildStampSheetPrompt` in `api/src/phrasebook-image/prompt.js`, version v2 of the [stamp-sheet evaluation](../evals/index.md)): two rows of four separate prints in sheet order, black ink with the named accent part in pure red, on white paper. It is generation guidance; the cut below is what the endpoint enforces.

### Response

```ts
{
  artwork: {
    sprite: {dataUrl: string; mediaType: 'image/png'; width: number; height: number};
    layout: {
      version: 1;
      emblem: number;
      lattice: {kind: 'staggered-rows'; cellWidth: number; cellHeight: number};
      tile?: {
        kind: 'diagonal'; width: number; height: number; angle: number;
        placements: {stamp: number; x: number; y: number; rotation: number}[];
      };
      stamps: {
        width: number; height: number; rotation: number;
        base: {x: number; y: number}; accent: {x: number; y: number} | null;
        tint: {hue: number; lightness: number};
      }[];
    };
  };
  usage: {
    model: string; costUsd: number | null; durationMs: number;
    stages: {provider: string; model: string; costUsd: number | null; durationMs: number}[];
  };
}
```

`StampArtwork` and `StampLayout` in `api/src/schema/index.ts` own the field meanings; every response passes `validatePhrasebookImageResponse` before it is sent, and one that does not is a 502. All positions and sizes are sprite pixels:

- **Sprite:** a grey-and-alpha PNG whose grey is 0 and whose alpha is ink coverage. The first row holds each stamp's base mask, already rotated; a second row, present when any stamp has an accent, holds accent masks directly below their base.
- **Stamps:** 8 placements in sheet order, top row left to right and then the bottom row, which is request order when the model draws the prints where the prompt numbers them; nothing checks which subject each print shows. `rotation` (clockwise degrees, within ±8) is baked into the sprite. `tint` shifts that stamp's base colour by up to ±18° of hue and ±0.05 OKLCH lightness. `accent` is null when the stamp has no red ink (less than 0.5% of its ink), whatever the request said.
- **Emblem:** always 0, the first stamp, the sheet's top-left print.
- **Lattice:** the legacy cell size of the staggered-rows tile, kept for backwards compatibility with older clients and saved phrasebooks that omit `tile`.
- **Tile:** optional `1×` diagonally repeating cluster packed from the eight cut silhouettes (`packDiagonalTile` in `api/src/phrasebook-image/tile.js`). Each stamp appears once per period (zero duplicates) with contour-to-contour whitespace equalized via 2 px Signed Distance Fields targeting 12 CSS px at the 88 CSS px tallest-stamp display height, tilted ±20° on screen (compensating for baked `stamp.rotation` and the 16° diagonal repeat angle). Coordinates and period dimensions are in sprite pixels; `placements[].x` and `y` are stamp centres inside `[0, width] × [0, height]` and `placements[].rotation` is the pattern-space rotation before `patternTransform="rotate(angle) scale(...)"`.

Rotation, tint and tile arrangement are seeded from a hash of the generated image file (`sheetSeed` in `api/src/phrasebook-image/stamps.js`), so the same sheet always gives the same artwork.

Usage has exactly one stage with `provider: 'openrouter'` and the fixed model. A finite nonnegative reported charge (`usage.cost` in the provider reply) is used for both stage and aggregate cost; an unavailable or invalid cost is null in both, never zero. The stage duration is the provider call; the aggregate includes decoding and cutting. Durations are integer milliseconds.

## Generated sheet acceptance

The provider reply must be JSON with exactly one choice whose message holds exactly one image whose `choices[0].message.images[0].image_url.url` is a string. Decoding then requires a `data:image/png` or `data:image/jpeg` base64 URL; the model returns JPEG today. Any other URL, a remote one included, fails decoding, redirects are rejected and nothing is fetched. The bounded HTTP body is at most 8 MiB + 64 KiB; the base64 text at most 8 MiB, length divisible by four, valid characters with at most two padding characters; the decoded file at most 6 MiB with the PNG or JPEG signature its media type names.

Sharp reads the metadata within 4,000,000 pixels, requires a single-page image of the declared format, and then decodes it fully with `failOn: 'warning'`, so corrupt data fails. The sheet is flattened onto white and fitted inside 1,600 pixels (`readSheet`), which keeps the sprite inside the 4-megapixel artwork bound. Aspect ratio is not enforced.

## Cutting

`cutSheet` in `api/src/phrasebook-image/stamps.js` owns the method; `api/evals/scripts/stamp-preview.js` runs the same code on saved sheets.

1. **Ink separation.** Paper brightness is estimated per 48-pixel block and interpolated, with a global black point; base ink is 1 − red and accent ink is red − green, after levels.
2. **Bands.** Inked rows and then, within each row band, inked columns form bands separated by blank runs. Bands with under 2% of the largest band's ink are stray specks and dropped; the closest bands merge until two rows and four columns remain.
3. **Stamps.** In each cell, connected ink shapes under 2% of the largest shape and outside the large shapes' bounds are specks and removed; the stamp is cropped to the remaining shapes with a 4-pixel margin.
4. **Sprite and tile.** Each stamp's masks are rotated by its seeded angle and packed with 8 pixels of padding; `packDiagonalTile` then builds 2 px SDFs of the filled silhouettes, runs four-start toroidal contour-equidistant relaxation with progressive compaction, and picks the arrangement with the smallest toroidal void and most uniform inter-contour gaps.

A sheet that does not cut into exactly two rows of four stamps (too few prints, prints that touch, a blank sheet) is a controlled 502. Cutting, sprite packing and diagonal tile packing run synchronously on the event loop, about 0.6–0.7 seconds together for a 1376 × 768 sheet on a development machine.

## Pipeline and step outcomes

These IDs are logical documentation checkpoints, not extra calls. Apply the shared [success/warning/failure method](../evals/index.md#step-outcomes-and-criteria) at the named step and scope. A failed request logs `request_failed` with `failureStep` set to the runtime step in progress: `credentials`, `call`, `envelope`, `decode`, `cut` or `assemble`. `image.quality` is evaluation-only visual review of subjects, style and cut, not a runtime stage.

| Step | Responsibility / success | Warning or recovery | Failure |
|---|---|---|---|
| `image.request` | Validate the exact eight-stamp request. | No extra controls, prompts or URLs. | Invalid or extra fields: 400 before provider work. |
| `image.prompt` | Build the fixed sheet prompt and provider request from the stamps. | No language-model call or model/provider fallback. | Missing credentials: 502 before dispatch. |
| `image.call` | One bounded chat-completions call and read. | No retry, redirect or fallback. | HTTP, oversized body, deadline or transport failure: 502. |
| `image.envelope.decode` | Extract exactly one image URL string. | No alternate selection or envelope repair. | Not exactly one choice or one image, or no URL string: 502. |
| `image.decode` | Require an inline PNG or JPEG data URL, decode bounded base64, check the signature and fully decode the image. | No remote fetch or encoding repair. | Remote or other non-data URL, wrong format, oversized, corrupt or over the pixel bound: 502. |
| `image.cut` | Separate inks and cut two rows of four stamps, dropping stray specks. | Specks are removed silently; a stamp without red ink gets no accent mask. | Any other stamp count: 502. |
| `image.assemble` | Seed rotation and tint, pack the sprite, build the layout and one-stage usage, and validate the response. | Unknown cost stays null; success logs level 0. | A response outside the shared contract: 502. |
| `image.respond` | Return HTTP 200 artwork and usage. | Loss of the artwork can be nonblocking at client-creation scope. | Invalid input: 400; controlled failure: 502. No response to a disconnected client. |

## Execution limits and recovery

One provider invocation has a 120-second deadline covering the whole operation, including reading, decoding and cutting. Disconnect aborts work. There is no automatic retry, redirect or provider/model fallback. Client retry and stale-response behavior is separate from this operation's outcome.

The handler accepts `{signal, fetchImpl}` for protected routing and offline tests. The router injects an attempt-tracked fetch (`trackedFetch` in `api/src/protection/work.js`); the reply's `usage.cost` is captured right after the bounded JSON decode, before envelope, image or cut validation can fail, so a paid sheet that fails to cut is still charged. A missing cost is charged `IMAGE_RESERVE_MICROS` as an estimate, except after a provider HTTP 429 that reports no usage, which is a known zero charge ([settlement](../api-design.md#api-protection)). Cancellation prevents additional work, but a local abort does not prove the remote operation ended.

Admission (`buildWorkPlan` in `api/src/protection/policy.js`) gives the route weight 8, one attempt, a 120-second deadline and a reserve of `IMAGE_RESERVE_MICROS`, a verified fixed amount that already includes its margin; without it the route returns 503 while priced text endpoints keep working ([API protection](../api-design.md#api-protection)). The model is priced per token, and one sheet is one image (1,120 image tokens) plus a short prompt, bounded by `max_tokens: 2048`, `reasoning: { effort: 'minimal' }` and OpenRouter `max_price` caps: a sheet costs about $0.034 (measured $0.0337), which with the 25% margin gives a reserve of 42,500 micros ([price verification](environment-setup.md#inventory-and-prerequisites)). The request body limit (`BODY_LIMITS` in `api/src/protection/body.js`) is about twice the largest valid request written in 3-byte characters.

The cut establishes layout, ink separation and bounds, not subject relevance, style or legibility. Known limits from the [stamp-sheet evaluation](../evals/results/2026-12-08-stamp-sheet-models.md): accents can cover a whole subject rather than a part, JPEG halves colour resolution so accent edges are softer, and only one seed has been reviewed.

## Implementation references

- [`api/src/phrasebook-image/index.js`](../../api/src/phrasebook-image/index.js): `parsePhrasebookImageRequest`, `performPhrasebookImage`, `handlePhrasebookImage`; provider call, OpenRouter routing/price/token caps, envelope and decode bounds, deadline and disconnect handling.
- [`api/src/phrasebook-image/prompt.js`](../../api/src/phrasebook-image/prompt.js): `buildStampSheetPrompt`.
- [`api/src/phrasebook-image/stamps.js`](../../api/src/phrasebook-image/stamps.js): `readSheet`, `cutSheet`, `stampSprite`, `sheetSeed`.
- [`api/src/phrasebook-image/tile.js`](../../api/src/phrasebook-image/tile.js): `packDiagonalTile` (2 px SDF contour-equidistant 1× diagonal tile packer).
- [`api/src/phrasebook-image/token.js`](../../api/src/phrasebook-image/token.js): `signArtworkToken`, `verifyArtworkToken`.
- [`api/src/context/prompt.txt`](../../api/src/context/prompt.txt): how the stamp subjects are planned.

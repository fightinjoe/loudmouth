export const SCHEMA_VERSION = 2 as const;
export const PHRASEBOOK_SCHEMA_VERSION = 4 as const;

export type Lang = 'zh' | 'ja' | 'es' | 'es-ES' | 'es-419' | 'cs' | 'uk' | 'fr';
export type ReadingToken = [string, string | null];
export type PartOfSpeech =
  | 'noun'
  | 'verb'
  | 'adjective'
  | 'adverb'
  | 'pronoun'
  | 'determiner'
  | 'preposition'
  | 'postposition'
  | 'conjunction'
  | 'particle'
  | 'interjection'
  | 'numeral'
  | 'expression'
  | 'other';

export type Form = {
  text: string;
  reading?: ReadingToken[];
  romanization?: string;
};

export type Snapshot = Form & {
  lang: Lang;
  translation: string;
};

export type SourceRef = {
  cardId?: string;
  occurrenceId?: string;
};

export type PhraseSource = {
  snapshot: Snapshot;
  ref?: SourceRef;
};

export type Evidence = PhraseSource & {
  span: {
    start: number;
    end: number;
  };
};

export type CommonCard = Form & {
  lang: Lang;
  translation: string;
  definition?: string;
  formality?: 'casual' | 'polite' | 'formal' | 'slang' | 'vulgar';
  notes?: string;
  example?: Form & { translation?: string };
};

export type Word = CommonCard & {
  type: 'word';
  partOfSpeech: PartOfSpeech;
  senseKey: string;
};

export type Phrase = CommonCard & {
  type: 'phrase';
};

export type Chunk = CommonCard & {
  type: 'chunk';
  source: Evidence;
  role: string;
  explanation: string;
};

export type Card = Word | Phrase | Chunk;

export type Candidate = {
  card: Card;
  sources?: Evidence[];
};

export type ExistingUsage = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number | null;
  durationMs: number;
};

export type PhrasebookPhrase = {
  id: string;
  card: Phrase;
};

export type PhrasebookConversationLine = PhrasebookPhrase & {
  speaker: 'you' | 'partner';
};

export type PhrasebookExchange = {
  id: string;
  title: string;
  lines: { speaker: 'you' | 'partner'; responses: PhrasebookPhrase[] }[];
};

export type PhrasebookWordFamily = {
  id: string;
  title: string;
  items: (Candidate & { card: Word })[];
};

export type PhrasebookGroup = {
  id: string;
  title: string;
  thingsToSay: PhrasebookPhrase[];
  likelyExchanges: PhrasebookExchange[];
  words: PhrasebookWordFamily[];
  exampleConversation: PhrasebookConversationLine[];
};

export type PhrasebookCountSection =
  | 'thingsToSay'
  | 'likelyExchanges'
  | 'exchangeTurns'
  | 'responses'
  | 'exampleConversation'
  | 'words';

/** Counts above these limits are kept and reported with a `count-overrun` flag; they are never rejected. */
export const PHRASEBOOK_COUNT_LIMITS: Readonly<Record<PhrasebookCountSection, number>> = Object.freeze({
  thingsToSay: 8,
  likelyExchanges: 4,
  exchangeTurns: 6,
  responses: 3,
  exampleConversation: 12,
  words: 18,
});

/** Most topics in one phrasebook: the `/context` checklist, the `/phrasebook` request and its response groups. */
export const PHRASEBOOK_MAX_TOPICS = 6;

/** `exchangeIndex` locates `exchangeTurns` and `responses`; `lineIndex` locates `responses`. */
export type PhrasebookCountOverrun = {
  section: PhrasebookCountSection;
  received: number;
  limit: number;
  exchangeIndex?: number;
  lineIndex?: number;
};

export type PhrasebookSection = 'thingsToSay' | 'likelyExchanges' | 'words' | 'exampleConversation';

/** Where a kept card's reading fails `readingSyllableMismatches`; `wordIndex` is in flat family/item order. */
export type PhrasebookReadingMismatch =
  | { section: 'thingsToSay'; index: number }
  | { section: 'likelyExchanges'; exchangeIndex: number; lineIndex: number; responseIndex: number }
  | { section: 'words'; wordIndex: number }
  | { section: 'exampleConversation'; lineIndex: number };

/**
 * Flags describe recoveries in an accepted response. English repairs: `content-dropped` (an invalid entry,
 * an exchange with fewer than two usable turns, or a lone word with no family to join), `word-family-merged`
 * (a one-word family's word moved into `familyIndex`), `speaker-repeated` (a kept turn by the same speaker as
 * the turn before it) and `section-missing` (no attempt produced a usable section; it is empty).
 * `reading-mismatch` marks a kept card whose Chinese reading cannot give one syllable per Han character.
 */
export type PhrasebookFlag =
  | { code: 'vocab-source-missing'; groupIndex: number; wordIndex: number; reason: 'unresolved' }
  | ({ code: 'count-overrun'; groupIndex: number } & PhrasebookCountOverrun)
  | { code: 'content-dropped'; groupIndex: number; section: PhrasebookSection; reason: 'invalid-entry' | 'too-few-turns' | 'single-word-family' }
  | { code: 'word-family-merged'; groupIndex: number; section: 'words'; familyIndex: number }
  | { code: 'speaker-repeated'; groupIndex: number; section: 'likelyExchanges' | 'exampleConversation'; exchangeIndex?: number; lineIndex: number }
  | { code: 'section-missing'; groupIndex: number; section: PhrasebookSection }
  | ({ code: 'reading-mismatch'; groupIndex: number } & PhrasebookReadingMismatch);

export type PhrasebookResponse = {
  schemaVersion: typeof PHRASEBOOK_SCHEMA_VERSION;
  title: string;
  groups: PhrasebookGroup[];
  flags: PhrasebookFlag[];
  usage: ExistingUsage;
};

export type Ability = 'none' | 'basics' | 'conversational';

export type ChecklistItem = {
  label: string;
  checked: boolean;
};

export type ContextResponse = {
  questions: { label: string; options: string[] }[];
  checklist: ChecklistItem[];
  artwork: ContextArtwork;
  usage: ExistingUsage;
};

export type TopicsRequest = {
  seed: string;
  language: Lang;
  ability: Ability;
  answers: Record<string, string>;
  draftTopics: ChecklistItem[];
};

export type TopicsResponse = {
  checklist: ChecklistItem[];
  usage: ExistingUsage;
};

export const ARTWORK_COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple'] as const;
export type ArtworkColor = typeof ARTWORK_COLORS[number];
export const STAMP_SIZES = ['large', 'medium', 'small'] as const;
export type StampSize = typeof STAMP_SIZES[number];
/** Stamps per sheet, drawn in two rows of four; the first is the emblem. */
export const STAMP_COUNT = 8;
export const MAX_STAMP_ACCENTS = 2;
export const MAX_STAMP_SUBJECT = 120;
export const MAX_STAMP_ACCENT = 60;

export type StampSubject = { subject: string; size: StampSize; accent?: string };

/** Seed-based artwork plan from /context: the base colour and the stamps to draw. */
export type ContextArtwork = { color: ArtworkColor; stamps: StampSubject[]; token?: string };

export type PhrasebookImageRequest = { stamps: StampSubject[]; token?: string };

export type OklchColor = { l: number; c: number; h: number };

/** Expanded editorial print-ink color names from the stamp color exploration (iteration 3). */
export const STAMP_PALETTE_COLORS = [
  'crimson', 'terracotta', 'ochre', 'olive', 'forest', 'teal', 'cobalt', 'indigo', 'plum',
] as const;
export type StampPaletteColor = typeof STAMP_PALETTE_COLORS[number];
export type ArtworkPaletteEntry = { base: OklchColor; accent: OklchColor; ui: OklchColor };

/** Per-stamp OKLCH lightness spread (±0.14) and hue swing (±8% = ±28.8°) applied around `base`. */
export const STAMP_BASE_LIGHTNESS_SPREAD = 0.14;
export const STAMP_BASE_HUE_SWING_DEG = 28.8;

/**
 * Expanded 9-color editorial print-ink palette in OKLCH (lightness 0–1, chroma, hue in degrees).
 * Bases sit in a restrained print mid-band (`L 0.64` + warm-hue lift around yellow, `C 0.085`) so
 * per-stamp lightness spread produces crisp anchors and airy washes on white paper; accents sit
 * 10% (`−36°`) below their base as deeper anchor ink (`L 0.52` + warm-hue lift, `C 0.105`, sRGB
 * gamut-fitted); `ui` holds Tailwind 800-level chrome (`L 0.445`, `C ≤ 0.135`, ≥7:1 on white).
 */
export const STAMP_PALETTE: Readonly<Record<StampPaletteColor, ArtworkPaletteEntry>> = Object.freeze({
  crimson: { base: { l: 0.6638, c: 0.085, h: 22 }, accent: { l: 0.5239, c: 0.105, h: 346 }, ui: { l: 0.445, c: 0.135, h: 22 } },
  terracotta: { base: { l: 0.7001, c: 0.085, h: 48 }, accent: { l: 0.5376, c: 0.105, h: 12 }, ui: { l: 0.445, c: 0.1214, h: 48 } },
  ochre: { base: { l: 0.7488, c: 0.085, h: 86 }, accent: { l: 0.5949, c: 0.105, h: 50 }, ui: { l: 0.445, c: 0.0912, h: 86 } },
  olive: { base: { l: 0.7199, c: 0.085, h: 124 }, accent: { l: 0.6494, c: 0.105, h: 88 }, ui: { l: 0.445, c: 0.1106, h: 124 } },
  forest: { base: { l: 0.6706, c: 0.085, h: 156 }, accent: { l: 0.6218, c: 0.105, h: 120 }, ui: { l: 0.445, c: 0.1081, h: 156 } },
  teal: { base: { l: 0.6433, c: 0.085, h: 198 }, accent: { l: 0.5481, c: 0.105, h: 162 }, ui: { l: 0.445, c: 0.0758, h: 198 } },
  cobalt: { base: { l: 0.6401, c: 0.085, h: 242 }, accent: { l: 0.5222, c: 0.0894, h: 206 }, ui: { l: 0.445, c: 0.1057, h: 242 } },
  indigo: { base: { l: 0.64, c: 0.085, h: 278 }, accent: { l: 0.5201, c: 0.105, h: 242 }, ui: { l: 0.445, c: 0.135, h: 278 } },
  plum: { base: { l: 0.6411, c: 0.085, h: 330 }, accent: { l: 0.5201, c: 0.105, h: 294 }, ui: { l: 0.445, c: 0.135, h: 330 } },
});

/**
 * Wire-color rendering palette mapping the six `/context` `ARTWORK_COLORS` onto their corresponding
 * `STAMP_PALETTE` editorial print-ink entries.
 */
export const ARTWORK_PALETTE: Readonly<Record<ArtworkColor, ArtworkPaletteEntry>> = Object.freeze({
  red: STAMP_PALETTE.crimson,
  orange: STAMP_PALETTE.terracotta,
  yellow: STAMP_PALETTE.ochre,
  green: STAMP_PALETTE.forest,
  blue: STAMP_PALETTE.cobalt,
  purple: STAMP_PALETTE.plum,
});

export type PhrasebookImage = {
  dataUrl: string;
  mediaType: 'image/png';
  width: number;
  height: number;
};

/** A position in the sprite, in sprite pixels. */
export type SpriteSlot = { x: number; y: number };

export type StampPlacement = {
  /** Size of the rotated stamp, in sprite pixels; the base and accent slots share it. */
  width: number;
  height: number;
  /** Clockwise degrees already baked into the sprite. */
  rotation: number;
  base: SpriteSlot;
  accent: SpriteSlot | null;
  /** Shift of this stamp's base colour: hue in degrees, OKLCH lightness. */
  tint: { hue: number; lightness: number };
};

/** One stamp placement inside a diagonally repeating wallpaper tile, in sprite pixels. */
export type StampTilePlacement = {
  /** Index into `StampLayout.stamps` (0..7). */
  stamp: number;
  /** Centre x inside `[0, tile.width]`, in sprite pixels. */
  x: number;
  /** Centre y inside `[0, tile.height]`, in sprite pixels. */
  y: number;
  /** Clockwise degrees inside pattern space (counter-rotated by `-tile.angle`). */
  rotation: number;
};

/** A 1× tessellated wallpaper tile: one copy per stamp, contour-equalized and repeated diagonally. */
export type StampTile = {
  kind: 'diagonal';
  /** Repeat period width, in sprite pixels. */
  width: number;
  /** Repeat period height, in sprite pixels. */
  height: number;
  /** Clockwise diagonal repeat angle in degrees. */
  angle: number;
  /** One placement per stamp (no duplicates before repeating). */
  placements: StampTilePlacement[];
};

export type StampLayout = {
  version: 1;
  /** Index of the stamp shown alone as the phrasebook's icon. */
  emblem: number;
  /** Staggered rows: odd rows shift half a cell; each stamp is centred in its cell. Sprite pixels. */
  lattice: { kind: 'staggered-rows'; cellWidth: number; cellHeight: number };
  /** Optional 1× diagonal tessellation tile; older saved phrasebooks omit it and fall back to `lattice`. */
  tile?: StampTile;
  stamps: StampPlacement[];
};

/** A transparent PNG whose alpha holds the base masks, and below them the accent masks. */
export type StampArtwork = { sprite: PhrasebookImage; layout: StampLayout };

export type PhrasebookImageResponse = {
  artwork: StampArtwork;
  usage: {
    model: string;
    costUsd: number | null;
    durationMs: number;
    stages: {
      provider: string;
      model: string;
      costUsd: number | null;
      durationMs: number;
    }[];
  };
};

export type BreakdownGenerationContext = {
  seed: string;
  ability: 'none' | 'basics' | 'conversational';
  answers: Record<string, string>;
};

export type BreakdownContext = {
  generation?: BreakdownGenerationContext;
  groupTitle?: string;
  speaker?: 'you' | 'partner';
};

export type BreakdownRequest = {
  schemaVersion: typeof SCHEMA_VERSION;
  source: PhraseSource;
  context?: BreakdownContext;
};

export type BreakdownWordTarget = {
  kind: 'word';
  index: number;
};

export type BreakdownChunkTarget = {
  kind: 'chunk';
  card: Chunk;
};

export type BreakdownGrammar = {
  name: string;
  note: string;
};

export type BreakdownExample = {
  text: string;
  translation: string;
  reading?: ReadingToken[];
  romanization?: string;
};

export type BreakdownChunk = {
  start: number;
  end: number;
  text: string;
  gloss: string;
  role: string;
  explanation: string;
  words: Candidate[];
  target: BreakdownWordTarget | BreakdownChunkTarget;
  grammar?: BreakdownGrammar;
  examples?: BreakdownExample[];
};

/** `reading-mismatch` marks a generated Word or example whose Chinese reading fails `readingSyllableMismatches`. */
export type BreakdownFlag =
  | { code: 'word-source-missing'; chunkIndex: number; wordIndex: number; reason: 'omitted' | 'unresolved' }
  | { code: 'reading-mismatch'; chunkIndex: number; wordIndex: number }
  | { code: 'reading-mismatch'; chunkIndex: number; exampleIndex: number };

export type BreakdownResponse = {
  schemaVersion: typeof SCHEMA_VERSION;
  chunks: BreakdownChunk[];
  flags: BreakdownFlag[];
  usage: ExistingUsage;
};

export type CardBatch = {
  schemaVersion: typeof SCHEMA_VERSION;
  cards: Candidate[];
};

export const LANGS: readonly Lang[] = Object.freeze(['zh', 'ja', 'es', 'es-ES', 'es-419', 'cs', 'uk', 'fr']);
export const PARTS_OF_SPEECH: readonly PartOfSpeech[] = [
  'noun',
  'verb',
  'adjective',
  'adverb',
  'pronoun',
  'determiner',
  'preposition',
  'postposition',
  'conjunction',
  'particle',
  'interjection',
  'numeral',
  'expression',
  'other',
];
const FORMALITIES = ['casual', 'polite', 'formal', 'slang', 'vulgar'] as const;
const SPEAKERS = ['you', 'partner'] as const;
const ABILITIES = ['none', 'basics', 'conversational'] as const;
const CARD_TYPES = ['word', 'phrase', 'chunk'] as const;
const MAX_CONTENT_STRING = 2_000;
const MAX_ROLE = 200;
const MAX_EXPLANATION = 1_000;
const MAX_GLOSS = 500;
const MAX_SENSE_KEY = 120;
const MAX_GROUP_TITLE = 120;
const MAX_PHRASEBOOK_TITLE = 200;
const COUNT_SECTIONS = Object.keys(PHRASEBOOK_COUNT_LIMITS) as PhrasebookCountSection[];
const PHRASEBOOK_SECTIONS: readonly PhrasebookSection[] = ['thingsToSay', 'likelyExchanges', 'words', 'exampleConversation'];
const MAX_CHUNKS = 32;
const MAX_WORDS_PER_CHUNK = 32;
const MAX_GRAMMAR_NAME = 80;
const MAX_GRAMMAR_NOTE = 1_000;
const MAX_EXAMPLES_PER_CHUNK = 4;
const MAX_EXAMPLE_TEXT = 500;
const MAX_EXAMPLE_TRANSLATION = 500;
const SENSE_KEY_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MEANINGFUL_PATTERN = /[^\p{P}\p{White_Space}]/u;
const IGNORABLE_PATTERN = /^[\p{P}\p{White_Space}]*$/u;

function objectValue(value: unknown, prefix: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${prefix} must be an object`);
  }
  return value as Record<string, unknown>;
}

function assertExactFields(
  value: Record<string, unknown>,
  allowed: readonly string[],
  prefix: string,
): void {
  const accepted = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!accepted.has(key)) throw new Error(`${prefix}.${key} is not allowed`);
  }
}

function requiredString(value: unknown, prefix: string, maximum: number): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${prefix} must be a nonblank string`);
  }
  if (value.length > maximum) {
    throw new Error(`${prefix} must be at most ${maximum} UTF-16 code units`);
  }
  return value;
}
function nonblankString(value: unknown, prefix: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${prefix} must be a nonblank string`);
  }
  return value;
}

function enumValue<T extends string>(
  value: unknown,
  accepted: readonly T[],
  prefix: string,
): T {
  if (typeof value !== 'string' || !accepted.some((candidate) => candidate === value)) {
    throw new Error(`${prefix} must be one of ${accepted.map((item) => JSON.stringify(item)).join(', ')}`);
  }
  return value as T;
}

function optionalString(
  value: Record<string, unknown>,
  field: string,
  prefix: string,
  maximum: number,
): void {
  if (Object.hasOwn(value, field)) requiredString(value[field], `${prefix}.${field}`, maximum);
}

function nonnegativeInteger(value: unknown, prefix: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${prefix} must be a nonnegative integer`);
  }
  return value;
}

function splitsSurrogatePair(text: string, offset: number): boolean {
  if (offset <= 0 || offset >= text.length) return false;
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

function assertMeaningful(value: string, prefix: string): void {
  if (!MEANINGFUL_PATTERN.test(value)) {
    throw new Error(`${prefix} must contain content other than punctuation or whitespace`);
  }
}

function validateRef(value: unknown, prefix: string): SourceRef {
  const ref = objectValue(value, prefix);
  assertExactFields(ref, ['cardId', 'occurrenceId'], prefix);
  const hasCardId = Object.hasOwn(ref, 'cardId');
  const hasOccurrenceId = Object.hasOwn(ref, 'occurrenceId');
  if (!hasCardId && !hasOccurrenceId) {
    throw new Error(`${prefix} must contain cardId or occurrenceId`);
  }
  if (hasCardId) nonblankString(ref.cardId, `${prefix}.cardId`);
  if (hasOccurrenceId) nonblankString(ref.occurrenceId, `${prefix}.occurrenceId`);
  return value as SourceRef;
}

function validateFormFields(
  value: Record<string, unknown>,
  prefix: string,
  textMaximum = MAX_CONTENT_STRING,
): void {
  const text = requiredString(value.text, `${prefix}.text`, textMaximum);
  if (Object.hasOwn(value, 'reading')) {
    validateReadingTokens(value.reading, text, `${prefix}.reading`);
  }
  optionalString(value, 'romanization', prefix, MAX_CONTENT_STRING);
}

function validateExample(value: unknown, prefix: string): void {
  const example = objectValue(value, prefix);
  assertExactFields(example, ['text', 'reading', 'romanization', 'translation'], prefix);
  validateFormFields(example, prefix);
  optionalString(example, 'translation', prefix, MAX_CONTENT_STRING);
}

function validatePhraseSource(value: unknown, prefix: string): PhraseSource {
  const source = objectValue(value, prefix);
  assertExactFields(source, ['snapshot', 'ref'], prefix);
  validateSnapshot(source.snapshot, `${prefix}.snapshot`);
  if (Object.hasOwn(source, 'ref')) validateRef(source.ref, `${prefix}.ref`);
  return value as PhraseSource;
}

function validateUsage(value: unknown, prefix: string): ExistingUsage {
  const usage = objectValue(value, prefix);
  assertExactFields(
    usage,
    ['model', 'inputTokens', 'outputTokens', 'totalTokens', 'costUsd', 'durationMs'],
    prefix,
  );
  nonblankString(usage.model, `${prefix}.model`);
  const inputTokens = nonnegativeInteger(usage.inputTokens, `${prefix}.inputTokens`);
  const outputTokens = nonnegativeInteger(usage.outputTokens, `${prefix}.outputTokens`);
  const totalTokens = nonnegativeInteger(usage.totalTokens, `${prefix}.totalTokens`);
  if (totalTokens !== inputTokens + outputTokens) {
    throw new Error(`${prefix}.totalTokens must equal inputTokens + outputTokens`);
  }
  if (usage.costUsd !== null
    && (typeof usage.costUsd !== 'number' || !Number.isFinite(usage.costUsd) || usage.costUsd < 0)) {
    throw new Error(`${prefix}.costUsd must be a nonnegative finite number or null`);
  }
  nonnegativeInteger(usage.durationMs, `${prefix}.durationMs`);
  return value as ExistingUsage;
}

function sameReading(left: ReadingToken[] | undefined, right: ReadingToken[] | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left.length === right.length
    && left.every((token, index) => token[0] === right[index]?.[0] && token[1] === right[index]?.[1]);
}

function sameRef(left: SourceRef | undefined, right: SourceRef | undefined): boolean {
  return left?.cardId === right?.cardId
    && left?.occurrenceId === right?.occurrenceId
    && (left === undefined) === (right === undefined);
}

function sameSnapshot(left: Snapshot, right: Snapshot): boolean {
  return left.lang === right.lang
    && left.text === right.text
    && left.translation === right.translation
    && left.romanization === right.romanization
    && sameReading(left.reading, right.reading);
}

function assertSourceMatches(
  actual: PhraseSource,
  expected: PhraseSource,
  prefix: string,
): void {
  if (!sameSnapshot(actual.snapshot, expected.snapshot)) {
    throw new Error(`${prefix}.snapshot must exactly match the request source snapshot`);
  }
  if (!sameRef(actual.ref, expected.ref)) {
    throw new Error(`${prefix}.ref must exactly match the request source ref`);
  }
}

// Toneless pinyin syllables. Interjections written as a lone consonant (n, m, ng, hm, hng) are left out:
// they would let a dropped syllable pass as two ("hen" as "he" + "n").
const PINYIN_SYLLABLES = new Set((
  'a ai an ang ao ba bai ban bang bao bei ben beng bi bian biao bie bin bing bo bu '
  + 'ca cai can cang cao ce cen ceng cha chai chan chang chao che chen cheng chi chong chou chu chua chuai '
  + 'chuan chuang chui chun chuo ci cong cou cu cuan cui cun cuo da dai dan dang dao de dei den deng di dia '
  + 'dian diao die ding diu dong dou du duan dui dun duo e ei en eng er fa fan fang fei fen feng fo fou fu '
  + 'ga gai gan gang gao ge gei gen geng gong gou gu gua guai guan guang gui gun guo ha hai han hang hao he '
  + 'hei hen heng hong hou hu hua huai huan huang hui hun huo ji jia jian jiang jiao jie jin jing jiong jiu '
  + 'ju juan jue jun ka kai kan kang kao ke kei ken keng kong kou ku kua kuai kuan kuang kui kun kuo la lai '
  + 'lan lang lao le lei leng li lia lian liang liao lie lin ling liu lo long lou lu luan lue lun luo lv lve '
  + 'ma mai man mang mao me mei men meng mi mian miao mie min ming miu mo mou mu na nai nan nang nao ne nei '
  + 'nen neng ni nian niang niao nie nin ning niu nong nou nu nuan nue nun nuo nv nve o ou pa pai pan pang '
  + 'pao pei pen peng pi pian piao pie pin ping po pou pu qi qia qian qiang qiao qie qin qing qiong qiu qu '
  + 'quan que qun ran rang rao re ren reng ri rong rou ru rua ruan rui run ruo sa sai san sang sao se sen '
  + 'seng sha shai shan shang shao she shei shen sheng shi shou shu shua shuai shuan shuang shui shun shuo '
  + 'si song sou su suan sui sun suo ta tai tan tang tao te tei teng ti tian tiao tie ting tong tou tu tuan '
  + 'tui tun tuo wa wai wan wang wei wen weng wo wu xi xia xian xiang xiao xie xin xing xiong xiu xu xuan '
  + 'xue xun ya yan yang yao ye yi yin ying yo yong you yu yuan yue yun za zai zan zang zao ze zei zen zeng '
  + 'zha zhai zhan zhang zhao zhe zhei zhen zheng zhi zhong zhou zhu zhua zhuai zhuan zhuang zhui zhun zhuo '
  + 'zi zong zou zu zuan zui zun zuo'
).split(' '));
const MAX_PINYIN_SYLLABLE = 6;

/**
 * Every number of syllables the pinyin can be split into, or null when it is not pinyin. Tone marks, tone
 * numbers and case are ignored; spaces, apostrophes and other non-letters separate syllables. As in standard
 * pinyin, a syllable that starts with a, o or e follows another only after a separator, so "xie" is never
 * "xi" + "e". With `erhua`, a syllable may end in the erhua "r".
 */
function pinyinSyllableCounts(annotation: string, erhua: boolean): Set<number> | null {
  const parts = annotation.normalize('NFD').replace(/[\u0300-\u036f]/gu, '').toLowerCase()
    .split(/[^a-z]+/u).filter(Boolean);
  if (parts.length === 0) return null;
  let totals = new Set([0]);
  for (const part of parts) {
    const counts: Set<number>[] = [new Set([0])];
    for (let end = 1; end <= part.length; end += 1) {
      const here = new Set<number>();
      for (let start = Math.max(0, end - MAX_PINYIN_SYLLABLE - 1); start < end; start += 1) {
        const syllable = part.slice(start, end);
        const valid = (start === 0 || !/^[aoe]/u.test(syllable))
          && (PINYIN_SYLLABLES.has(syllable)
            || (erhua && syllable.length > 1 && syllable.endsWith('r') && PINYIN_SYLLABLES.has(syllable.slice(0, -1))));
        if (valid) for (const count of counts[start] ?? []) here.add(count + 1);
      }
      counts.push(here);
    }
    const partCounts = counts[part.length]!;
    if (partCounts.size === 0) return null;
    const next = new Set<number>();
    for (const total of totals) for (const count of partCounts) next.add(total + count);
    totals = next;
  }
  return totals;
}

/**
 * Indexes of Chinese reading tokens whose pinyin cannot have one syllable per Han character, such as
 * `["很高", "hěn"]`, which drops the syllable of 高. Each 儿 may be read as an erhua "r" instead of a
 * syllable. Tokens without Han characters, without an annotation, or with an annotation that is not
 * pinyin are not judged. Other languages return none: a Japanese reading can span several kanji.
 */
export function readingSyllableMismatches(lang: Lang, reading: readonly ReadingToken[] | undefined): number[] {
  if (lang !== 'zh' || reading === undefined) return [];
  const mismatches: number[] = [];
  reading.forEach(([base, annotation], index) => {
    if (annotation === null) return;
    const han = base.match(/\p{Script=Han}/gu)?.length ?? 0;
    if (han === 0) return;
    const erhua = base.match(/儿/gu)?.length ?? 0;
    const counts = pinyinSyllableCounts(annotation, erhua > 0);
    if (counts === null) return;
    for (let syllables = han - erhua; syllables <= han; syllables += 1) {
      if (counts.has(syllables)) return;
    }
    mismatches.push(index);
  });
  return mismatches;
}

function assertHanAnnotated(reading: ReadingToken[], prefix: string, label: string): void {
  if (reading.some(([base, annotation]) => annotation === null && /\p{Script=Han}/u.test(base))) {
    throw new Error(`${prefix} must annotate every ${label} Han character`);
  }
}

function assertGeneratedWordReading(card: Word, prefix: string): void {
  if (card.lang === 'ja' || card.lang === 'zh') {
    if (card.reading === undefined) {
      throw new Error(`${prefix}.reading is required for generated ${card.lang} words`);
    }
    assertHanAnnotated(card.reading, `${prefix}.reading`, 'dictionary-form');
  }
}

export function validateReadingTokens(
  reading: unknown,
  text: string,
  prefix = 'reading',
): ReadingToken[] {
  if (typeof text !== 'string') throw new Error(`${prefix} associated text must be a string`);
  if (!Array.isArray(reading) || reading.length === 0) {
    throw new Error(`${prefix} must be a nonempty ReadingToken array`);
  }
  let joined = '';
  for (let index = 0; index < reading.length; index += 1) {
    const token = reading[index];
    if (!Array.isArray(token) || token.length !== 2) {
      throw new Error(`${prefix}[${index}] must contain exactly [base, annotation]`);
    }
    const base = token[0];
    const annotation = token[1];
    if (typeof base !== 'string' || base.length === 0) {
      throw new Error(`${prefix}[${index}][0] must be a nonempty string`);
    }
    if (annotation !== null && (typeof annotation !== 'string' || annotation.trim() === '')) {
      throw new Error(`${prefix}[${index}][1] must be a nonblank string or null`);
    }
    joined += base;
  }
  if (joined !== text) throw new Error(`${prefix} bases must concatenate exactly to the associated text`);
  return reading as ReadingToken[];
}

export function validateSnapshot(snapshot: unknown, prefix = 'snapshot'): Snapshot {
  const value = objectValue(snapshot, prefix);
  assertExactFields(value, ['lang', 'text', 'reading', 'romanization', 'translation'], prefix);
  enumValue(value.lang, LANGS, `${prefix}.lang`);
  validateFormFields(value, prefix);
  requiredString(value.translation, `${prefix}.translation`, MAX_CONTENT_STRING);
  return snapshot as Snapshot;
}

export function validateEvidence(source: unknown, prefix = 'source'): Evidence {
  const value = objectValue(source, prefix);
  assertExactFields(value, ['snapshot', 'ref', 'span'], prefix);
  const snapshot = validateSnapshot(value.snapshot, `${prefix}.snapshot`);
  if (Object.hasOwn(value, 'ref')) validateRef(value.ref, `${prefix}.ref`);
  const span = objectValue(value.span, `${prefix}.span`);
  assertExactFields(span, ['start', 'end'], `${prefix}.span`);
  const start = nonnegativeInteger(span.start, `${prefix}.span.start`);
  const end = nonnegativeInteger(span.end, `${prefix}.span.end`);
  const text = snapshot.text;
  if (end <= start || end > text.length) {
    throw new Error(`${prefix}.span must be a nonempty [start, end) range within snapshot.text`);
  }
  if (splitsSurrogatePair(text, start) || splitsSurrogatePair(text, end)) {
    throw new Error(`${prefix}.span must not split a UTF-16 surrogate pair`);
  }
  assertMeaningful(text.slice(start, end), `${prefix}.span`);
  return source as Evidence;
}

export function validateCard(card: unknown, prefix = 'card'): Card {
  const value = objectValue(card, prefix);
  const type = enumValue(value.type, CARD_TYPES, `${prefix}.type`);
  const commonFields = [
    'type',
    'lang',
    'text',
    'reading',
    'romanization',
    'translation',
    'definition',
    'formality',
    'notes',
    'example',
  ];
  const variantFields = type === 'word'
    ? ['partOfSpeech', 'senseKey']
    : type === 'chunk'
      ? ['source', 'role', 'explanation']
      : [];
  assertExactFields(value, [...commonFields, ...variantFields], prefix);

  const lang = enumValue(value.lang, LANGS, `${prefix}.lang`);
  validateFormFields(value, prefix);
  requiredString(value.translation, `${prefix}.translation`, MAX_CONTENT_STRING);
  optionalString(value, 'definition', prefix, MAX_CONTENT_STRING);
  optionalString(value, 'notes', prefix, MAX_CONTENT_STRING);
  if (Object.hasOwn(value, 'formality')) {
    enumValue(value.formality, FORMALITIES, `${prefix}.formality`);
  }
  if (Object.hasOwn(value, 'example')) validateExample(value.example, `${prefix}.example`);

  if (type === 'word') {
    enumValue(value.partOfSpeech, PARTS_OF_SPEECH, `${prefix}.partOfSpeech`);
    const senseKey = requiredString(value.senseKey, `${prefix}.senseKey`, MAX_SENSE_KEY);
    if (!SENSE_KEY_PATTERN.test(senseKey)) {
      throw new Error(`${prefix}.senseKey must be a lowercase kebab-case concept identifier`);
    }
  } else if (type === 'chunk') {
    const source = validateEvidence(value.source, `${prefix}.source`);
    if (source.snapshot.lang !== lang) {
      throw new Error(`${prefix}.source.snapshot.lang must equal ${prefix}.lang`);
    }
    if (value.text !== source.snapshot.text.slice(source.span.start, source.span.end)) {
      throw new Error(`${prefix}.text must equal the exact source span`);
    }
    requiredString(value.role, `${prefix}.role`, MAX_ROLE);
    requiredString(value.explanation, `${prefix}.explanation`, MAX_EXPLANATION);
  }
  return card as Card;
}

export function validateCandidate(candidate: unknown, prefix = 'candidate'): Candidate {
  const value = objectValue(candidate, prefix);
  assertExactFields(value, ['card', 'sources'], prefix);
  const card = validateCard(value.card, `${prefix}.card`);
  if (Object.hasOwn(value, 'sources')) {
    if (card.type !== 'word') throw new Error(`${prefix}.sources is allowed only for word cards`);
    if (!Array.isArray(value.sources) || value.sources.length === 0) {
      throw new Error(`${prefix}.sources must be a nonempty Evidence array when present`);
    }
    for (let index = 0; index < value.sources.length; index += 1) {
      const source = validateEvidence(value.sources[index], `${prefix}.sources[${index}]`);
      if (source.snapshot.lang !== card.lang) {
        throw new Error(`${prefix}.sources[${index}].snapshot.lang must equal ${prefix}.card.lang`);
      }
    }
  }
  return candidate as Candidate;
}

export function normalizeIdentityText(text: string): string {
  if (typeof text !== 'string') throw new Error('text must be a string');
  return text.normalize('NFC').trim();
}

export function cardIdentity(card: unknown): string {
  const value = validateCard(card);
  if (value.type === 'word') {
    return JSON.stringify([
      'word',
      value.lang,
      normalizeIdentityText(value.text),
      value.partOfSpeech,
      value.senseKey,
    ]);
  }
  if (value.type === 'phrase') {
    return JSON.stringify(['phrase', value.lang, normalizeIdentityText(value.text)]);
  }
  return JSON.stringify([
    'chunk',
    value.lang,
    value.source.ref?.occurrenceId ?? null,
    value.source.snapshot.text,
    value.source.span.start,
    value.source.span.end,
  ]);
}

export function evidenceIdentity(evidence: unknown): string {
  const value = validateEvidence(evidence, 'evidence');
  return JSON.stringify([
    value.snapshot.lang,
    value.snapshot.text,
    value.snapshot.translation,
    value.ref?.occurrenceId ?? null,
    value.span.start,
    value.span.end,
  ]);
}

function validatePhrasebookGroups(groups: unknown[], prefix: string): Set<string> {
  const ids = new Set<string>();
  const uniqueId = (value: unknown, prefix: string): string => {
    const id = nonblankString(value, prefix);
    if (!UUID_PATTERN.test(id)) throw new Error(`${prefix} must be a UUID`);
    if (ids.has(id.toLowerCase())) throw new Error(`${prefix} must be globally unique`);
    ids.add(id.toLowerCase());
    return id;
  };
  let responseLang: Lang | undefined;
  const checkLanguage = (card: Card, prefix: string): void => {
    if (responseLang !== undefined && responseLang !== card.lang) {
      throw new Error(`${prefix}.lang must match the other response cards`);
    }
    responseLang = card.lang;
    if ((card.lang === 'ja' || card.lang === 'uk') && card.romanization !== undefined
      && (!/\p{Script=Latin}/u.test(card.romanization)
        || !/^[\p{Script=Latin}\p{M}\p{N}\p{P}\p{Zs}\p{Sc}°+=×÷±−<>~^]+$/u.test(card.romanization))) {
      throw new Error(`${prefix}.romanization must be Latin romanization`);
    }
  };
  const missingSourceCandidates = new Set<string>();
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
    const groupPrefix = `${prefix}[${groupIndex}]`;
    const group = objectValue(groups[groupIndex], groupPrefix);
    assertExactFields(group, ['id', 'title', 'thingsToSay', 'likelyExchanges', 'words', 'exampleConversation'], groupPrefix);
    uniqueId(group.id, `${groupPrefix}.id`);
    requiredString(group.title, `${groupPrefix}.title`, MAX_GROUP_TITLE);
    const phrases = new Map<string, Phrase>();
    const array = (value: unknown, minimum: number, field: string): unknown[] => {
      if (!Array.isArray(value) || value.length < minimum) {
        throw new Error(`${field} must contain at least ${minimum} items`);
      }
      return value;
    };
    const phrase = (value: unknown, field: string, speaker = false): void => {
      const entry = objectValue(value, field);
      assertExactFields(entry, speaker ? ['id', 'card', 'speaker'] : ['id', 'card'], field);
      const id = uniqueId(entry.id, `${field}.id`);
      const card = validateCard(entry.card, `${field}.card`);
      if (card.type !== 'phrase') throw new Error(`${field}.card.type must be "phrase"`);
      checkLanguage(card, `${field}.card`);
      phrases.set(id, card);
    };
    const turns = (value: unknown, minimum: number, field: string, options: boolean): void => {
      // Consecutive turns may share a speaker: a speaker can say two things in a row (flagged `speaker-repeated`).
      array(value, minimum, field).forEach((value, index) => {
        const linePrefix = `${field}[${index}]`;
        const line = objectValue(value, linePrefix);
        enumValue(line.speaker, SPEAKERS, `${linePrefix}.speaker`);
        if (options) {
          assertExactFields(line, ['speaker', 'responses'], linePrefix);
          array(line.responses, 1, `${linePrefix}.responses`).forEach((entry, option) => {
            phrase(entry, `${linePrefix}.responses[${option}]`);
          });
        } else phrase(line, linePrefix, true);
      });
    };
    // Things to say, Likely exchanges and Example conversation may be empty only when flagged `section-missing`.
    array(group.thingsToSay, 0, `${groupPrefix}.thingsToSay`).forEach((entry, index) => {
      phrase(entry, `${groupPrefix}.thingsToSay[${index}]`);
    });
    array(group.likelyExchanges, 0, `${groupPrefix}.likelyExchanges`).forEach((value, index) => {
      const field = `${groupPrefix}.likelyExchanges[${index}]`;
      const exchange = objectValue(value, field);
      assertExactFields(exchange, ['id', 'title', 'lines'], field);
      uniqueId(exchange.id, `${field}.id`);
      requiredString(exchange.title, `${field}.title`, MAX_GROUP_TITLE);
      turns(exchange.lines, 2, `${field}.lines`, true);
    });
    turns(group.exampleConversation, 0, `${groupPrefix}.exampleConversation`, false);
    if ((group.exampleConversation as unknown[]).length === 1) {
      throw new Error(`${groupPrefix}.exampleConversation must be empty or contain at least 2 lines`);
    }
    const candidates: { value: unknown; prefix: string }[] = [];
    array(group.words, 0, `${groupPrefix}.words`).forEach((value, index) => {
      const field = `${groupPrefix}.words[${index}]`;
      const family = objectValue(value, field);
      assertExactFields(family, ['id', 'title', 'items'], field);
      uniqueId(family.id, `${field}.id`);
      requiredString(family.title, `${field}.title`, MAX_GROUP_TITLE);
      array(family.items, 2, `${field}.items`).forEach((item, itemIndex) => {
        candidates.push({ value: item, prefix: `${field}.items[${itemIndex}]` });
      });
    });
    for (let wordIndex = 0; wordIndex < candidates.length; wordIndex += 1) {
      const { value, prefix } = candidates[wordIndex]!;
      const candidate = validateCandidate(value, prefix);
      if (candidate.card.type !== 'word') throw new Error(`${prefix}.card.type must be "word"`);
      checkLanguage(candidate.card, `${prefix}.card`);
      assertGeneratedWordReading(candidate.card, `${prefix}.card`);
      if (candidate.sources === undefined) missingSourceCandidates.add(`${groupIndex}:${wordIndex}`);
      for (let sourceIndex = 0; sourceIndex < (candidate.sources?.length ?? 0); sourceIndex += 1) {
        const sourcePrefix = `${prefix}.sources[${sourceIndex}]`;
        const source = candidate.sources![sourceIndex];
        const occurrenceId = source.ref?.occurrenceId;
        if (occurrenceId === undefined) throw new Error(`${sourcePrefix}.ref.occurrenceId is required`);
        if (source.ref?.cardId !== undefined) throw new Error(`${sourcePrefix}.ref.cardId is not valid for an unsaved phrase draft`);
        const phrase = phrases.get(occurrenceId);
        if (phrase === undefined) throw new Error(`${sourcePrefix}.ref.occurrenceId must reference a phrase in its owning group`);
        const expectedSnapshot: Snapshot = {
          lang: phrase.lang, text: phrase.text, translation: phrase.translation,
          ...(phrase.reading === undefined ? {} : { reading: phrase.reading }),
          ...(phrase.romanization === undefined ? {} : { romanization: phrase.romanization }),
        };
        if (!sameSnapshot(source.snapshot, expectedSnapshot)) {
          throw new Error(`${sourcePrefix}.snapshot must exactly match its referenced phrase`);
        }
      }
    }
  }
  return missingSourceCandidates;
}

export function validatePhrasebookGroup(value: unknown, prefix = 'group'): PhrasebookGroup {
  validatePhrasebookGroups([value], prefix);
  return value as PhrasebookGroup;
}

/** Every count in one group above PHRASEBOOK_COUNT_LIMITS, in display order. */
export function phrasebookCountOverruns(group: PhrasebookGroup): PhrasebookCountOverrun[] {
  const overruns: PhrasebookCountOverrun[] = [];
  const check = (section: PhrasebookCountSection, received: number, location: { exchangeIndex?: number; lineIndex?: number } = {}): void => {
    const limit = PHRASEBOOK_COUNT_LIMITS[section];
    if (received > limit) overruns.push({ section, received, limit, ...location });
  };
  check('thingsToSay', group.thingsToSay.length);
  check('likelyExchanges', group.likelyExchanges.length);
  group.likelyExchanges.forEach((exchange, exchangeIndex) => {
    check('exchangeTurns', exchange.lines.length, { exchangeIndex });
    exchange.lines.forEach((line, lineIndex) => check('responses', line.responses.length, { exchangeIndex, lineIndex }));
  });
  check('exampleConversation', group.exampleConversation.length);
  check('words', group.words.reduce((sum, family) => sum + family.items.length, 0));
  return overruns;
}

/** Every kept card in one group whose reading fails `readingSyllableMismatches`, in display order. */
export function phrasebookReadingMismatches(group: PhrasebookGroup): PhrasebookReadingMismatch[] {
  const mismatched = (card: Card): boolean => card.type !== 'chunk'
    && readingSyllableMismatches(card.lang, card.reading).length > 0;
  const found: PhrasebookReadingMismatch[] = [];
  group.thingsToSay.forEach((phrase, index) => {
    if (mismatched(phrase.card)) found.push({ section: 'thingsToSay', index });
  });
  group.likelyExchanges.forEach((exchange, exchangeIndex) => exchange.lines.forEach((line, lineIndex) => (
    line.responses.forEach((response, responseIndex) => {
      if (mismatched(response.card)) found.push({ section: 'likelyExchanges', exchangeIndex, lineIndex, responseIndex });
    })
  )));
  group.words.flatMap((family) => family.items).forEach((item, wordIndex) => {
    if (mismatched(item.card)) found.push({ section: 'words', wordIndex });
  });
  group.exampleConversation.forEach((line, lineIndex) => {
    if (mismatched(line.card)) found.push({ section: 'exampleConversation', lineIndex });
  });
  return found;
}

const READING_MISMATCH_LOCATION: Record<PhrasebookSection, string[]> = {
  thingsToSay: ['index'],
  likelyExchanges: ['exchangeIndex', 'lineIndex', 'responseIndex'],
  words: ['wordIndex'],
  exampleConversation: ['lineIndex'],
};

const readingMismatchIdentity = (groupIndex: number, mismatch: Record<string, unknown> & { section: PhrasebookSection }): string =>
  JSON.stringify(['reading-mismatch', groupIndex, mismatch.section, ...READING_MISMATCH_LOCATION[mismatch.section].map((field) => mismatch[field])]);

const overrunIdentity = (groupIndex: number, overrun: { section: string; exchangeIndex?: unknown; lineIndex?: unknown }): string =>
  JSON.stringify([groupIndex, overrun.section, overrun.exchangeIndex ?? null, overrun.lineIndex ?? null]);

export function validatePhrasebookResponse(value: unknown): PhrasebookResponse {
  const response = objectValue(value, 'response');
  assertExactFields(response, ['schemaVersion', 'title', 'groups', 'flags', 'usage'], 'response');
  if (response.schemaVersion !== PHRASEBOOK_SCHEMA_VERSION) {
    throw new Error(`response.schemaVersion must be ${PHRASEBOOK_SCHEMA_VERSION}`);
  }
  requiredString(response.title, 'response.title', MAX_PHRASEBOOK_TITLE);
  if (!Array.isArray(response.groups) || response.groups.length < 1 || response.groups.length > PHRASEBOOK_MAX_TOPICS) {
    throw new Error(`response.groups must contain 1 to ${PHRASEBOOK_MAX_TOPICS} groups`);
  }
  const missingSourceCandidates = validatePhrasebookGroups(response.groups, 'response.groups');
  if (!Array.isArray(response.flags)) throw new Error('response.flags must be an array');
  const groups = response.groups as PhrasebookGroup[];
  const overruns = new Map<string, PhrasebookCountOverrun>();
  groups.forEach((group, groupIndex) => {
    for (const overrun of phrasebookCountOverruns(group)) overruns.set(overrunIdentity(groupIndex, overrun), overrun);
  });
  const readingMismatches = new Set<string>();
  groups.forEach((group, groupIndex) => {
    for (const mismatch of phrasebookReadingMismatches(group)) readingMismatches.add(readingMismatchIdentity(groupIndex, mismatch));
  });
  const sectionMissing = (groupIndex: number, section: string): string => JSON.stringify(['section-missing', groupIndex, section]);
  const seenFlags = new Set<string>();
  for (let index = 0; index < response.flags.length; index += 1) {
    const prefix = `response.flags[${index}]`;
    const flag = objectValue(response.flags[index], prefix);
    const code = enumValue(flag.code, [
      'vocab-source-missing', 'count-overrun', 'content-dropped', 'word-family-merged', 'speaker-repeated', 'section-missing',
      'reading-mismatch',
    ], `${prefix}.code`);
    const groupIndex = nonnegativeInteger(flag.groupIndex, `${prefix}.groupIndex`);
    const group = groups[groupIndex];
    if (group === undefined) throw new Error(`${prefix}.groupIndex must reference a group`);
    // Flags with an identity may appear once; drops and merges can repeat.
    let identity: string | undefined;
    if (code === 'vocab-source-missing') {
      assertExactFields(flag, ['code', 'groupIndex', 'wordIndex', 'reason'], prefix);
      const wordIndex = nonnegativeInteger(flag.wordIndex, `${prefix}.wordIndex`);
      enumValue(flag.reason, ['unresolved'], `${prefix}.reason`);
      identity = `${groupIndex}:${wordIndex}`;
      if (!missingSourceCandidates.has(identity)) throw new Error(`${prefix} must reference vocabulary without source evidence`);
    } else if (code === 'count-overrun') {
      const section = enumValue(flag.section, COUNT_SECTIONS, `${prefix}.section`);
      const location = section === 'responses' ? ['exchangeIndex', 'lineIndex'] : section === 'exchangeTurns' ? ['exchangeIndex'] : [];
      assertExactFields(flag, ['code', 'groupIndex', 'section', 'received', 'limit', ...location], prefix);
      location.forEach((field) => nonnegativeInteger(flag[field], `${prefix}.${field}`));
      const received = nonnegativeInteger(flag.received, `${prefix}.received`);
      const limit = nonnegativeInteger(flag.limit, `${prefix}.limit`);
      identity = overrunIdentity(groupIndex, { ...flag, section });
      const expected = overruns.get(identity);
      if (expected === undefined || expected.received !== received || expected.limit !== limit) {
        throw new Error(`${prefix} must report a count above its limit`);
      }
    } else if (code === 'content-dropped') {
      assertExactFields(flag, ['code', 'groupIndex', 'section', 'reason'], prefix);
      enumValue(flag.section, PHRASEBOOK_SECTIONS, `${prefix}.section`);
      enumValue(flag.reason, ['invalid-entry', 'too-few-turns', 'single-word-family'], `${prefix}.reason`);
    } else if (code === 'word-family-merged') {
      assertExactFields(flag, ['code', 'groupIndex', 'section', 'familyIndex'], prefix);
      enumValue(flag.section, ['words'], `${prefix}.section`);
      if (nonnegativeInteger(flag.familyIndex, `${prefix}.familyIndex`) >= group.words.length) {
        throw new Error(`${prefix}.familyIndex must reference a word family`);
      }
    } else if (code === 'speaker-repeated') {
      const section = enumValue(flag.section, ['likelyExchanges', 'exampleConversation'], `${prefix}.section`);
      const exchange = section === 'likelyExchanges';
      assertExactFields(flag, ['code', 'groupIndex', 'section', ...(exchange ? ['exchangeIndex'] : []), 'lineIndex'], prefix);
      const lines: { speaker: string }[] | undefined = exchange
        ? group.likelyExchanges[nonnegativeInteger(flag.exchangeIndex, `${prefix}.exchangeIndex`)]?.lines
        : group.exampleConversation;
      const lineIndex = nonnegativeInteger(flag.lineIndex, `${prefix}.lineIndex`);
      if (lines === undefined || lineIndex < 1 || lineIndex >= lines.length || lines[lineIndex]!.speaker !== lines[lineIndex - 1]!.speaker) {
        throw new Error(`${prefix} must reference a turn that repeats the previous speaker`);
      }
      identity = JSON.stringify(['speaker-repeated', groupIndex, section, flag.exchangeIndex ?? null, lineIndex]);
    } else if (code === 'reading-mismatch') {
      const section = enumValue(flag.section, PHRASEBOOK_SECTIONS, `${prefix}.section`);
      const location = READING_MISMATCH_LOCATION[section];
      assertExactFields(flag, ['code', 'groupIndex', 'section', ...location], prefix);
      location.forEach((field) => nonnegativeInteger(flag[field], `${prefix}.${field}`));
      identity = readingMismatchIdentity(groupIndex, { ...flag, section });
      if (!readingMismatches.has(identity)) throw new Error(`${prefix} must reference a card whose reading misses or adds syllables`);
    } else {
      assertExactFields(flag, ['code', 'groupIndex', 'section'], prefix);
      const section = enumValue(flag.section, PHRASEBOOK_SECTIONS, `${prefix}.section`);
      if (group[section].length !== 0) throw new Error(`${prefix} must reference an empty section`);
      identity = sectionMissing(groupIndex, section);
    }
    if (identity !== undefined) {
      if (seenFlags.has(identity)) throw new Error(`${prefix} duplicates an earlier flag`);
      seenFlags.add(identity);
    }
  }
  groups.forEach((group, groupIndex) => {
    if (group.thingsToSay.length === 0 && group.likelyExchanges.length === 0 && group.exampleConversation.length === 0) {
      throw new Error(`response.groups[${groupIndex}] must contain at least one phrase`);
    }
    for (const section of ['thingsToSay', 'likelyExchanges', 'exampleConversation'] as const) {
      if (group[section].length === 0 && !seenFlags.has(sectionMissing(groupIndex, section))) {
        throw new Error(`response.groups[${groupIndex}].${section} is empty without a section-missing flag`);
      }
    }
  });
  validateUsage(response.usage, 'response.usage');
  return value as PhrasebookResponse;
}

export function validateContextResult(value: unknown): ContextResponse {
  const response = objectValue(value, 'response');
  assertExactFields(response, ['questions', 'checklist', 'artwork', 'usage'], 'response');
  if (!Array.isArray(response.questions) || response.questions.length < 1 || response.questions.length > 5) {
    throw new Error('response.questions must contain 1 to 5 questions');
  }
  const seenQuestionLabels = new Set<string>();
  response.questions.forEach((entry, index) => {
    const prefix = `response.questions[${index}]`;
    const question = objectValue(entry, prefix);
    assertExactFields(question, ['label', 'options'], prefix);
    const label = requiredString(question.label, `${prefix}.label`, 200).trim();
    if (seenQuestionLabels.has(label)) {
      throw new Error(`${prefix}.label duplicates an earlier question`);
    }
    seenQuestionLabels.add(label);
    if (!Array.isArray(question.options) || question.options.length < 2 || question.options.length > 5) {
      throw new Error(`${prefix}.options must contain 2 to 5 options`);
    }
    question.options.forEach((option, optionIndex) => requiredString(option, `${prefix}.options[${optionIndex}]`, 500));
  });
  if (!Array.isArray(response.checklist) || response.checklist.length < 1 || response.checklist.length > PHRASEBOOK_MAX_TOPICS) {
    throw new Error(`response.checklist must contain 1 to ${PHRASEBOOK_MAX_TOPICS} topics`);
  }
  response.checklist.forEach((entry, index) => {
    const prefix = `response.checklist[${index}]`;
    const item = objectValue(entry, prefix);
    assertExactFields(item, ['label', 'checked'], prefix);
    requiredString(item.label, `${prefix}.label`, MAX_GROUP_TITLE);
    if (typeof item.checked !== 'boolean') throw new Error(`${prefix}.checked must be a boolean`);
  });
  validateContextArtwork(response.artwork, 'response.artwork');
  validateUsage(response.usage, 'response.usage');
  return value as ContextResponse;
}

function validateChecklistItems(
  value: unknown,
  prefix: string,
  { unique = false }: { unique?: boolean } = {},
): ChecklistItem[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > PHRASEBOOK_MAX_TOPICS) {
    throw new Error(`${prefix} must contain 1 to ${PHRASEBOOK_MAX_TOPICS} topics`);
  }
  const seenLabels = unique ? new Set<string>() : null;
  value.forEach((entry, index) => {
    const itemPrefix = `${prefix}[${index}]`;
    const item = objectValue(entry, itemPrefix);
    assertExactFields(item, ['label', 'checked'], itemPrefix);
    const label = requiredString(item.label, `${itemPrefix}.label`, MAX_GROUP_TITLE).trim();
    if (seenLabels) {
      if (seenLabels.has(label)) {
        throw new Error(`${itemPrefix}.label duplicates an earlier topic`);
      }
      seenLabels.add(label);
    }
    if (typeof item.checked !== 'boolean') throw new Error(`${itemPrefix}.checked must be a boolean`);
  });
  return value as ChecklistItem[];
}

export function validateTopicsRequest(value: unknown): TopicsRequest {
  const request = objectValue(value, 'request');
  assertExactFields(request, ['seed', 'language', 'ability', 'answers', 'draftTopics'], 'request');
  requiredString(request.seed, 'request.seed', 200);
  enumValue(request.language, LANGS, 'request.language');
  enumValue(request.ability, ABILITIES, 'request.ability');
  const answers = objectValue(request.answers, 'request.answers');
  const answerEntries = Object.entries(answers);
  if (answerEntries.length > 5) {
    throw new Error('request.answers must contain at most 5 entries');
  }
  const seenAnswerKeys = new Set<string>();
  for (const [label, answer] of answerEntries) {
    const trimmedLabel = requiredString(label, `request.answers key ${JSON.stringify(label)}`, 200).trim();
    if (seenAnswerKeys.has(trimmedLabel)) {
      throw new Error(`request.answers key ${JSON.stringify(label)} duplicates an earlier key`);
    }
    seenAnswerKeys.add(trimmedLabel);
    requiredString(answer, `request.answers[${JSON.stringify(label)}]`, 500);
  }
  validateChecklistItems(request.draftTopics, 'request.draftTopics');
  return value as TopicsRequest;
}

export function validateTopicsResponse(value: unknown): TopicsResponse {
  const response = objectValue(value, 'response');
  assertExactFields(response, ['checklist', 'usage'], 'response');
  validateChecklistItems(response.checklist, 'response.checklist', { unique: true });
  validateUsage(response.usage, 'response.usage');
  return value as TopicsResponse;
}

export function validateStampSubjects(value: unknown, prefix = 'stamps'): StampSubject[] {
  if (!Array.isArray(value) || value.length !== STAMP_COUNT) throw new Error(`${prefix} must contain ${STAMP_COUNT} stamps`);
  let accents = 0;
  value.forEach((entry, index) => {
    const path = `${prefix}[${index}]`;
    const stamp = objectValue(entry, path);
    assertExactFields(stamp, ['subject', 'size', 'accent'], path);
    const subject = requiredString(stamp.subject, `${path}.subject`, MAX_STAMP_SUBJECT);
    if (subject !== subject.trim()) throw new Error(`${path}.subject must be trimmed`);
    enumValue(stamp.size, STAMP_SIZES, `${path}.size`);
    if (Object.hasOwn(stamp, 'accent')) {
      const accent = requiredString(stamp.accent, `${path}.accent`, MAX_STAMP_ACCENT);
      if (accent !== accent.trim()) throw new Error(`${path}.accent must be trimmed`);
      accents += 1;
    }
  });
  if (accents > MAX_STAMP_ACCENTS) throw new Error(`${prefix} must have at most ${MAX_STAMP_ACCENTS} accents`);
  return value as StampSubject[];
}

export function validateContextArtwork(value: unknown, prefix = 'artwork'): ContextArtwork {
  const artwork = objectValue(value, prefix);
  assertExactFields(artwork, ['color', 'stamps', 'token'], prefix);
  enumValue(artwork.color, ARTWORK_COLORS, `${prefix}.color`);
  validateStampSubjects(artwork.stamps, `${prefix}.stamps`);
  optionalString(artwork, 'token', prefix, 128);
  return value as ContextArtwork;
}

export function validatePhrasebookImageRequest(value: unknown): PhrasebookImageRequest {
  const request = objectValue(value, 'request');
  assertExactFields(request, ['stamps', 'token'], 'request');
  validateStampSubjects(request.stamps, 'request.stamps');
  optionalString(request, 'token', 'request', 128);
  return value as PhrasebookImageRequest;
}

function pngDataUrl(value: unknown, prefix: string): void {
  const header = 'data:image/png;base64,';
  const dataUrl = requiredString(value, prefix, header.length + 8 * 1024 * 1024);
  if (!dataUrl.startsWith(header)) throw new Error(`${prefix} must be a PNG data URI`);
  const encoded = dataUrl.slice(header.length);
  if (!encoded.startsWith('iVBORw0KGgo') || encoded.length % 4 !== 0
    || !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) {
    throw new Error(`${prefix} must contain PNG-signature base64 bytes`);
  }
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  const bytes = encoded.length / 4 * 3 - padding;
  if (bytes < 33 || bytes > 6 * 1024 * 1024) throw new Error(`${prefix} exceeds PNG byte bounds`);
}

function boundedImage(value: unknown, prefix: string): { width: number; height: number } {
  const image = objectValue(value, prefix);
  assertExactFields(image, ['dataUrl', 'mediaType', 'width', 'height'], prefix);
  if (image.mediaType !== 'image/png') throw new Error(`${prefix}.mediaType must be "image/png"`);
  pngDataUrl(image.dataUrl, `${prefix}.dataUrl`);
  const width = nonnegativeInteger(image.width, `${prefix}.width`);
  const height = nonnegativeInteger(image.height, `${prefix}.height`);
  if (!width || !height || width * height > 4_000_000) throw new Error(`${prefix} must have bounded dimensions`);
  return { width, height };
}

/** A saved 16:9 watercolor cover; new phrasebooks use stamp artwork instead. */
export function validatePhrasebookImage(value: unknown, prefix = 'image'): PhrasebookImage {
  const { width, height } = boundedImage(value, prefix);
  if (Math.abs(width / height - 16 / 9) > 0.03) throw new Error(`${prefix} must have bounded 16:9 dimensions`);
  return value as PhrasebookImage;
}

function finiteInRange(value: unknown, prefix: string, limit: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > limit) {
    throw new Error(`${prefix} must be a finite number from -${limit} to ${limit}`);
  }
  return value;
}

function positiveFinite(value: unknown, prefix: string, limit: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > limit) {
    throw new Error(`${prefix} must be a positive finite number up to ${limit}`);
  }
  return value;
}

function finiteInBounds(value: unknown, prefix: string, maximum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > maximum) {
    throw new Error(`${prefix} must lie inside the tile`);
  }
  return value;
}

export function validateStampArtwork(value: unknown, prefix = 'artwork'): StampArtwork {
  const artwork = objectValue(value, prefix);
  assertExactFields(artwork, ['sprite', 'layout'], prefix);
  const sprite = boundedImage(artwork.sprite, `${prefix}.sprite`);
  const layout = objectValue(artwork.layout, `${prefix}.layout`);
  assertExactFields(layout, ['version', 'emblem', 'lattice', 'tile', 'stamps'], `${prefix}.layout`);
  if (layout.version !== 1) throw new Error(`${prefix}.layout.version must be 1`);
  const lattice = objectValue(layout.lattice, `${prefix}.layout.lattice`);
  assertExactFields(lattice, ['kind', 'cellWidth', 'cellHeight'], `${prefix}.layout.lattice`);
  enumValue(lattice.kind, ['staggered-rows'], `${prefix}.layout.lattice.kind`);
  if (!nonnegativeInteger(lattice.cellWidth, `${prefix}.layout.lattice.cellWidth`)
    || !nonnegativeInteger(lattice.cellHeight, `${prefix}.layout.lattice.cellHeight`)) {
    throw new Error(`${prefix}.layout.lattice cells must be positive`);
  }
  if (Object.hasOwn(layout, 'tile')) {
    const tilePath = `${prefix}.layout.tile`;
    const tile = objectValue(layout.tile, tilePath);
    assertExactFields(tile, ['kind', 'width', 'height', 'angle', 'placements'], tilePath);
    enumValue(tile.kind, ['diagonal'], `${tilePath}.kind`);
    const tileWidth = positiveFinite(tile.width, `${tilePath}.width`, 16000);
    const tileHeight = positiveFinite(tile.height, `${tilePath}.height`, 16000);
    finiteInRange(tile.angle, `${tilePath}.angle`, 180);
    if (!Array.isArray(tile.placements) || tile.placements.length !== STAMP_COUNT) {
      throw new Error(`${tilePath}.placements must contain ${STAMP_COUNT} placements`);
    }
    const seen = new Set<number>();
    tile.placements.forEach((entry, index) => {
      const pPath = `${tilePath}.placements[${index}]`;
      const placement = objectValue(entry, pPath);
      assertExactFields(placement, ['stamp', 'x', 'y', 'rotation'], pPath);
      const stampIndex = nonnegativeInteger(placement.stamp, `${pPath}.stamp`);
      if (stampIndex >= STAMP_COUNT) throw new Error(`${pPath}.stamp must index a stamp`);
      if (seen.has(stampIndex)) throw new Error(`${pPath}.stamp must not repeat`);
      seen.add(stampIndex);
      finiteInBounds(placement.x, `${pPath}.x`, tileWidth);
      finiteInBounds(placement.y, `${pPath}.y`, tileHeight);
      finiteInRange(placement.rotation, `${pPath}.rotation`, 180);
    });
  }
  if (!Array.isArray(layout.stamps) || layout.stamps.length !== STAMP_COUNT) {
    throw new Error(`${prefix}.layout.stamps must contain ${STAMP_COUNT} stamps`);
  }
  const emblem = nonnegativeInteger(layout.emblem, `${prefix}.layout.emblem`);
  if (emblem >= STAMP_COUNT) throw new Error(`${prefix}.layout.emblem must index a stamp`);
  layout.stamps.forEach((entry, index) => {
    const path = `${prefix}.layout.stamps[${index}]`;
    const stamp = objectValue(entry, path);
    assertExactFields(stamp, ['width', 'height', 'rotation', 'base', 'accent', 'tint'], path);
    const width = nonnegativeInteger(stamp.width, `${path}.width`);
    const height = nonnegativeInteger(stamp.height, `${path}.height`);
    if (!width || !height) throw new Error(`${path} must have positive dimensions`);
    finiteInRange(stamp.rotation, `${path}.rotation`, 45);
    const slot = (slotValue: unknown, slotPath: string): void => {
      const position = objectValue(slotValue, slotPath);
      assertExactFields(position, ['x', 'y'], slotPath);
      const x = nonnegativeInteger(position.x, `${slotPath}.x`);
      const y = nonnegativeInteger(position.y, `${slotPath}.y`);
      if (x + width > sprite.width || y + height > sprite.height) throw new Error(`${slotPath} must lie inside the sprite`);
    };
    slot(stamp.base, `${path}.base`);
    if (stamp.accent !== null) slot(stamp.accent, `${path}.accent`);
    const tint = objectValue(stamp.tint, `${path}.tint`);
    assertExactFields(tint, ['hue', 'lightness'], `${path}.tint`);
    finiteInRange(tint.hue, `${path}.tint.hue`, 180);
    finiteInRange(tint.lightness, `${path}.tint.lightness`, 0.5);
  });
  return value as StampArtwork;
}

export function validatePhrasebookImageResponse(value: unknown): PhrasebookImageResponse {
  const response = objectValue(value, 'response');
  assertExactFields(response, ['artwork', 'usage'], 'response');
  validateStampArtwork(response.artwork, 'response.artwork');
  const usage = objectValue(response.usage, 'response.usage');
  assertExactFields(usage, ['model', 'costUsd', 'durationMs', 'stages'], 'response.usage');
  requiredString(usage.model, 'response.usage.model', MAX_CONTENT_STRING);
  const cost = (value: unknown, prefix: string): number | null => {
    if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
      throw new Error(`${prefix} must be a nonnegative finite number or null`);
    }
    return value as number | null;
  };
  cost(usage.costUsd, 'response.usage.costUsd');
  nonnegativeInteger(usage.durationMs, 'response.usage.durationMs');
  if (!Array.isArray(usage.stages) || usage.stages.length !== 1) throw new Error('response.usage.stages must contain one image generation stage');
  let total: number | null = 0;
  usage.stages.forEach((entry, index) => {
    const prefix = `response.usage.stages[${index}]`;
    const stage = objectValue(entry, prefix);
    assertExactFields(stage, ['provider', 'model', 'costUsd', 'durationMs'], prefix);
    requiredString(stage.provider, `${prefix}.provider`, MAX_CONTENT_STRING);
    requiredString(stage.model, `${prefix}.model`, MAX_CONTENT_STRING);
    nonnegativeInteger(stage.durationMs, `${prefix}.durationMs`);
    const stageCost = cost(stage.costUsd, `${prefix}.costUsd`);
    total = total === null || stageCost === null ? null : total + stageCost;
  });
  if (usage.costUsd !== total) throw new Error('response.usage.costUsd must sum known stage costs, or be null if any is unknown');
  return value as PhrasebookImageResponse;
}

export function validateBreakdownRequest(value: unknown): BreakdownRequest {
  const request = objectValue(value, 'request');
  assertExactFields(request, ['schemaVersion', 'source', 'context'], 'request');
  if (request.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`request.schemaVersion must be ${SCHEMA_VERSION}`);
  }
  const source = validatePhraseSource(request.source, 'request.source');
  assertMeaningful(source.snapshot.text, 'request.source.snapshot.text');
  if (Object.hasOwn(request, 'context')) {
    const context = objectValue(request.context, 'request.context');
    assertExactFields(context, ['generation', 'groupTitle', 'speaker'], 'request.context');
    if (Object.hasOwn(context, 'generation')) {
      const generation = objectValue(context.generation, 'request.context.generation');
      assertExactFields(generation, ['seed', 'ability', 'answers'], 'request.context.generation');
      requiredString(generation.seed, 'request.context.generation.seed', 200);
      enumValue(generation.ability, ABILITIES, 'request.context.generation.ability');
      const answers = objectValue(generation.answers, 'request.context.generation.answers');
      const answerEntries = Object.entries(answers);
      if (answerEntries.length > 5) {
        throw new Error('request.context.generation.answers must contain at most 5 entries');
      }
      for (const [label, answer] of answerEntries) {
        requiredString(label, `request.context.generation.answers key ${JSON.stringify(label)}`, 200);
        requiredString(answer, `request.context.generation.answers[${JSON.stringify(label)}]`, 500);
      }
    }
    optionalString(context, 'groupTitle', 'request.context', 500);
    if (Object.hasOwn(context, 'speaker')) {
      enumValue(context.speaker, SPEAKERS, 'request.context.speaker');
    }
  }
  return value as BreakdownRequest;
}

function assertIgnorableGap(gap: string, prefix: string): void {
  if (!IGNORABLE_PATTERN.test(gap)) {
    throw new Error(`${prefix} leaves meaningful source content uncovered`);
  }
}

function meaningfulBounds(text: string, start: number, end: number): { start: number; end: number } {
  const value = text.slice(start, end);
  const leading = value.match(/^[\p{P}\p{White_Space}]*/u)?.[0].length ?? 0;
  const trailing = value.match(/[\p{P}\p{White_Space}]*$/u)?.[0].length ?? 0;
  return { start: start + leading, end: end - trailing };
}

function validateBreakdownGrammar(value: unknown, prefix: string): void {
  const grammar = objectValue(value, prefix);
  assertExactFields(grammar, ['name', 'note'], prefix);
  requiredString(grammar.name, `${prefix}.name`, MAX_GRAMMAR_NAME);
  requiredString(grammar.note, `${prefix}.note`, MAX_GRAMMAR_NOTE);
}

function validateBreakdownExamples(value: unknown, lang: Lang, prefix: string): void {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_EXAMPLES_PER_CHUNK) {
    throw new Error(`${prefix} must contain 1 to ${MAX_EXAMPLES_PER_CHUNK} items when present`);
  }
  const texts = new Set<unknown>();
  for (let index = 0; index < value.length; index += 1) {
    const examplePrefix = `${prefix}[${index}]`;
    const example = objectValue(value[index], examplePrefix);
    assertExactFields(example, ['text', 'translation', 'reading', 'romanization'], examplePrefix);
    validateFormFields(example, examplePrefix, MAX_EXAMPLE_TEXT);
    requiredString(example.translation, `${examplePrefix}.translation`, MAX_EXAMPLE_TRANSLATION);
    if (Object.hasOwn(example, 'reading') !== (lang === 'ja' || lang === 'zh')) {
      throw new Error(`${examplePrefix}.reading is required for ja and zh and not allowed otherwise`);
    }
    if (lang === 'ja' || lang === 'zh') {
      assertHanAnnotated(example.reading as ReadingToken[], `${examplePrefix}.reading`, 'example');
    }
    if (texts.has(example.text)) throw new Error(`${examplePrefix}.text duplicates an earlier example`);
    texts.add(example.text);
  }
}

export function validateBreakdownResponse(
  value: unknown,
  requestValue: unknown,
): BreakdownResponse {
  const request = validateBreakdownRequest(requestValue);
  const response = objectValue(value, 'response');
  assertExactFields(response, ['schemaVersion', 'chunks', 'flags', 'usage'], 'response');
  if (response.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`response.schemaVersion must be ${SCHEMA_VERSION}`);
  }
  if (!Array.isArray(response.chunks)
    || response.chunks.length < 1
    || response.chunks.length > MAX_CHUNKS) {
    throw new Error(`response.chunks must contain 1 to ${MAX_CHUNKS} items`);
  }

  const sourceText = request.source.snapshot.text;
  let cursor = 0;
  const missingSourceCandidates = new Set<string>();
  const readingMismatches = new Set<string>();
  const lang = request.source.snapshot.lang;
  for (let chunkIndex = 0; chunkIndex < response.chunks.length; chunkIndex += 1) {
    const prefix = `response.chunks[${chunkIndex}]`;
    const chunk = objectValue(response.chunks[chunkIndex], prefix);
    assertExactFields(
      chunk,
      ['start', 'end', 'text', 'gloss', 'role', 'explanation', 'words', 'target', 'grammar', 'examples'],
      prefix,
    );
    const start = nonnegativeInteger(chunk.start, `${prefix}.start`);
    const end = nonnegativeInteger(chunk.end, `${prefix}.end`);
    if (start < cursor || end <= start || end > sourceText.length) {
      throw new Error(`${prefix} must be an ordered, nonoverlapping, nonempty source span`);
    }
    if (splitsSurrogatePair(sourceText, start) || splitsSurrogatePair(sourceText, end)) {
      throw new Error(`${prefix} must not split a UTF-16 surrogate pair`);
    }
    assertIgnorableGap(sourceText.slice(cursor, start), prefix);
    const text = requiredString(chunk.text, `${prefix}.text`, MAX_CONTENT_STRING);
    if (text !== sourceText.slice(start, end)) {
      throw new Error(`${prefix}.text must equal request.source.snapshot.text.slice(start, end)`);
    }
    assertMeaningful(text, `${prefix}.text`);
    cursor = end;
    const gloss = requiredString(chunk.gloss, `${prefix}.gloss`, MAX_GLOSS);
    const role = requiredString(chunk.role, `${prefix}.role`, MAX_ROLE);
    const explanation = requiredString(chunk.explanation, `${prefix}.explanation`, MAX_EXPLANATION);

    if (!Array.isArray(chunk.words) || chunk.words.length > MAX_WORDS_PER_CHUNK) {
      throw new Error(`${prefix}.words must be an array with at most ${MAX_WORDS_PER_CHUNK} items`);
    }
    const words: Candidate[] = [];
    for (let wordIndex = 0; wordIndex < chunk.words.length; wordIndex += 1) {
      const wordPrefix = `${prefix}.words[${wordIndex}]`;
      const candidate = validateCandidate(chunk.words[wordIndex], wordPrefix);
      if (candidate.card.type !== 'word') throw new Error(`${wordPrefix}.card.type must be "word"`);
      if (candidate.card.lang !== request.source.snapshot.lang) {
        throw new Error(`${wordPrefix}.card.lang must equal request.source.snapshot.lang`);
      }
      if (candidate.card.translation.length > MAX_GLOSS) {
        throw new Error(`${wordPrefix}.card.translation must be at most ${MAX_GLOSS} UTF-16 code units`);
      }
      assertGeneratedWordReading(candidate.card, `${wordPrefix}.card`);
      if (readingSyllableMismatches(lang, candidate.card.reading).length > 0) {
        readingMismatches.add(`${chunkIndex}:word:${wordIndex}`);
      }
      if (candidate.sources === undefined) {
        missingSourceCandidates.add(`${chunkIndex}:${wordIndex}`);
      } else {
        for (let sourceIndex = 0; sourceIndex < candidate.sources.length; sourceIndex += 1) {
          const sourcePrefix = `${wordPrefix}.sources[${sourceIndex}]`;
          const source = candidate.sources[sourceIndex];
          assertSourceMatches(source, request.source, sourcePrefix);
          if (source.span.start < start || source.span.end > end) {
            throw new Error(`${sourcePrefix}.span must be within its containing chunk`);
          }
        }
      }
      words.push(candidate);
    }

    const target = objectValue(chunk.target, `${prefix}.target`);
    const kind = enumValue(target.kind, ['word', 'chunk'] as const, `${prefix}.target.kind`);
    if (kind === 'word') {
      assertExactFields(target, ['kind', 'index'], `${prefix}.target`);
      const index = nonnegativeInteger(target.index, `${prefix}.target.index`);
      if (index >= words.length) throw new Error(`${prefix}.target.index must index words`);
      const candidate = words[index];
      if (candidate === undefined || candidate.card.type !== 'word' || candidate.sources === undefined) {
        throw new Error(`${prefix}.target.index must index a word candidate with source evidence`);
      }
      const bounds = meaningfulBounds(sourceText, start, end);
      const coversMeaningfulChunk = candidate.sources.some(
        (source) => source.span.start === bounds.start && source.span.end === bounds.end,
      );
      if (!coversMeaningfulChunk) {
        throw new Error(`${prefix}.target word source must cover the chunk except edge punctuation and whitespace`);
      }
      const encountered = sourceText.slice(bounds.start, bounds.end);
      if (normalizeIdentityText(candidate.card.text) !== normalizeIdentityText(encountered)) {
        throw new Error(`${prefix}.target word text must equal the encountered target after edge trimming`);
      }
    } else {
      assertExactFields(target, ['kind', 'card'], `${prefix}.target`);
      const card = validateCard(target.card, `${prefix}.target.card`);
      if (card.type !== 'chunk') throw new Error(`${prefix}.target.card.type must be "chunk"`);
      if (card.lang !== request.source.snapshot.lang) {
        throw new Error(`${prefix}.target.card.lang must equal request.source.snapshot.lang`);
      }
      assertSourceMatches(card.source, request.source, `${prefix}.target.card.source`);
      if (card.source.span.start !== start || card.source.span.end !== end) {
        throw new Error(`${prefix}.target.card.source.span must equal the chunk span`);
      }
      if (card.translation !== gloss) {
        throw new Error(`${prefix}.target.card.translation must equal ${prefix}.gloss`);
      }
      if (card.role !== role) throw new Error(`${prefix}.target.card.role must equal ${prefix}.role`);
      if (card.explanation !== explanation) {
        throw new Error(`${prefix}.target.card.explanation must equal ${prefix}.explanation`);
      }
    }
    if (Object.hasOwn(chunk, 'grammar')) validateBreakdownGrammar(chunk.grammar, `${prefix}.grammar`);
    if (Object.hasOwn(chunk, 'examples')) {
      validateBreakdownExamples(chunk.examples, lang, `${prefix}.examples`);
      (chunk.examples as BreakdownExample[]).forEach((example, exampleIndex) => {
        if (readingSyllableMismatches(lang, example.reading).length > 0) {
          readingMismatches.add(`${chunkIndex}:example:${exampleIndex}`);
        }
      });
    }
  }
  assertIgnorableGap(sourceText.slice(cursor), 'response.chunks');
  if (!Array.isArray(response.flags)) {
    throw new Error('response.flags must be an array');
  }
  for (let flagIndex = 0; flagIndex < response.flags.length; flagIndex += 1) {
    const prefix = `response.flags[${flagIndex}]`;
    const flag = objectValue(response.flags[flagIndex], prefix);
    const code = enumValue(flag.code, ['word-source-missing', 'reading-mismatch'] as const, `${prefix}.code`);
    if (code === 'reading-mismatch') {
      const field = Object.hasOwn(flag, 'exampleIndex') ? 'exampleIndex' : 'wordIndex';
      assertExactFields(flag, ['code', 'chunkIndex', field], prefix);
      const chunkIndex = nonnegativeInteger(flag.chunkIndex, `${prefix}.chunkIndex`);
      const itemIndex = nonnegativeInteger(flag[field], `${prefix}.${field}`);
      const identity = `${chunkIndex}:${field === 'wordIndex' ? 'word' : 'example'}:${itemIndex}`;
      if (!readingMismatches.delete(identity)) {
        throw new Error(`${prefix} must reference a Word or example whose reading misses or adds syllables, once`);
      }
      continue;
    }
    assertExactFields(flag, ['code', 'chunkIndex', 'wordIndex', 'reason'], prefix);
    const chunkIndex = nonnegativeInteger(flag.chunkIndex, `${prefix}.chunkIndex`);
    const wordIndex = nonnegativeInteger(flag.wordIndex, `${prefix}.wordIndex`);
    enumValue(flag.reason, ['omitted', 'unresolved'], `${prefix}.reason`);
    if (!missingSourceCandidates.delete(`${chunkIndex}:${wordIndex}`)) {
      throw new Error(`${prefix} must reference a Word without source evidence exactly once`);
    }
  }
  if (missingSourceCandidates.size > 0) {
    throw new Error('response.flags must identify every Word without source evidence');
  }
  validateUsage(response.usage, 'response.usage');
  return value as BreakdownResponse;
}

export function validateCardBatch(value: unknown): CardBatch {
  const batch = objectValue(value, 'batch');
  assertExactFields(batch, ['schemaVersion', 'cards'], 'batch');
  if (batch.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`batch.schemaVersion must be ${SCHEMA_VERSION}`);
  }
  if (!Array.isArray(batch.cards)) throw new Error('batch.cards must be an array');
  for (let index = 0; index < batch.cards.length; index += 1) {
    validateCandidate(batch.cards[index], `batch.cards[${index}]`);
  }
  return value as CardBatch;
}

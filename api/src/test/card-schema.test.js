'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateCard, validateCandidate, validateCardBatch, validateEvidence,
  cardIdentity, evidenceIdentity, validateBreakdownRequest, validateBreakdownResponse, validatePhrasebookResponse,
  validateContextResult, validateTopicsRequest, validateTopicsResponse, validatePhrasebookImage, validatePhrasebookImageResponse, readingSyllableMismatches,
} = require('../schema');
const word = {type:'word', lang:'ja', text:'食べる', translation:'eat', partOfSpeech:'verb', senseKey:'consume-food', reading:[['食','た'],['べる',null]]};
const source = {snapshot:{lang:'ja',text:'肉も魚も食べません。',translation:'I do not eat meat or fish.',reading:[['肉','にく'],['も',null],['魚','さかな'],['も',null],['食','た'],['べません。',null]]},span:{start:0,end:2}};
const chunk = {type:'chunk',lang:'ja',text:'肉も',translation:'neither meat',source,role:'negative listing',explanation:'Includes meat in the negative list.'};
const usage = {model:'fixture',inputTokens:0,outputTokens:0,totalTokens:0,costUsd:null,durationMs:0};

test('sense identities ignore gloss wording but preserve distinct senses and conservative spelling', () => {
  assert.equal(cardIdentity(validateCard(word)), cardIdentity(validateCard({...word,translation:'to eat'})));
  assert.notEqual(cardIdentity(word), cardIdentity({...word,senseKey:'consume-resources'}));
  const spanish = {...word,lang:'es',text:'Comer',reading:undefined};
  delete spanish.reading;
  assert.notEqual(cardIdentity(spanish),cardIdentity({...spanish,text:'comer'}));
  assert.equal(cardIdentity({...spanish,text:' café '}),cardIdentity({...spanish,text:'cafe\u0301'}));
});

test('all content boundaries reject malformed variants and readings rather than dropping fields', () => {
  for (const bad of [null, [], {...word,type:'sentence'}, {...word,senseKey:''}, {...word,partOfSpeech:undefined}, {...word,state:{}}, {...word,context:'Dinner'}, {...word,reading:[['食','た','extra'],['べる',null]]}, {...word,reading:[['食べました','たべました']]}, {...chunk,source:undefined}, {...word,example:{text:'食べる',reading:[['食','た']],translation:'eat'}}, {...word,example:{text:'食べる',translation:''}}]) {
    assert.throws(()=>validateCard(bad));
    assert.throws(()=>validateCandidate({card:bad}));
    assert.throws(()=>validateCardBatch({schemaVersion:2,cards:[{card:bad}]}));
  }
  assert.throws(()=>validateCardBatch({cards:[{card:word}]}));
  assert.throws(()=>validateCandidate({card:chunk,sources:[source]}));
});

test('historical evidence remains self contained and repeated positions have separate identity', () => {
  validateCard(chunk);
  const repeated = {snapshot:{lang:'zh',text:'哈哈，哈哈！',translation:'Ha ha, ha ha!'},span:{start:0,end:2}};
  const second = {...repeated,span:{start:3,end:5}};
  validateEvidence(repeated); validateEvidence(second);
  assert.notEqual(evidenceIdentity(repeated),evidenceIdentity(second));
  assert.notEqual(evidenceIdentity(source),evidenceIdentity({...source,snapshot:{...source.snapshot,translation:'No meat or fish for me.'}}));
  validateEvidence({...source,ref:{cardId:'deleted-parent',occurrenceId:'deleted-occurrence'}});
  for (const span of [{start:0,end:1},{start:1,end:2}]) {
    assert.throws(()=>validateEvidence({snapshot:{lang:'ja',text:'😀',translation:'smile'},span}));
  }
  assert.throws(()=>validateCard({...chunk,text:'魚も'}));
  assert.throws(()=>validateCandidate({card:word,sources:[{...source,snapshot:{...source.snapshot,lang:'zh'}}]}));
});

test('wire analysis binds all candidate evidence to the exact request snapshot', () => {
  const snapshot = {lang:'es',text:'caluroso',translation:'hot'};
  const request = validateBreakdownRequest({schemaVersion:2,source:{snapshot}});
  const card = {type:'word',lang:'es',text:'caluroso',translation:'hot',partOfSpeech:'adjective',senseKey:'high-temperature'};
  const response = {schemaVersion:2,chunks:[{start:0,end:8,text:'caluroso',gloss:'hot',role:'adjective',explanation:'Describes hot weather.',words:[{card,sources:[{snapshot,span:{start:0,end:8}}]}],target:{kind:'word',index:0}}],flags:[],usage};
  validateBreakdownResponse(response,request);
  const hostile = structuredClone(response);
  hostile.chunks[0].words[0].sources[0].snapshot.translation='Another interpretation';
  assert.throws(()=>validateBreakdownResponse(hostile,request));
  const inflected = structuredClone(response);
  inflected.chunks[0].words[0].card.text='calor';
  assert.throws(()=>validateBreakdownResponse(inflected,request));
});

test('wire breakdown permits flagged Words without evidence but never unvalidated evidence or equivalence', () => {
  const snapshot = {lang:'ja',text:'食べません。',translation:'I do not eat.'};
  const request = {schemaVersion:2,source:{snapshot}};
  const response = {
    schemaVersion:2,
    chunks:[{
      start:0,end:snapshot.text.length,text:snapshot.text,
      gloss:'do not eat',role:'negative verb',explanation:'Polite negative.',
      words:[{card:word}],
      target:{kind:'chunk',card:{
        type:'chunk',lang:'ja',text:snapshot.text,translation:'do not eat',
        source:{snapshot,span:{start:0,end:snapshot.text.length}},
        role:'negative verb',explanation:'Polite negative.',
      }},
    }],
    flags:[{code:'word-source-missing',chunkIndex:0,wordIndex:0,reason:'unresolved'}],
    usage,
  };
  const validated = validateBreakdownResponse(response,request);
  assert.equal(validated.chunks[0].words[0].card.text,'食べる');
  assert.equal(Object.hasOwn(validated.chunks[0].words[0],'sources'),false);
  for (const mutate of [
    value => { value.flags = []; },
    value => { value.flags.push({...value.flags[0]}); },
    value => { value.flags[0].chunkIndex = 1; },
    value => { value.flags[0].wordIndex = 1; },
    value => { value.flags[0].reason = 'guessed'; },
    value => { value.chunks[0].target = {kind:'word',index:0}; },
    value => { value.chunks[0].words[0].sources = []; },
    value => {
      value.flags = [];
      value.chunks[0].words[0].sources = [{
        snapshot:{...snapshot,translation:'Different occurrence'},span:{start:0,end:5},
      }];
    },
    value => {
      value.chunks[0].words[0].sources = [{snapshot,span:{start:0,end:5}}];
    },
  ]) {
    const invalid = structuredClone(response);
    mutate(invalid);
    assert.throws(() => validateBreakdownResponse(invalid,request));
  }
});

test('wire breakdown accepts optional grammar and examples but rejects malformed or unaligned extras', () => {
  const wire = (lang, text, extras) => {
    const snapshot = {lang,text,translation:'gloss'};
    return [{
      schemaVersion:2,
      chunks:[{
        start:0,end:text.length,text,gloss:'gloss',role:'role',explanation:'Explains the chunk.',words:[],
        target:{kind:'chunk',card:{
          type:'chunk',lang,text,translation:'gloss',
          source:{snapshot,span:{start:0,end:text.length}},role:'role',explanation:'Explains the chunk.',
        }},
        ...extras,
      }],
      flags:[],usage,
    }, {schemaVersion:2,source:{snapshot}}];
  };
  const grammar = {name:'～ません',note:'Polite negative of a verb.'};
  const japanese = {text:'飲みません',translation:'I do not drink.',reading:[['飲','の'],['みません',null]],romanization:'nomimasen'};
  const spanish = {text:'No como carne.',translation:'I do not eat meat.'};

  const [accepted, acceptedRequest] = wire('ja','食べません。',{grammar,examples:[japanese]});
  assert.deepEqual(validateBreakdownResponse(accepted,acceptedRequest).chunks[0].examples,[japanese]);
  validateBreakdownResponse(...wire('es','No como.',{examples:[spanish,{...spanish,text:'No bebo.'}]}));
  validateBreakdownResponse(...wire('es','No como.',{grammar}));

  for (const [lang, text, extras] of [
    ['ja','食べません。',{examples:[]}],
    ['ja','食べません。',{examples:[{text:japanese.text,translation:japanese.translation}]}],
    ['ja','食べません。',{examples:[{...japanese,reading:[['飲','の']]}]}],
    ['ja','食べません。',{examples:[{...japanese,audio:'clip'}]}],
    ['es','No como.',{examples:[{...spanish,reading:[[spanish.text,null]]}]}],
    ['es','No como.',{examples:[spanish,{...spanish}]}],
    ['es','No como.',{examples:['a','b','c','d','e'].map(letter => ({...spanish,text:letter}))}],
    ['es','No como.',{examples:[{...spanish,translation:''}]}],
    ['es','No como.',{grammar:{...grammar,level:'A1'}}],
    ['es','No como.',{grammar:{...grammar,name:' '}}],
    ['es','No como.',{grammar:{...grammar,name:'x'.repeat(81)}}],
    ['es','No como.',{grammar:null}],
  ]) {
    assert.throws(() => validateBreakdownResponse(...wire(lang,text,extras)));
  }
});

test('v4 phrasebook evidence stays in its topic across options and examples, with strict structural bounds', () => {
  const uuid = index => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
  const snapshot = source.snapshot;
  const phrase = index => ({ id: uuid(index), card: { type: 'phrase', ...snapshot } });
  const response = { schemaVersion:4, title:'Dinner', usage, flags:[], groups:[{
    id:uuid(1), title:'Dinner', thingsToSay:[phrase(2)],
    likelyExchanges:[{id:uuid(3),title:'Ordering',lines:[
      {speaker:'partner',responses:[phrase(4),phrase(5)]},
      {speaker:'you',responses:[phrase(6)]},
    ]}],
    exampleConversation:[{...phrase(7),speaker:'you'},{...phrase(8),speaker:'partner'}],
    words:[{id:uuid(9),title:'Actions',items:[
      {card:word,sources:[{snapshot,ref:{occurrenceId:uuid(2)},span:{start:4,end:9}}]},
      {card:{...word,text:'肉',reading:[['肉','にく']],translation:'meat',partOfSpeech:'noun',senseKey:'meat'}},
    ]}],
  }] };
  assert.equal(validatePhrasebookResponse(response).schemaVersion,4);
  for (const occurrence of [4,5,7,8]) {
    const evidence = structuredClone(response);
    evidence.groups[0].words[0].items[0].sources[0].ref.occurrenceId = uuid(occurrence);
    assert.equal(validatePhrasebookResponse(evidence).groups[0].words[0].items[0].sources[0].ref.occurrenceId,uuid(occurrence));
  }
  // Consecutive turns by one speaker and Words above the flag limit are valid wire content.
  for (const relax of [
    value => { value.groups[0].exampleConversation[1].speaker = 'you'; },
    value => { value.groups[0].likelyExchanges[0].lines[1].speaker = 'partner'; },
    value => { value.groups[0].words[0].items = Array(24).fill(value.groups[0].words[0].items[1]); },
  ]) {
    const relaxed = structuredClone(response);
    relax(relaxed);
    assert.equal(validatePhrasebookResponse(relaxed).schemaVersion,4);
  }
  for (const mutate of [
    value => { value.schemaVersion = 3; },
    value => { value.groups[0].essentials = []; },
    value => { delete value.groups[0].words; },
    value => { value.groups[0].thingsToSay = []; },
    value => { value.groups[0].thingsToSay[0].speaker = 'you'; },
    value => { value.groups[0].exampleConversation[0].alternative = true; },
    value => { value.groups[0].exampleConversation = [value.groups[0].exampleConversation[0]]; },
    value => { value.groups[0].likelyExchanges = []; },
    value => { value.groups[0].likelyExchanges[0].lines[0].responses = []; },
    value => { value.groups[0].words[0].items.pop(); },
    value => { value.groups[0].likelyExchanges[0].id = uuid(2); },
    value => { value.groups[0].words[0].id = uuid(3); },
    value => { value.groups[0].exampleConversation[0].id = uuid(4); },
    value => { value.groups[0].words[0].items[0].sources[0].snapshot.translation = 'Changed'; },
    value => { value.groups[0].words[0].items[0].sources[0].ref.occurrenceId = uuid(99); },
    value => { value.groups[0].words[0].items[1].card.reading = [['肉',null]]; },
    value => { value.groups[0].exampleConversation[1].card.lang = 'es'; },
    value => { value.flags = [{code:'vocab-source-missing',groupIndex:0,wordIndex:1,reason:'omitted'}]; },
    value => { value.flags = [{code:'vocab-source-missing',groupIndex:0,wordIndex:0,reason:'unresolved'}]; },
    value => { value.flags = [{code:'count-overrun',groupIndex:0,section:'responses',received:2,limit:3,exchangeIndex:0,lineIndex:0}]; },
    value => { value.flags = [{code:'count-overrun',groupIndex:0,section:'thingsToSay',received:9,limit:8}]; },
    value => { value.flags = [{code:'section-missing',groupIndex:0,section:'thingsToSay'}]; },
    value => { value.flags = [{code:'speaker-repeated',groupIndex:0,section:'exampleConversation',lineIndex:1}]; },
    value => { value.flags = [{code:'word-family-merged',groupIndex:0,section:'words',familyIndex:1}]; },
    value => { value.flags = [{code:'content-dropped',groupIndex:0,section:'words',reason:'unknown'}]; },
    value => { value.flags = [{code:'content-dropped',groupIndex:1,section:'words',reason:'invalid-entry'}]; },
  ]) {
    const invalid = structuredClone(response);
    mutate(invalid);
    assert.throws(() => validatePhrasebookResponse(invalid));
  }
  const flagged = structuredClone(response);
  flagged.flags = [{code:'vocab-source-missing',groupIndex:0,wordIndex:1,reason:'unresolved'}];
  assert.equal(validatePhrasebookResponse(flagged).flags[0].reason,'unresolved');
  const overrun = structuredClone(response);
  overrun.groups[0].likelyExchanges[0].lines[0].responses.push(phrase(10),phrase(11));
  const overrunFlag = {code:'count-overrun',groupIndex:0,section:'responses',received:4,limit:3,exchangeIndex:0,lineIndex:0};
  overrun.flags = [overrunFlag];
  assert.deepEqual(validatePhrasebookResponse(overrun).flags,[overrunFlag]);
  for (const flags of [
    [{...overrunFlag,received:5}],
    [{...overrunFlag,limit:4}],
    [{...overrunFlag,lineIndex:1}],
    [{code:'count-overrun',groupIndex:0,section:'responses',received:4,limit:3,exchangeIndex:0}],
    [overrunFlag,overrunFlag],
  ]) assert.throws(() => validatePhrasebookResponse({...structuredClone(overrun),flags}));
  const repaired = structuredClone(response);
  repaired.groups[0].exampleConversation[1].speaker = 'you';
  repaired.groups[0].likelyExchanges = [];
  repaired.flags = [
    {code:'speaker-repeated',groupIndex:0,section:'exampleConversation',lineIndex:1},
    {code:'section-missing',groupIndex:0,section:'likelyExchanges'},
    {code:'word-family-merged',groupIndex:0,section:'words',familyIndex:0},
    {code:'content-dropped',groupIndex:0,section:'thingsToSay',reason:'invalid-entry'},
    {code:'content-dropped',groupIndex:0,section:'thingsToSay',reason:'invalid-entry'},
  ];
  assert.equal(validatePhrasebookResponse(repaired).flags.length,5);
  assert.throws(() => validatePhrasebookResponse({...structuredClone(repaired),flags:repaired.flags.slice(0,1)}), /section-missing/);
  const foreign = structuredClone(response);
  const other = {
    id:uuid(20),title:'Other',thingsToSay:[phrase(21)],
    likelyExchanges:[{id:uuid(22),title:'Other exchange',lines:[{speaker:'you',responses:[phrase(23)]},{speaker:'partner',responses:[phrase(24)]}]}],
    words:[], exampleConversation:[{...phrase(25),speaker:'you'},{...phrase(26),speaker:'partner'}],
  };
  foreign.groups.push(other);
  foreign.groups[0].words[0].items[0].sources[0].ref.occurrenceId = uuid(21);
  assert.throws(() => validatePhrasebookResponse(foreign), /owning group/);
});

test('both producers resolve the same dictionary sense despite contextual gloss wording', () => {
  const { assemblePhrasebook } = require('../phrasebook/parse');
  const { validatePhraseBreakdownResponse } = require('../phrase-breakdown');
  const produced = assemblePhrasebook({
    seed:'Dinner',language:'ja',
    topics:[{
      title:'Dinner',thingsToSay:['I do not eat.'],
      likelyExchanges:[{title:'Ordering',lines:[{speaker:'you',text:['I do not eat.']},{speaker:'partner',text:['Understood.']}]}],
      words:[{title:'Actions',items:['eat','drink']}],
      exampleConversation:[{speaker:'you',text:'I do not eat.'},{speaker:'partner',text:'Understood.'}],
    }],
    translations:[{
      phrases:['食[た]べません。','食[た]べません。','はい。','食[た]べません。','はい。'],
      words:[{target:'食[た]べる',partOfSpeech:'verb',senseKey:'consume-food',source:{phraseIndex:0,surface:'食べません',occurrence:0}},{target:'飲[の]む',partOfSpeech:'verb',senseKey:'drink'}],
    }],
  }).groups[0].words[0].items[0].card;
  const request = {schemaVersion:2,source:{snapshot:{lang:'ja',text:'食べません。',translation:'I do not eat.'}}};
  const analysis = validatePhraseBreakdownResponse(JSON.stringify({chunks:[{
    text:'食べません。',gloss:'do not eat',role:'negative verb',explanation:'Polite negative form.',equivalentWordIndex:null,
    words:[{surface:'食べません',occurrence:0,text:'食べる',translation:'to eat',partOfSpeech:'verb',senseKey:'consume-food',reading:[['食','た'],['べる',null]]}],
  }]}),request);
  const extracted = analysis.chunks[0].words[0].card;
  assert.equal(cardIdentity(validateCard(produced)),cardIdentity(validateCard(extracted)));
  assert.notEqual(cardIdentity(produced),cardIdentity({...extracted,senseKey:'consume-resources'}));
});

test('normalized context requires a bounded stamp artwork plan without changing card exchange versions', () => {
  const stamps = Array.from({length:8},(_, i)=>({subject:`stamp ${i}`,size:'medium',...(i<2?{accent:'the top'}:{})}));
  const context = {
    questions:[{label:'Where?',options:['Here','There']}],
    checklist:[{label:'Ask for help',checked:true}],
    artwork:{color:'green',stamps}, usage,
  };
  assert.deepEqual(validateContextResult(context).artwork,context.artwork);
  for (const mutate of [
    value => { delete value.artwork; },
    value => { value.artwork.color = 'brown'; },
    value => { value.artwork.stamps.pop(); },
    value => { value.artwork.stamps[0].size = 'huge'; },
    value => { value.artwork.stamps[0].subject = ' padded '; },
    value => { value.artwork.stamps[0].subject = 'x'.repeat(121); },
    value => { value.artwork.stamps[2].accent = 'a third accent'; },
    value => { value.artwork.stamps[0].accent = 'x'.repeat(61); },
    value => { value.imagePrompt = 'A watercolor still life.'; },
    value => { value.checklist[0].checked = 'yes'; },
    value => { value.questions[0].options = ['one']; },
    value => { value.unknown = true; },
  ]) {
    const invalid = structuredClone(context); mutate(invalid);
    assert.throws(() => validateContextResult(invalid));
  }
  assert.equal(validateCardBatch({schemaVersion:2,cards:[{card:word}]}).schemaVersion,2);
  assert.throws(() => validateCardBatch({schemaVersion:3,cards:[{card:word}]}));
});

test('topics request and response enforce bounded answers, draft topics and unique revised checklist', () => {
  const topicsRequest = {
    seed: 'dinner at a friend\'s house',
    language: 'es',
    ability: 'basics',
    answers: { 'Dietary needs': 'Peanut allergy' },
    draftTopics: [
      { label: 'Greet the host', checked: true },
      { label: 'Explain my allergy', checked: true },
    ],
  };
  assert.deepEqual(validateTopicsRequest(topicsRequest), topicsRequest);
  assert.deepEqual(validateTopicsRequest({ ...topicsRequest, answers: {} }).answers, {});
  for (const mutate of [
    value => { value.seed = ' '; },
    value => { value.seed = 'x'.repeat(201); },
    value => { value.language = 'de'; },
    value => { value.ability = 'fluent'; },
    value => { value.answers = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`q${i}`, 'a'])); },
    value => { value.answers = { ' ': 'a' }; },
    value => { value.answers = { ['k'.repeat(201)]: 'a' }; },
    value => { value.answers = { q: ' ' }; },
    value => { value.answers = { q: 'v'.repeat(501) }; },
    value => { value.answers = { Key: 'a', ' Key ': 'b' }; },
    value => { value.draftTopics = []; },
    value => { value.draftTopics = Array.from({ length: 7 }, (_, i) => ({ label: `Topic ${i}`, checked: true })); },
    value => { value.draftTopics[0].label = 'x'.repeat(121); },
    value => { value.draftTopics[0].checked = 'yes'; },
    value => { value.draftTopics[0].extra = true; },
    value => { value.extra = true; },
  ]) {
    const invalid = structuredClone(topicsRequest); mutate(invalid);
    assert.throws(() => validateTopicsRequest(invalid));
  }

  const topicsResponse = {
    checklist: [
      { label: 'Explain my peanut allergy', checked: true },
      { label: 'Ask about ingredients', checked: true },
    ],
    usage,
  };
  assert.deepEqual(validateTopicsResponse(topicsResponse), topicsResponse);
  for (const mutate of [
    value => { value.checklist = []; },
    value => { value.checklist = Array.from({ length: 7 }, (_, i) => ({ label: `Topic ${i}`, checked: true })); },
    value => { value.checklist = [{ label: 'Dup', checked: true }, { label: '  Dup  ', checked: false }]; },
    value => { value.checklist[0].label = ''; },
    value => { value.checklist[0].label = 'x'.repeat(121); },
    value => { value.checklist[0].checked = 1; },
    value => { value.checklist[0].extra = true; },
    value => { delete value.usage; },
    value => { value.extra = true; },
  ]) {
    const invalid = structuredClone(topicsResponse); mutate(invalid);
    assert.throws(() => validateTopicsResponse(invalid));
  }
});

test('image responses enforce a local PNG sprite, an in-bounds stamp layout and conservative stage costs', async () => {
  const png = await require('sharp')({create:{width:200,height:90,channels:4,background:{r:0,g:0,b:0,alpha:0.5}}}).png().toBuffer();
  const sprite = {dataUrl:`data:image/png;base64,${png.toString('base64')}`,mediaType:'image/png',width:200,height:90};
  const stamp = x => ({width:20,height:30,rotation:-3.5,base:{x,y:8},accent:null,tint:{hue:12.5,lightness:-0.02}});
  const layout = {version:1,emblem:0,lattice:{kind:'staggered-rows',cellWidth:24,cellHeight:34},
    stamps:Array.from({length:8},(_, i)=>stamp(8 + i * 22))};
  layout.stamps[1].accent = {x:30,y:46};
  const response = {artwork:{sprite,layout},usage:{model:'image-model',costUsd:null,durationMs:3,stages:[
    {provider:'openrouter',model:'image-model',costUsd:null,durationMs:3},
  ]}};
  assert.equal(validatePhrasebookImageResponse(response).usage.costUsd,null);
  const withTile = structuredClone(response);
  withTile.artwork.layout.tile = {
    kind: 'diagonal',
    width: 120.5,
    height: 112.25,
    angle: 16,
    placements: Array.from({length: 8}, (_, i) => ({stamp: i, x: 10 + i * 12, y: 12 + i * 10, rotation: -12.5})),
  };
  assert.equal(validatePhrasebookImageResponse(withTile).artwork.layout.tile.angle, 16);
  // Saved 16:9 watercolor covers stay valid.
  const cover = await require('sharp')({create:{width:16,height:9,channels:4,background:{r:200,g:100,b:80,alpha:0.5}}}).png().toBuffer();
  const image = {dataUrl:`data:image/png;base64,${cover.toString('base64')}`,mediaType:'image/png',width:16,height:9};
  assert.equal(validatePhrasebookImage(image).width,16);
  assert.throws(() => validatePhrasebookImage({...image,width:9}));
  for (const mutate of [
    value => { value.artwork.sprite.dataUrl = 'https://example.com/art.png'; },
    value => { value.artwork.sprite.dataUrl = 'data:image/png;base64,bm90LXBuZw=='; },
    value => { value.artwork.sprite.mediaType = 'image/jpeg'; },
    value => { value.artwork.sprite.width = 0; },
    value => { value.artwork.sprite.width = 16000; value.artwork.sprite.height = 9000; },
    value => { value.artwork.layout.version = 2; },
    value => { value.artwork.layout.emblem = 8; },
    value => { value.artwork.layout.lattice.cellWidth = 0; },
    value => { value.artwork.layout.tile = null; },
    value => { value.artwork.layout.tile = { ...withTile.artwork.layout.tile, kind: 'hex' }; },
    value => { value.artwork.layout.tile = { ...withTile.artwork.layout.tile, width: 0 }; },
    value => { value.artwork.layout.tile = { ...withTile.artwork.layout.tile, angle: 181 }; },
    value => { value.artwork.layout.tile = { ...withTile.artwork.layout.tile, placements: withTile.artwork.layout.tile.placements.slice(0, 7) }; },
    value => {
      const tile = structuredClone(withTile.artwork.layout.tile);
      tile.placements[7].stamp = 0;
      value.artwork.layout.tile = tile;
    },
    value => {
      const tile = structuredClone(withTile.artwork.layout.tile);
      tile.placements[0].x = tile.width + 1;
      value.artwork.layout.tile = tile;
    },
    value => { value.artwork.layout.stamps.pop(); },
    value => { value.artwork.layout.stamps[7].base.x = 190; },
    value => { value.artwork.layout.stamps[1].accent.y = 80; },
    value => { value.artwork.layout.stamps[0].rotation = 90; },
    value => { value.artwork.layout.stamps[0].tint.hue = Number.NaN; },
    value => { value.image = sprite; },
    value => { value.usage.costUsd = 0.02; },
    value => { value.usage.stages[0].costUsd = -1; },
    value => { value.usage.stages.pop(); },
    value => { value.usage.stages.push({...value.usage.stages[0]}); },
    value => { value.usage.inputTokens = 0; },
  ]) {
    const invalid = structuredClone(response); mutate(invalid);
    assert.throws(() => validatePhrasebookImageResponse(invalid));
  }
});

test('Chinese readings need one pinyin syllable per Han character; other readings are not judged', () => {
  const judged = (base, annotation, lang = 'zh') => readingSyllableMismatches(lang, [[base, annotation]]).length > 0;
  // Missing or extra syllables, from real /phrasebook replies.
  for (const [base, annotation] of [['很高', 'hěn'], ['美味', 'měi'], ['还得', 'děi'], ['一', 'yībàn'], ['谢', 'xièxie'], ['高兴', 'gāo'], ['谢谢', 'xiè']]) {
    assert.equal(judged(base, annotation), true, `${base} [${annotation}]`);
  }
  // Merged tokens with every syllable, erhua, apostrophes, neutral tones and spaced or numbered pinyin.
  for (const [base, annotation] of [['很高', 'hěn gāo'], ['谢谢', 'xièxie'], ['中国', 'zhōngguó'], ['花儿', 'huār'], ['一点儿', 'yìdiǎnr'], ['女儿', "nǚ'ér"], ['天安门', "tiān'ānmén"], ['东西', 'dōngxi'], ['很好', 'hen3hao3'], ['饿', 'è'], ['绿', 'lǜ']]) {
    assert.equal(judged(base, annotation), false, `${base} [${annotation}]`);
  }
  // Not pinyin, no Han, no annotation, or not Chinese.
  assert.equal(judged('今日', 'きょう'), false);
  assert.equal(judged('今日', 'kyou', 'ja'), false);
  assert.equal(judged('OK', 'ok'), false);
  assert.deepEqual(readingSyllableMismatches('zh', [['很高', 'hěn'], ['兴', 'xìng'], ['。', null], ['美味', 'měi']]), [0, 3]);
  assert.deepEqual(readingSyllableMismatches('zh', undefined), []);
});

test('schema accepts French, regional Spanish, legacy Spanish, and Ukrainian Latin romanization', () => {
  for (const lang of ['es', 'es-ES', 'es-419', 'fr']) {
    const card = validateCard({ type: 'phrase', lang, text: 'Hola', translation: 'Hello' });
    assert.equal(card.lang, lang);
    const req = validateTopicsRequest({
      seed: 'cafe', language: lang, ability: 'basics', answers: {},
      draftTopics: [{ label: 'Order coffee', checked: true }],
    });
    assert.equal(req.language, lang);
    const breakdown = validateBreakdownRequest({
      schemaVersion: 2,
      source: { snapshot: { lang, text: 'Bonjour', translation: 'Hello' } },
    });
    assert.equal(breakdown.source.snapshot.lang, lang);
  }
  assert.throws(() => validateCard({ type: 'phrase', lang: 'de', text: 'Hallo', translation: 'Hello' }));

  const uuid = index => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
  const ukPhrase = (index, text, romanization) => ({
    id: uuid(index),
    card: { type: 'phrase', lang: 'uk', text, translation: 'Tea', ...(romanization ? { romanization } : {}) },
  });
  const ukResponse = {
    schemaVersion: 4, title: 'Tea', usage, flags: [],
    groups: [{
      id: uuid(1), title: 'Ordering',
      thingsToSay: [ukPhrase(2, 'Чорний чай, будь ласка.', 'Chornyi chai, bud laska.')],
      likelyExchanges: [{
        id: uuid(3), title: 'Ordering',
        lines: [
          { speaker: 'you', responses: [ukPhrase(4, 'Чай.', 'Chai.')] },
          { speaker: 'partner', responses: [ukPhrase(5, 'Добре.', 'Dobre.')] },
        ],
      }],
      words: [],
      exampleConversation: [
        { ...ukPhrase(6, 'Привіт.', 'Pryvit.'), speaker: 'you' },
        { ...ukPhrase(7, 'Привіт.', 'Pryvit.'), speaker: 'partner' },
      ],
    }],
  };
  assert.equal(validatePhrasebookResponse(ukResponse).schemaVersion, 4);
  const badUk = structuredClone(ukResponse);
  badUk.groups[0].thingsToSay[0].card.romanization = 'Чорний чай';
  assert.throws(() => validatePhrasebookResponse(badUk), /Latin romanization/);
});

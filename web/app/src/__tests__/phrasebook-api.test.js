import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generatePhrasebook, generatePhrasebookImage, getPhraseBreakdown, getContext, getTopics, ApiError } from '../js/phrasebook-api';
import { getApiCredentials, invalidateApiCredentials } from '../js/api-identity';
import { getApiConfiguration } from '../js/api-config';
import { STAMP_ARTWORK, STAMP_PLAN } from '../stories/support/stamp-artwork';

vi.mock('../js/api-config', () => ({
  getApiConfiguration: vi.fn(() => ({apiUrl: 'https://api.example.test', identity: {}})),
}));
vi.mock('../js/api-identity', () => ({
  getApiCredentials: vi.fn(),
  invalidateApiCredentials: vi.fn(),
}));
beforeEach(() => {
  vi.clearAllMocks();
  getApiCredentials.mockResolvedValue({identityToken:'identity',appCheckToken:'app-check'});
});

afterEach(() => vi.unstubAllGlobals());
const usage = {model:'fixture',inputTokens:0,outputTokens:0,totalTokens:0,costUsd:null,durationMs:0};
const snapshot = {lang:'es',text:'caluroso',translation:'hot'};
function response() {
  return {schemaVersion:2,usage,flags:[],chunks:[{start:0,end:8,text:'caluroso',gloss:'hot',role:'adjective',explanation:'Describes weather.',words:[{card:{type:'word',...snapshot,partOfSpeech:'adjective',senseKey:'high-temperature'},sources:[{snapshot,span:{start:0,end:8}}]}],target:{kind:'word',index:0}}]};
}
function serve(value) { vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>value}))); }
const request = {seed:'dinner',language:'es',ability:'basics',answers:{},checklist:['Order','Pay']};
function phrasebook(titles = request.checklist) {
  let id = 0;
  const uuid = () => `00000000-0000-4000-8000-${String(++id).padStart(12,'0')}`;
  const phrase = (text,translation) => ({id:uuid(),card:{type:'phrase',lang:'es',text,translation}});
  return {schemaVersion:4,title:'Dinner',usage,flags:[],groups:titles.map(title=>({
    id:uuid(),title,
    thingsToSay:[phrase('Soy vegano.','I am vegan.')],
    likelyExchanges:[{id:uuid(),title:'Order food',lines:[
      {speaker:'you',responses:[phrase('¿Tiene verduras?','Do you have vegetables?')]},
      {speaker:'partner',responses:[phrase('Sí.','Yes.'),phrase('No.','No.')]},
    ]}],
    exampleConversation:[
      {...phrase('Hola.','Hello.'),speaker:'you'},
      {...phrase('Buenas.','Hello.'),speaker:'partner'},
    ],
    words:[],
  }))};
}

describe('content response trust boundary',()=>{
  it('rejects old phrasebook envelopes before creation can persist them',async()=>{
    serve({title:'Dinner',groups:[{title:'Order',cards:[],vocab:[]}],usage});
    await expect(generatePhrasebook({seed:'dinner',language:'es',ability:'basics',answers:{},checklist:['Order']})).rejects.toThrow(/schemaVersion/);
  });
  it('retains independent essentials and duplicate-title topics in request order',async()=>{
    serve(phrasebook(['Order','Order']));
    const result = await generatePhrasebook({...request,checklist:['Order','Order']});
    expect(result.groups.map(group=>group.thingsToSay[0].card.translation)).toEqual(['I am vegan.','I am vegan.']);
    expect(result.groups[0].id).not.toBe(result.groups[1].id);
    expect(result.groups[0].words).toEqual([]);
  });
  it.each([['Order'],['Pay','Order'],['Order','Unrequested']])('rejects a structurally valid but wrong checklist: %j',async(...titles)=>{
    serve(phrasebook(titles));
    await expect(generatePhrasebook(request)).rejects.toThrow(/checklist/);
  });
  it('rejects missing sections and retired v2 phrasebooks',async()=>{
    const missing = phrasebook();
    delete missing.groups[0].thingsToSay;
    serve(missing);
    await expect(generatePhrasebook(request)).rejects.toThrow(/thingsToSay/);
    serve({...phrasebook(),schemaVersion:2});
    await expect(generatePhrasebook(request)).rejects.toThrow(/schemaVersion/);
  });
  it('returns the artwork plan and rejects a missing or malformed one',async()=>{
    const context = {questions:[{label:'Where?',options:['Restaurant','Cafe']}],checklist:[{label:'Order',checked:true}],artwork:STAMP_PLAN,usage};
    serve(context);
    expect((await getContext({seed:'dinner',language:'es'})).artwork).toEqual(STAMP_PLAN);
    for (const artwork of [undefined,{...STAMP_PLAN,color:'teal'},{...STAMP_PLAN,stamps:STAMP_PLAN.stamps.slice(1)}]) {
      serve({...context,artwork});
      await expect(getContext({seed:'dinner',language:'es'})).rejects.toThrow(/artwork/);
    }
    serve({...context,artwork:undefined,imagePrompt:'A watercolor still life.'});
    await expect(getContext({seed:'dinner',language:'es'})).rejects.toThrow(/imagePrompt/);
  });
  it('posts validated topic revision requests to /topics and validates the revised checklist',async()=>{
    const topicsRequest = {
      seed:'dinner',
      language:'es',
      ability:'basics',
      answers:{'Dietary needs':'Peanut allergy'},
      draftTopics:[{label:'Order food',checked:true},{label:'Pay the bill',checked:false}],
    };
    const revised = {checklist:[{label:'Explain peanut allergy',checked:true},{label:'Order safely',checked:true}],usage};
    serve(revised);
    expect(await getTopics(topicsRequest)).toEqual(revised);
    const [url,init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.example.test/topics');
    expect(JSON.parse(init.body)).toEqual(topicsRequest);
    for (const badResponse of [
      {checklist:[],usage},
      {checklist:[{label:'Dup',checked:true},{label:'Dup',checked:false}],usage},
      {checklist:[{label:'Valid',checked:'yes'}],usage},
      {checklist:[{label:'Valid',checked:true}]},
    ]) {
      serve(badResponse);
      await expect(getTopics(topicsRequest)).rejects.toThrow();
    }
  });
  it('refuses an invalid /topics request before any network call and honors AbortSignal and Retry-After',async()=>{
    const valid = {
      seed:'dinner',
      language:'es',
      ability:'basics',
      answers:{},
      draftTopics:[{label:'Order food',checked:true}],
    };
    serve({checklist:[{label:'Order food',checked:true}],usage});
    await expect(getTopics({...valid,draftTopics:[]})).rejects.toThrow(/draftTopics/);
    await expect(getTopics({...valid,ability:'fluent'})).rejects.toThrow(/ability/);
    expect(fetch).not.toHaveBeenCalled();

    const controller = new AbortController();
    vi.stubGlobal('fetch',vi.fn((_url,{signal})=>new Promise((_resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true});
    })));
    const aborted = getTopics({...valid,signal:controller.signal});
    controller.abort();
    await expect(aborted).rejects.toMatchObject({name:'AbortError'});

    vi.stubGlobal('fetch',vi.fn(async () => ({
      ok:false,status:429,headers:new Headers({'Retry-After':'45'}),
      json:async () => ({error:'quota',code:'CALLER_QUOTA'}),
    })));
    await expect(getTopics(valid)).rejects.toBeInstanceOf(ApiError);
    await expect(getTopics(valid)).rejects.toMatchObject({status:429,code:'CALLER_QUOTA',retryAfterSeconds:45});
  });
  const imageUsage = {model:'fixture',costUsd:null,durationMs:1,stages:[{provider:'openrouter',model:'fixture',costUsd:null,durationMs:1}]};
  it('posts only the planned stamps and returns the validated sprite and layout',async()=>{
    serve({artwork:STAMP_ARTWORK,usage:imageUsage});
    expect((await generatePhrasebookImage({stamps:STAMP_PLAN.stamps})).artwork).toEqual(STAMP_ARTWORK);
    const [url,init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.example.test/phrasebook-image');
    expect(JSON.parse(init.body)).toEqual({stamps:STAMP_PLAN.stamps});
  });
  it('refuses an invalid stamp request before any network call',async()=>{
    serve({artwork:STAMP_ARTWORK,usage:imageUsage});
    await expect(generatePhrasebookImage({stamps:STAMP_PLAN.stamps.slice(1)})).rejects.toThrow(/stamps/);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('rejects remote, malformed or out-of-sprite artwork instead of saving it',async()=>{
    const sprite = (dataUrl) => ({artwork:{...STAMP_ARTWORK,sprite:{...STAMP_ARTWORK.sprite,dataUrl}},usage:imageUsage});
    const outside = structuredClone(STAMP_ARTWORK);
    outside.layout.stamps[0].base.x = STAMP_ARTWORK.sprite.width;
    for (const body of [sprite('https://untrusted.example/image.png'),sprite('data:image/png;base64,invalid'),{artwork:outside,usage:imageUsage},{image:STAMP_ARTWORK.sprite,usage:imageUsage}]) {
      serve(body);
      await expect(generatePhrasebookImage({stamps:STAMP_PLAN.stamps})).rejects.toThrow(/artwork|image/);
    }
  });
  it('lets dismissal abort the actual image network request',async()=>{
    const controller = new AbortController();
    vi.stubGlobal('fetch',vi.fn((_url,{signal})=>new Promise((_resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true});
    })));
    const result = generatePhrasebookImage({stamps:STAMP_PLAN.stamps,signal:controller.signal});
    controller.abort();
    await expect(result).rejects.toMatchObject({name:'AbortError'});
  });
  it('accepts request-bound evidence but rejects cached or provider evidence for another interpretation',async()=>{
    serve(response());
    const result = await getPhraseBreakdown({source:{snapshot}});
    expect(result.chunks[0].words[0].card.senseKey).toBe('high-temperature');
    const wrong = response();
    wrong.chunks[0].words[0].sources = [{snapshot:{...snapshot,translation:'unrelated'},span:{start:0,end:8}}];
    serve(wrong);
    await expect(getPhraseBreakdown({source:{snapshot}})).rejects.toThrow(/snapshot/);
  });
  it('preserves HTTP failures when response bodies are malformed',async()=>{
    vi.stubGlobal('fetch',vi.fn(async()=>({ok:false,status:502,json:async()=>{throw new Error('not JSON');}})));
    await expect(getContext({seed:'dinner',language:'es'})).rejects.toMatchObject({
      status:502,message:expect.stringMatching(/^\/context failed \(502\)\. Generation may already have consumed/),
    });
  });
});

describe('protected request behavior', () => {
  it('waits for verification and sends one authenticated POST', async () => {
    let complete;
    getApiCredentials.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    serve({title:'Dinner'});
    const result = getContext({seed:'dinner',language:'es'});
    expect(fetch).not.toHaveBeenCalled();
    complete({identityToken:'fresh-identity',appCheckToken:'fresh-app'});
    await expect(result).rejects.toThrow(); // deliberately invalid context response
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1].headers).toMatchObject({
      Authorization:'Bearer fresh-identity','X-Firebase-AppCheck':'fresh-app',
    });
  });
  it('sends no credentials and starts no verification when a local API needs none', async () => {
    getApiConfiguration.mockReturnValueOnce({apiUrl:'http://localhost:8080', identity:null});
    serve({title:'Dinner'});
    await expect(getContext({seed:'dinner',language:'es'})).rejects.toThrow(); // deliberately invalid context response
    expect(getApiCredentials).not.toHaveBeenCalled();
    expect(fetch.mock.calls[0][0]).toBe('http://localhost:8080/context');
    expect(fetch.mock.calls[0][1].headers).toEqual({'Content-Type':'application/json'});
  });
  it('never sends a POST after cancellation during credential acquisition', async () => {
    let complete;
    getApiCredentials.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    serve({});
    const controller = new AbortController();
    const result = getContext({seed:'dinner',language:'es',signal:controller.signal});
    controller.abort();
    complete({identityToken:'identity',appCheckToken:'app'});
    await expect(result).rejects.toMatchObject({name:'AbortError'});
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([401,403])('invalidates acquisition without replaying a %s POST', async status => {
    vi.stubGlobal('fetch',vi.fn(async () => ({
      ok:false,status,json:async () => { throw new Error('HTML gateway response'); },
    })));
    await expect(getContext({seed:'dinner',language:'es'})).rejects.toMatchObject({status,message:expect.stringMatching(/verified/)});
    expect(invalidateApiCredentials).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('preserves caller quota and server retry guidance without resetting identity', async () => {
    vi.stubGlobal('fetch',vi.fn(async () => ({
      ok:false,status:429,headers:new Headers({'Retry-After':'120'}),
      json:async () => ({error:'quota',code:'CALLER_QUOTA'}),
    })));
    await expect(getContext({seed:'dinner',language:'es'})).rejects.toMatchObject({
      status:429,code:'CALLER_QUOTA',retryAfterSeconds:120,message:expect.stringContaining('120 seconds'),
    });
    expect(invalidateApiCredentials).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('keeps paused guidance and retry timing', async () => {
    vi.stubGlobal('fetch',vi.fn(async () => ({
      ok:false,status:503,json:async () => ({error:'paused',code:'GENERATION_PAUSED',retryAfterSeconds:30}),
    })));
    await expect(getContext({seed:'dinner',language:'es'})).rejects.toMatchObject({
      code:'GENERATION_PAUSED',retryAfterSeconds:30,message:expect.stringMatching(/paused.*30 seconds/),
    });
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('reports ambiguous network failure without automatic replay', async () => {
    vi.stubGlobal('fetch',vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(getContext({seed:'dinner',language:'es'})).rejects.toMatchObject({
      code:'NETWORK_UNCERTAIN',message:expect.stringContaining('may already have consumed'),
    });
    expect(fetch).toHaveBeenCalledOnce();
    // A gateway 401 without CORS headers looks like this, so the next attempt refreshes tokens.
    expect(invalidateApiCredentials).toHaveBeenCalledOnce();
  });
  it('refuses to follow a redirect with the POST and its tokens', async () => {
    vi.stubGlobal('fetch',vi.fn(async () => ({ok:false,status:0,type:'opaqueredirect'})));
    await expect(getContext({seed:'dinner',language:'es'})).rejects.toMatchObject({code:'REDIRECT_REFUSED'});
    expect(fetch.mock.calls[0][1].redirect).toBe('manual');
    expect(fetch).toHaveBeenCalledOnce();
  });
  it.each([500,504])('warns that a readable %s may have consumed allowance', async status => {
    vi.stubGlobal('fetch',vi.fn(async () => ({
      ok:false,status,json:async () => ({error:'Phrasebook generation failed.'}),
    })));
    await expect(getContext({seed:'dinner',language:'es'})).rejects.toMatchObject({
      status,message:'Phrasebook generation failed. Generation may already have consumed your allowance. Check your library before choosing to try again.',
    });
    expect(invalidateApiCredentials).not.toHaveBeenCalled();
  });
  it('names the failed request by its API request ID', async () => {
    vi.stubGlobal('fetch',vi.fn(async () => ({
      ok:false,status:502,headers:new Headers({'X-Request-Id':'a4c399dc-f87c-44c5-a7f3-590a299dd547'}),
      json:async () => ({error:'Invalid response from LLM'}),
    })));
    await expect(getContext({seed:'dinner',language:'es'})).rejects.toMatchObject({
      requestId:'a4c399dc-f87c-44c5-a7f3-590a299dd547',
      message:expect.stringMatching(/allowance\. Check your library before choosing to try again\. Reference: a4c399dc\.$/),
    });
  });
  it('warns about allowance if the successful response stream fails without replay', async () => {
    vi.stubGlobal('fetch',vi.fn(async () => ({
      ok:true,status:200,json:async () => { throw new TypeError('Stream interrupted'); },
    })));
    await expect(getContext({seed:'dinner',language:'es'})).rejects.toMatchObject({
      code:'RESPONSE_UNCERTAIN',message:expect.stringContaining('may already have consumed'),
    });
    expect(fetch).toHaveBeenCalledOnce();
  });
});

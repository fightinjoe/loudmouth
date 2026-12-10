import { getCards, getCardsByLang, getDecks, getLangs, updateDeckAccessTime } from '../js/db';
import { LANG_FLAGS, LANG_NAMES, isContentLanguage } from '../js/lang';
import { setAttrSafe, setListHTMLSafe } from '../js/uiState';
import { renderPhrasebookRow } from '../components/phrasebook-row';
import { renderBook, handleBookImageError } from '../components/book';
import { renderLanguage } from '../components/language';
import type { Lang } from '@catchphrase/card-schema';
import type { Deck } from '../js/library-types';
import type { AppHost, AppTransitions } from '../js/app-types';

type NavItem = {kind:'recent';deck:Deck;subtitle:string}
  | {kind:'lang';lang:Lang;flag:string;name:string;subtitle:string};
export interface NavSlice {items:NavItem[];reloadAt:number}

const cardCount = (count:number):string => `${count} saved card${count===1?'':'s'}`;

function renderCreateCell():string {
  return '<button type="button" class="nav-create-cell" data-action="nav/open-new-phrasebook"><span>Create<br>phrasebook</span></button>';
}
function renderBooks(items:NavItem[]):string {
  const books = items.filter(item=>item.kind==='recent');
  return books.map((item,index)=>`${renderBook(item)}${index===0?renderCreateCell():''}`).join('') || renderCreateCell();
}
function renderLanguages(items:NavItem[]):string {
  return items.filter(item=>item.kind==='lang').map(item=>renderLanguage(item)).join('');
}
async function loadNavItems():Promise<NavItem[]> {
  const decks = (await getDecks(null)).sort((left,right)=>
    (right.lastAccessedAt??right.createdAt??'').localeCompare(left.lastAccessedAt??left.createdAt??'')
    || left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
  const books:NavItem[] = await Promise.all(decks.map(async deck=>({
    kind:'recent' as const,deck,subtitle:cardCount(new Set((await getCards(deck.id)).map(entry=>entry.cardId)).size),
  })));
  const languages = new Set([...await getLangs(),...decks.map(deck=>deck.lang)]);
  const langs:NavItem[] = await Promise.all([...languages].sort().map(async lang=>{
    const count = decks.filter(deck=>deck.lang===lang).length;
    return {kind:'lang' as const,lang,flag:LANG_FLAGS[lang],name:LANG_NAMES[lang],
      subtitle:`${count} phrasebook${count===1?'':'s'} · ${cardCount((await getCardsByLang(lang)).length)}`};
  }));
  return [...books,...langs];
}

export async function loadLangBrowse(lang:Lang):Promise<{title:string;groupsHtml:string}> {
  const decks = (await getDecks(lang)).sort((a,b)=>a.name.localeCompare(b.name));
  const saved = await getCardsByLang(lang);
  const rows = saved.length ? [renderPhrasebookRow({
    title:'All saved cards',subtitle:cardCount(saved.length),chevron:true,
    rowAction:'content/browse-select',rowData:{deckId:`lang:${lang}`},
  })] : [];
  for (const deck of decks) {
    rows.push(renderPhrasebookRow({title:deck.name,subtitle:cardCount(new Set((await getCards(deck.id)).map(entry=>entry.cardId)).size),chevron:true,
      rowAction:'content/browse-select',rowData:{deckId:deck.id}}));
  }
  return {title:`${LANG_FLAGS[lang]} ${LANG_NAMES[lang]}`.trim(),groupsHtml:`<div class="deck-picker-lang-group">${rows.join('')}</div>`};
}

const initialState:NavSlice = {items:[],reloadAt:0};
const navPane = {
  namespace:'nav' as const,
  initialState,
  transitions:{
    'nav/reload':slice=>({...slice,reloadAt:slice.reloadAt+1}),
    'nav/refresh':(slice,{items})=>({...slice,items}),
  } satisfies AppTransitions,
  render(initial:NavSlice):string {
    return `<div id="nav-pane" class="nav-pane" data-state="${initial.items.length?'populated':'empty'}" data-error="false">
      <div class="nav-paper" aria-hidden="true"></div>
      <header class="nav-title"><div class="nav-title-copy"><h1>HatchPhrase</h1><p>Custom phrasebooks<br>for real situations</p></div></header>
      <div class="nav-scroll" data-region="nav-list" tabindex="0" aria-label="Your phrasebook library">
        <div class="nav-error"><p role="alert" data-region="nav-error"></p><button type="button" data-action="nav/retry">Reload library</button></div>
        <div class="nav-welcome">
          <button type="button" class="nav-primary nav-create" data-action="nav/open-new-phrasebook">Create phrasebook</button>
        </div>
        <div class="nav-library">
          <section class="nav-library-section" aria-labelledby="nav-books-title"><h2 id="nav-books-title">Phrasebooks</h2>
            <p class="nav-shelf-help">Most recently opened first. Swipe or scroll sideways for every book.</p>
            <div class="nav-book-shelf" data-region="nav-books" tabindex="0" role="region" aria-label="All phrasebooks, two-row horizontal shelf">${renderBooks(initial.items)}</div>
          </section>
          <section class="nav-library-section" aria-labelledby="nav-languages-title"><h2 id="nav-languages-title">Languages</h2>
            <div class="nav-language-shelf" data-region="nav-languages" tabindex="0" role="region" aria-label="Browse saved cards by language">${renderLanguages(initial.items)}</div>
          </section>
          <div class="nav-library-actions"><button type="button" class="nav-primary" data-action="nav/open-new-phrasebook">Create another phrasebook</button></div>
        </div>
      </div>
    </div>`;
  },
  bindEvents(rootEl:HTMLElement,host:AppHost):()=>void {
    const {ui,delegate} = host;
    if (!delegate) throw new Error('Navigation requires a click delegate');
    const pane = rootEl.matches('#nav-pane') ? rootEl : rootEl.querySelector<HTMLElement>('#nav-pane');
    const books = rootEl.querySelector<HTMLElement>('[data-region="nav-books"]');
    const languages = rootEl.querySelector<HTMLElement>('[data-region="nav-languages"]');
    const errorMessage = rootEl.querySelector<HTMLElement>('[data-region="nav-error"]');
    let disposed = false;
    let inflight = 0;
    let navRequest = 0;
    const showError = (error:unknown):void => {
      if (disposed) return;
      if (errorMessage) errorMessage.textContent = error instanceof Error ? error.message : String(error);
      pane?.setAttribute('data-error','true');
    };
    const keyboardShelf = (event:KeyboardEvent):void => {
      const shelf = event.target;
      if (!(shelf instanceof HTMLElement) || !shelf.matches('.nav-book-shelf,.nav-language-shelf')) return;
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      event.preventDefault();
      if (event.key==='Home') shelf.scrollLeft = 0;
      else if (event.key==='End') shelf.scrollLeft = shelf.scrollWidth;
      else shelf.scrollLeft += (event.key==='ArrowRight'?1:-1)*shelf.clientWidth*0.75;
    };
    rootEl.addEventListener('keydown',keyboardShelf);
    rootEl.addEventListener('error',handleBookImageError,true);
    const unsubItems = ui.subscribe('nav',(next,prev)=>{
      if (next.items===prev.items) return;
      if (books) setListHTMLSafe(books,renderBooks(next.items));
      if (languages) setListHTMLSafe(languages,renderLanguages(next.items));
      if (pane) setAttrSafe(pane,'state',next.items.length?'populated':'empty');
    });
    const unsubReload = ui.subscribe('nav',async (next,prev)=>{
      if (next.reloadAt===prev.reloadAt) return;
      const stamp = ++inflight;
      try {
        const items = await loadNavItems();
        if (!disposed && stamp===inflight) {
          pane?.setAttribute('data-error','false');
          ui.transition('nav/refresh',{items});
        }
      } catch(error) { if (stamp===inflight) showError(error); }
    });
    const unsubShell = ui.subscribe('shell',(next,prev)=>{
      if (next.exposed==='background' && prev.exposed!=='background') ui.transition('nav/reload');
    });
    delegate.register('nav/open-deck',async (_event,element)=>{
      const id = element.dataset.deckId;
      if (!id) return;
      const token = ++navRequest;
      try {
        await updateDeckAccessTime(id);
        if (disposed || token !== navRequest) return;
        ui.transition('content/select-deck',{id});
        ui.transition('shell/close');
      } catch(error) { if (token === navRequest) showError(error); }
    });
    delegate.register('nav/browse-lang',async (_event,element)=>{
      const lang = element.dataset.lang;
      if (!isContentLanguage(lang)) return;
      const token = ++navRequest;
      try {
        const browse = await loadLangBrowse(lang);
        if (disposed || token !== navRequest) return;
        ui.transition('content/browse',browse);
        ui.transition('shell/close');
      } catch(error) { if (token === navRequest) showError(error); }
    });
    delegate.register('nav/open-new-phrasebook',()=>{ ++navRequest; ui.transition('action/open',{kind:'creation',payload:{}}); });
    delegate.register('nav/retry',()=>ui.transition('nav/reload'));
    ui.transition('nav/reload');
    return ()=>{
      disposed = true;
      ++inflight;
      ++navRequest;
      unsubItems();unsubReload();unsubShell();
      rootEl.removeEventListener('keydown',keyboardShelf);
      rootEl.removeEventListener('error',handleBookImageError,true);
      for (const action of ['nav/open-deck','nav/browse-lang','nav/open-new-phrasebook','nav/retry']) delegate.unregister(action);
    };
  },
};
export default navPane;

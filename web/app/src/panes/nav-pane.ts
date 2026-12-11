import { getCards, getCardsByLang, getDecks, getLangs, getStarredByLang, updateDeckAccessTime } from '../js/db';
import { LANG_FLAGS, LANG_NAMES, isContentLanguage } from '../js/lang';
import { setAttrSafe, setListHTMLSafe } from '../js/uiState';
import { getSessionState, saveSessionState } from '../js/preferences';
import { renderPhrasebookRow } from '../components/phrasebook-row';
import { renderBook, handleBookImageError } from '../components/book';
import { renderLanguage } from '../components/language';
import { renderSpeechBubble } from '../components/speech-bubble';
import type { Lang } from '@catchphrase/card-schema';
import type { Deck } from '../js/library-types';
import type { AppHost, AppTransitions } from '../js/app-types';

export type NavTab = 'phrasebooks' | 'languages';
type NavItem = {kind:'recent';deck:Deck;subtitle:string}
  | {kind:'lang';lang:Lang;flag:string;name:string;subtitle:string};
export interface NavSlice {items:NavItem[];tab:NavTab;reloadAt:number}

const cardCount = (count:number):string => `${count} saved card${count===1?'':'s'}`;
const starredCardCount = (count:number):string => `${count} starred card${count===1?'':'s'}`;

function isNavTab(value:string|undefined):value is NavTab {
  return value === 'phrasebooks' || value === 'languages';
}
function renderBooks(items:NavItem[]):string {
  return items.filter(item=>item.kind==='recent').map(item=>renderBook(item)).join('');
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
  const { starredCount } = await getStarredByLang(lang);
  const rows = (decks.length || starredCount > 0) ? [renderPhrasebookRow({
    title:'Starred cards',subtitle:starredCardCount(starredCount),chevron:true,
    rowAction:'content/browse-select',rowData:{deckId:`lang:${lang}`},
  })] : [];
  for (const deck of decks) {
    rows.push(renderPhrasebookRow({title:deck.name,subtitle:cardCount(new Set((await getCards(deck.id)).map(entry=>entry.cardId)).size),chevron:true,
      rowAction:'content/browse-select',rowData:{deckId:deck.id}}));
  }
  return {title:`${LANG_FLAGS[lang]} ${LANG_NAMES[lang]}`.trim(),groupsHtml:`<div class="deck-picker-lang-group">${rows.join('')}</div>`};
}

function renderNavTitleBubble(idPrefix = 'nav-bubble'):string {
  return renderSpeechBubble({
    className: 'nav-title-bubble',
    idPrefix,
    topStopColor: '#FCFAE8',
    bottomStopColor: '#F9F5D2',
  });
}

const OVERSCROLL_MAX_TRAVEL = 120;
const OVERSCROLL_SLOPE = 0.9;
const OVERSCROLL_PARALLAX = 0.5;
const OVERSCROLL_AXIS_LOCK_PX = 4;
const WHEEL_DELTA_SCALE = 0.85;
const WHEEL_MAX_RAW = 520;
const WHEEL_SNAP_BACK_MS = 145;

function overscrollRubberBand(raw:number,maxTravel = OVERSCROLL_MAX_TRAVEL):number {
  if (!raw) return 0;
  const abs = Math.abs(raw);
  return Math.sign(raw) * (abs * OVERSCROLL_SLOPE * maxTravel) / (maxTravel + abs * OVERSCROLL_SLOPE);
}

function prefersReducedMotion():boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function wireEmptyOverscroll(pane:HTMLElement,onRelease?:()=>void):{setEnabled:(enabled:boolean)=>void;dispose:()=>void} {
  const paperLayer = pane.querySelector<HTMLElement>('.nav-paper-layer');
  const titleEl = pane.querySelector<HTMLElement>('.nav-title');
  const welcomeEl = pane.querySelector<HTMLElement>('.nav-welcome');
  let attached = false;
  let startX:number|null = null;
  let startY:number|null = null;
  let axis:'v'|'h'|null = null;
  let wheelRawY = 0;
  let wheelTimer:number|undefined;

  const isActive = ():boolean => pane.dataset.state === 'empty' && !prefersReducedMotion();

  const apply = (fg:number):void => {
    const bg = fg * OVERSCROLL_PARALLAX;
    const fgPx = `${fg.toFixed(2)}px`;
    const bgPx = `${bg.toFixed(2)}px`;
    if (paperLayer) paperLayer.style.transform = `translate3d(0, ${bgPx}, 0)`;
    if (titleEl) titleEl.style.transform = `translate3d(-50%, ${fgPx}, 0)`;
    if (welcomeEl) welcomeEl.style.transform = `translate3d(0, ${fgPx}, 0)`;
  };

  const clear = ():void => {
    delete pane.dataset.dragging;
    if (paperLayer) paperLayer.style.transform = '';
    if (titleEl) titleEl.style.transform = '';
    if (welcomeEl) welcomeEl.style.transform = '';
    onRelease?.();
  };

  const clearWheelTimer = ():void => {
    if (wheelTimer !== undefined) {
      window.clearTimeout(wheelTimer);
      wheelTimer = undefined;
    }
  };

  const cancel = ():void => {
    clearWheelTimer();
    const hadState = startX !== null || wheelRawY !== 0 || pane.dataset.dragging !== undefined
      || Boolean(paperLayer?.style.transform || titleEl?.style.transform || welcomeEl?.style.transform);
    startX = null;
    startY = null;
    axis = null;
    wheelRawY = 0;
    if (hadState) clear();
  };

  const onTouchStart = (event:TouchEvent):void => {
    if (!isActive() || event.touches.length !== 1) return;
    const touch = event.touches[0];
    if (!touch) return;
    clearWheelTimer();
    wheelRawY = 0;
    startX = touch.clientX;
    startY = touch.clientY;
    axis = null;
  };

  const onTouchMove = (event:TouchEvent):void => {
    if (startX === null || startY === null) return;
    if (!isActive()) {
      cancel();
      return;
    }
    const touch = event.touches[0];
    if (!touch) return;
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (!axis) {
      if (Math.abs(dx) < OVERSCROLL_AXIS_LOCK_PX && Math.abs(dy) < OVERSCROLL_AXIS_LOCK_PX) return;
      axis = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v';
      if (axis === 'v') pane.dataset.dragging = '';
    }
    if (axis !== 'v') return;
    if (event.cancelable) event.preventDefault();
    apply(overscrollRubberBand(dy));
  };

  const onTouchEnd = ():void => {
    if (startX === null) return;
    const wasVertical = axis === 'v';
    startX = null;
    startY = null;
    axis = null;
    if (wasVertical) clear();
  };

  const onWheel = (event:WheelEvent):void => {
    if (!isActive()) return;
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || Math.abs(event.deltaY) < 0.5) return;
    if (event.cancelable) event.preventDefault();
    pane.dataset.dragging = '';
    wheelRawY = Math.max(-WHEEL_MAX_RAW,Math.min(WHEEL_MAX_RAW,wheelRawY - event.deltaY * WHEEL_DELTA_SCALE));
    apply(overscrollRubberBand(wheelRawY));
    clearWheelTimer();
    wheelTimer = window.setTimeout(()=>{
      wheelTimer = undefined;
      wheelRawY = 0;
      clear();
    },WHEEL_SNAP_BACK_MS);
  };

  // Only keep non-passive touch/wheel listeners attached on the empty landing screen so
  // populated library scrolling stays 100% compositor-native with zero main-thread blocking.
  const setEnabled = (enabled:boolean):void => {
    if (enabled === attached) return;
    attached = enabled;
    if (enabled) {
      pane.addEventListener('touchstart',onTouchStart,{passive:true});
      pane.addEventListener('touchmove',onTouchMove,{passive:false});
      pane.addEventListener('touchend',onTouchEnd,{passive:true});
      pane.addEventListener('touchcancel',onTouchEnd,{passive:true});
      pane.addEventListener('wheel',onWheel,{passive:false});
    } else {
      pane.removeEventListener('touchstart',onTouchStart);
      pane.removeEventListener('touchmove',onTouchMove);
      pane.removeEventListener('touchend',onTouchEnd);
      pane.removeEventListener('touchcancel',onTouchEnd);
      pane.removeEventListener('wheel',onWheel);
      cancel();
    }
  };

  setEnabled(pane.dataset.state === 'empty');

  return {
    setEnabled,
    dispose() {
      setEnabled(false);
    },
  };
}

const NAV_BACKGROUND_URL = '/textbook/home-frogs.png';
type NavVisualState = 'empty' | 'populated';
const NAV_HEADER_COLLAPSE_PX = 150;
const NAV_HEADER_EXPAND_PX = 110;
const NAV_HEADER_FADE_SPAN = 120;

const decodedBackgrounds = new Set<string>();

/** Clears the in-memory decoded background cache (used by tests). */
export function resetNavBackgroundCache(): void {
  decodedBackgrounds.clear();
}

function resolveNavTab(current:NavTab,items:NavItem[]):NavTab {
  const hasBooks = items.some(item=>item.kind==='recent');
  const hasLangs = items.some(item=>item.kind==='lang');
  if (current==='phrasebooks' && !hasBooks && hasLangs) return 'languages';
  if (current==='languages' && !hasLangs && hasBooks) return 'phrasebooks';
  return current;
}

const initialState:NavSlice = {items:[],tab:'phrasebooks',reloadAt:0};
const navPane = {
  namespace:'nav' as const,
  initialState,
  transitions:{
    'nav/reload':slice=>({...slice,reloadAt:slice.reloadAt+1}),
    'nav/refresh':(slice,{items})=>({...slice,items,tab:resolveNavTab(slice.tab,items)}),
    'nav/set-tab':(slice,{tab})=>slice.tab===tab?slice:{...slice,tab},
  } satisfies AppTransitions,
  render(initial:NavSlice):string {
    const state:NavVisualState = initial.items.length?'populated':'empty';
    const tab = resolveNavTab(initial.tab,initial.items);
    const bgLoaded = decodedBackgrounds.has(NAV_BACKGROUND_URL);
    return `<div id="nav-pane" class="nav-pane" data-state="${state}" data-nav-tab="${tab}" data-bg-loaded="${bgLoaded?'true':'false'}" data-error="false">
      <div class="nav-paper" aria-hidden="true"><div class="nav-paper-layer"></div></div>
      <header class="nav-title">${renderNavTitleBubble('nav-bubble')}<div class="nav-title-copy"><h1>HatchPhrase</h1><p>Custom phrasebooks<br>for real situations</p></div></header>
      <div class="nav-minibar" aria-hidden="true"><span>HatchPhrase</span></div>
      <div class="nav-scroll" data-region="nav-list" tabindex="0" aria-label="Your phrasebook library">
        <div class="nav-error"><p role="alert" data-region="nav-error"></p><button type="button" data-action="nav/retry">Reload library</button></div>
        <div class="nav-welcome">
          <button type="button" class="nav-primary nav-create" data-action="nav/open-new-phrasebook">Create phrasebook</button>
        </div>
        <div class="nav-library">
          <div class="nav-lead">
            <div class="nav-lead-art" aria-hidden="true"><div class="nav-lead-frogs"></div></div>
            <div class="nav-lead-bubble">
              ${renderNavTitleBubble('nav-lead-bubble')}
              <div class="nav-title-copy"><h1>HatchPhrase</h1><p>Custom phrasebooks<br>for real situations</p></div>
            </div>
          </div>
          <div class="nav-tabs" data-region="nav-tabs" role="tablist" aria-label="Library sections">
            <button type="button" id="nav-tab-phrasebooks" class="nav-tab" role="tab" data-action="nav/select-tab" data-nav-tab="phrasebooks" aria-selected="${tab==='phrasebooks'}" aria-controls="nav-panel-phrasebooks" tabindex="${tab==='phrasebooks'?'0':'-1'}">Phrasebooks</button>
            <button type="button" id="nav-tab-languages" class="nav-tab" role="tab" data-action="nav/select-tab" data-nav-tab="languages" aria-selected="${tab==='languages'}" aria-controls="nav-panel-languages" tabindex="${tab==='languages'?'0':'-1'}">Languages</button>
          </div>
          <div class="nav-pages">
            <section id="nav-panel-phrasebooks" class="nav-page" data-nav-page="phrasebooks" role="tabpanel" aria-labelledby="nav-tab-phrasebooks">
              <div class="nav-book-list" data-region="nav-books">${renderBooks(initial.items)}</div>
              <p class="nav-page-empty">No phrasebooks yet.</p>
            </section>
            <section id="nav-panel-languages" class="nav-page" data-nav-page="languages" role="tabpanel" aria-labelledby="nav-tab-languages">
              <div class="nav-language-list" data-region="nav-languages">${renderLanguages(initial.items)}</div>
              <p class="nav-page-empty">No languages yet.</p>
            </section>
          </div>
        </div>
      </div>
      <div class="nav-library-actions">
        <button type="button" class="nav-primary nav-create" data-action="nav/open-new-phrasebook">Create phrasebook</button>
      </div>
    </div>`;
  },
  bindEvents(rootEl:HTMLElement,host:AppHost):()=>void {
    const {ui,delegate} = host;
    if (!delegate) throw new Error('Navigation requires a click delegate');
    const pane = rootEl.matches('#nav-pane') ? rootEl : rootEl.querySelector<HTMLElement>('#nav-pane');
    const scrollEl = rootEl.querySelector<HTMLElement>('[data-region="nav-list"]');
    const books = rootEl.querySelector<HTMLElement>('[data-region="nav-books"]');
    const languages = rootEl.querySelector<HTMLElement>('[data-region="nav-languages"]');
    const tabsEl = rootEl.querySelector<HTMLElement>('[data-region="nav-tabs"]');
    const leadEl = rootEl.querySelector<HTMLElement>('.nav-lead');
    const leadArtEl = rootEl.querySelector<HTMLElement>('.nav-lead-art');
    const leadBubbleEl = rootEl.querySelector<HTMLElement>('.nav-lead-bubble');
    const minibarEl = rootEl.querySelector<HTMLElement>('.nav-minibar');
    const errorMessage = rootEl.querySelector<HTMLElement>('[data-region="nav-error"]');
    let disposed = false;
    let inflight = 0;
    let navRequest = 0;
    let bgRequest = 0;
    let activeBgImage:HTMLImageElement|null = null;
    let scrollFrame = 0;
    let cachedSnapY:number|null = null;
    let navPersistTimer:number|null = null;
    let pendingNavScrollTop:number|null = getSessionState()?.navScrollTop ?? null;
    const clearNavPersist = ():void => {
      if (navPersistTimer !== null) {
        window.clearTimeout(navPersistTimer);
        navPersistTimer = null;
      }
    };
    const persistNavScroll = ():void => {
      clearNavPersist();
      if (disposed || !scrollEl || pane?.dataset.state !== 'populated') return;
      saveSessionState({ navScrollTop: Math.max(0, Math.round(scrollEl.scrollTop)) });
    };
    const clearActiveBgImage = ():void => {
      if (!activeBgImage) return;
      activeBgImage.onload = null;
      activeBgImage.onerror = null;
      activeBgImage = null;
    };
    const loadBackground = ():void => {
      if (!pane) return;
      if (decodedBackgrounds.has(NAV_BACKGROUND_URL)) {
        ++bgRequest;
        clearActiveBgImage();
        setAttrSafe(pane,'bgLoaded','true');
        return;
      }
      if (activeBgImage) return;
      const token = ++bgRequest;
      if (typeof Image !== 'function') {
        setAttrSafe(pane,'bgLoaded','true');
        return;
      }
      const img = new Image();
      activeBgImage = img;
      let settled = false;
      const markReady = (cache:boolean):void => {
        if (settled) return;
        settled = true;
        if (activeBgImage===img) activeBgImage = null;
        if (cache) decodedBackgrounds.add(NAV_BACKGROUND_URL);
        if (!disposed && token===bgRequest) setAttrSafe(pane,'bgLoaded','true');
      };
      const decodeAndReveal = ():void => {
        if (typeof img.decode === 'function') {
          void img.decode().then(()=>markReady(true),()=>markReady(true));
        } else {
          markReady(true);
        }
      };
      img.onload = decodeAndReveal;
      img.onerror = ()=>markReady(false);
      img.src = NAV_BACKGROUND_URL;
      if (img.complete && img.naturalWidth > 0) {
        markReady(true);
      } else if (!settled) {
        setAttrSafe(pane,'bgLoaded','false');
      }
    };
    const showError = (error:unknown):void => {
      if (disposed) return;
      if (errorMessage) errorMessage.textContent = error instanceof Error ? error.message : String(error);
      pane?.setAttribute('data-error','true');
    };
    const measureSnapY = ():number => {
      if (cachedSnapY !== null) return cachedSnapY;
      const leadHeight = leadEl?.offsetHeight ?? 0;
      const tabsTop = tabsEl ? (parseFloat(getComputedStyle(tabsEl).top) || 0) : 0;
      cachedSnapY = Math.max(NAV_HEADER_COLLAPSE_PX, Math.round(leadHeight - tabsTop));
      return cachedSnapY;
    };
    const updateScrollMotion = ():void => {
      if (!pane || !scrollEl) return;
      if (pane.dataset.state !== 'populated') {
        pane.classList.remove('nav-pane--collapsed');
        if (leadArtEl) leadArtEl.style.transform = '';
        if (leadBubbleEl) leadBubbleEl.style.opacity = '';
        if (minibarEl) minibarEl.style.opacity = '';
        return;
      }
      const y = Math.max(0, scrollEl.scrollTop);
      const snapY = measureSnapY();
      const collapsed = pane.classList.contains('nav-pane--collapsed');
      const collapseAt = Math.min(NAV_HEADER_COLLAPSE_PX, snapY);
      const expandAt = Math.min(NAV_HEADER_EXPAND_PX, Math.max(0, collapseAt - 40));
      const nextCollapsed = collapsed ? y >= expandAt : y > collapseAt;
      if (nextCollapsed !== collapsed) pane.classList.toggle('nav-pane--collapsed', nextCollapsed);
      if (leadArtEl) {
        leadArtEl.style.transform = !prefersReducedMotion() && y > 0
          ? `translate3d(0, ${(y * OVERSCROLL_PARALLAX).toFixed(1)}px, 0)`
          : '';
      }
      const fadeStart = Math.max(0, snapY - NAV_HEADER_FADE_SPAN);
      const progress = Math.max(0, Math.min(1, (y - fadeStart) / Math.max(1, snapY - fadeStart)));
      // Fade the speech bubble out completely before bringing in the slim minibar so titles never overlap.
      const bubbleOpacity = Math.max(0, Math.min(1, 1 - progress / 0.55));
      const minibarOpacity = Math.max(0, Math.min(1, (progress - 0.5) / 0.5));
      if (minibarEl) minibarEl.style.opacity = minibarOpacity <= 0 ? '0' : minibarOpacity >= 1 ? '1' : minibarOpacity.toFixed(3);
      if (leadBubbleEl) {
        leadBubbleEl.style.opacity = bubbleOpacity <= 0 ? '0' : bubbleOpacity >= 1 ? '1' : bubbleOpacity.toFixed(3);
      }
    };
    const onScroll = ():void => {
      if (!pane || pane.dataset.state !== 'populated') return;
      clearNavPersist();
      navPersistTimer = window.setTimeout(persistNavScroll, 150);
      if (scrollFrame) return;
      scrollFrame = requestAnimationFrame(()=>{
        scrollFrame = 0;
        if (!disposed) updateScrollMotion();
      });
    };
    const onNavVisibility = ():void => {
      if (document.visibilityState === 'hidden') persistNavScroll();
    };
    const onResize = ():void => {
      cachedSnapY = null;
      if (!disposed) updateScrollMotion();
    };
    const syncTabs = (tab:NavTab):void => {
      if (pane) setAttrSafe(pane,'navTab',tab);
      tabsEl?.querySelectorAll<HTMLButtonElement>('[role="tab"]').forEach(button=>{
        const selected = button.dataset.navTab === tab;
        button.setAttribute('aria-selected',String(selected));
        button.tabIndex = selected ? 0 : -1;
      });
    };
    const keyboardTabs = (event:KeyboardEvent):void => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !tabsEl?.contains(target)) return;
      const buttons = [...tabsEl.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      const current = buttons.indexOf(target.closest('[role="tab"]') as HTMLButtonElement);
      if (current === -1) return;
      const nextIndex = event.key==='ArrowRight' ? (current+1)%buttons.length
        : event.key==='ArrowLeft' ? (current-1+buttons.length)%buttons.length
        : event.key==='Home' ? 0
        : event.key==='End' ? buttons.length-1
        : -1;
      if (nextIndex === -1) return;
      event.preventDefault();
      const nextButton = buttons[nextIndex];
      const nextTab = nextButton?.dataset.navTab;
      if (isNavTab(nextTab)) {
        ui.transition('nav/set-tab',{tab:nextTab});
        nextButton.focus();
      }
    };
    const overscroll = pane ? wireEmptyOverscroll(pane,()=>{
      if (decodedBackgrounds.has(NAV_BACKGROUND_URL)) setAttrSafe(pane,'bgLoaded','true');
    }) : null;
    rootEl.addEventListener('keydown',keyboardTabs);
    rootEl.addEventListener('error',handleBookImageError,true);
    scrollEl?.addEventListener('scroll',onScroll,{passive:true});
    window.addEventListener('resize',onResize);
    document.addEventListener('visibilitychange',onNavVisibility);
    window.addEventListener('pagehide',persistNavScroll);
    const unsubItems = ui.subscribe('nav',(next,prev)=>{
      if (next.tab!==prev.tab) {
        syncTabs(next.tab);
        saveSessionState({ navTab: next.tab });
      }
      if (next.items===prev.items) return;
      if (books) setListHTMLSafe(books,renderBooks(next.items));
      if (languages) setListHTMLSafe(languages,renderLanguages(next.items));
      const nextState:NavVisualState = next.items.length?'populated':'empty';
      if (pane) setAttrSafe(pane,'state',nextState);
      syncTabs(next.tab);
      overscroll?.setEnabled(nextState==='empty');
      cachedSnapY = null;
      if (nextState === 'populated' && pendingNavScrollTop !== null && scrollEl) {
        scrollEl.scrollTop = pendingNavScrollTop;
        pendingNavScrollTop = null;
      }
      updateScrollMotion();
      loadBackground();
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
    delegate.register('nav/select-tab',(_event,element)=>{
      const tab = element.dataset.navTab;
      if (isNavTab(tab)) ui.transition('nav/set-tab',{tab});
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
    loadBackground();
    updateScrollMotion();
    ui.transition('nav/reload');
    return ()=>{
      disposed = true;
      ++inflight;
      ++navRequest;
      ++bgRequest;
      clearNavPersist();
      if (scrollFrame) cancelAnimationFrame(scrollFrame);
      clearActiveBgImage();
      overscroll?.dispose();
      unsubItems();unsubReload();unsubShell();
      rootEl.removeEventListener('keydown',keyboardTabs);
      rootEl.removeEventListener('error',handleBookImageError,true);
      scrollEl?.removeEventListener('scroll',onScroll);
      window.removeEventListener('resize',onResize);
      document.removeEventListener('visibilitychange',onNavVisibility);
      window.removeEventListener('pagehide',persistNavScroll);
      for (const action of ['nav/select-tab','nav/open-deck','nav/browse-lang','nav/open-new-phrasebook','nav/retry']) delegate.unregister(action);
    };
  },
};
export default navPane;

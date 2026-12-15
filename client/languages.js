import {locales,messages} from './messages.js';

// Keep asset names, account data and user-generated content verbatim.
const skip='#entity-list .entity-row,#labels,#map canvas,.owner-label,.pin,#bookmarks,#detail-content h2,#detail-content dd[data-user],#detail-content .entity-row strong,#sheet-body strong,#search-results strong,#world-name,#docking,#legend,[data-user],option[lang],#preset option[value^="*"]';
const original=new WeakMap();
let observer;

export function language(value){
  const code=String(value).toLowerCase().split('-')[0];
  return locales.includes(code)?code:'fr';
}

export function ui(value){
  const index=locales.indexOf(document.documentElement.lang);
  return index>0 && Object.hasOwn(messages,value)?messages[value][index-1]:value;
}

function localize(node){
  if(node.nodeType===3){
    if(!node.parentElement||node.parentElement.closest(skip))return;
    const source=node.data.trim(),text=ui(source);
    if(text!==source){
      original.set(node,node.data);
      node.data=node.data.replace(source,text);
    }
    return;
  }
  if(node.nodeType!==1||node.matches(skip))return;
  for(const a of ['title','placeholder','aria-label']){
    const value=node.getAttribute(a);
    if(value&&value!==ui(value)){
      const old=original.get(node)??{};
      old[a]=value;original.set(node,old);node.setAttribute(a,ui(value));
    }
  }
  for(const child of node.childNodes)localize(child);
}

export function translate(lang){
  if(document.documentElement.lang===lang)return;
  observer?.disconnect();
  // Always restore source labels first, including when switching between two translations.
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
  while(walker.nextNode()){
    const n=walker.currentNode,v=original.get(n);
    if(typeof v==='string')n.data=v;
    else if(v)for(const [k,value] of Object.entries(v))n.setAttribute(k,value);
    original.delete(n);
  }
  document.documentElement.lang=lang;
  if(lang!=='fr'){
    localize(document.body);
    observer=new MutationObserver(records=>{
      for(const r of records)for(const n of r.addedNodes)localize(n);
    });
    observer.observe(document.body,{childList:true,subtree:true});
  }
}

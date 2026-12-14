import {moveChoice} from '../src/workspace.js';
import {parseSector} from '../src/navigation.js';
import {coordinateKey} from '../src/map-view.js';
import {ui} from './languages.js';

const xyz=p=>[p.x,p.y,p.z].join(' / ');

export function bindSearch({local,filter,lookup,select,goSector,focusSystem,loadTrip,describe}){
  const input=document.querySelector('#search');
  const box=document.querySelector('#search-results');
  let ticket=0,timer,active=-1,structured=false,queued=false;
  const items=[];
  function close(){
    clearTimeout(timer);
    ticket++;
    active=-1;
    queued=false;
    items.length=0;
    input.removeAttribute('aria-activedescendant');
    input.setAttribute('aria-expanded','false');
    box.hidden=true;
    box.replaceChildren();
  }
  function show(){
    box.hidden=false;
    input.setAttribute('aria-expanded','true');
  }
  function highlight(index){
    items[active]?.button.setAttribute('aria-selected','false');
    active=index;
    if(index<0)return;
    const {button}=items[index];
    button.setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant',button.id);
    button.scrollIntoView({block:'nearest'});
  }
  function choose(index){
    const item=items[index];
    if(!item)return;
    close();
    input.value='';
    input.blur();
    item.action();
  }
  function add(kind,title,hint,action,id){
    const button=document.createElement('button');
    const index=items.length;
    button.id='destination-'+index;
    button.dataset[kind]=id??index;
    button.setAttribute('role','option');
    button.setAttribute('aria-selected','false');
    button.tabIndex=-1;
    const label=document.createElement('strong'),meta=document.createElement('small');
    label.textContent=title;
    meta.textContent=hint;
    meta.dataset.user='';
    button.append(label,meta);
    button.onclick=()=>choose(index);
    items.push({button,action});
    box.append(button);
  }
  function message(text){
    const p=document.createElement('p');
    p.textContent=ui(text);
    box.append(p);
    return p;
  }
  function search(){
    close();
    const current=ticket;
    const q=input.value.trim(),privateOnly=q.startsWith('@');
    if(!privateOnly&&/(?:^|\s)(type|faction|system|owner|id|status):/i.test(q)){
      structured=true;
      filter(q);
      return;
    }
    if(structured){filter('');structured=false;}
    if(!q||q.length>80)return;
    const sector=parseSector(q);
    if(sector){
      add('sector',ui('Secteur')+' '+xyz(sector),ui('Entrée pour cadrer'),()=>goSector(sector));
      show();return;
    }
    const query=privateOnly?q.slice(1).trim():q;
    if(privateOnly&&!query){
      show();message('Saisissez un nom de favori, de dossier ou de trajet.');return;
    }
    for(const {kind,label,value} of local(query,privateOnly)){
      if(kind==='system')add('star',label,ui('Système')+' · '+xyz(value),()=>focusSystem(value),coordinateKey(value));
      if(kind==='bookmark')add(kind,label||xyz(value),[ui('Favori'),value.folder,xyz(value)].filter(Boolean).join(' · '),()=>goSector(value));
      if(kind==='trip')add(kind,label,ui('Trajet')+' · '+xyz(value[0])+' → '+xyz(value.at(-1)),()=>loadTrip(value));
    }
    if(privateOnly||q.length<2){
      if(items.length||privateOnly)show();
      if(privateOnly&&!items.length)message('Aucun résultat');
      return;
    }
    show();
    const progress=message('Recherche dans la base…');
    timer=setTimeout(async()=>{
      let result;
      try{result=await lookup(q);}
      catch{
        if(current===ticket)progress.textContent=ui('Recherche indisponible.');
        return;
      }
      if(current!==ticket)return;
      progress.remove();
      for(const entity of result.entities){
        const {title,kind}=describe(entity);
        add('result',title,kind+' · '+xyz(entity),()=>select(entity,true),entity.id);
      }
      if(!items.length)message('Aucune entité correspondante.');
      if(result.truncated)message('100 résultats, précisez la recherche.');
      if(queued)choose(0);
    },250);
  }
  input.addEventListener('input',search);
  input.addEventListener('focus',()=>{if(input.value&&!structured)search();});
  input.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    const key=event.key;
    if(key==='Tab'){close();return;}
    if(key==='Escape'){
      event.preventDefault();event.stopPropagation();
      if(box.hidden){input.value='';search();input.blur();}
      else close();
      return;
    }
    if(box.hidden)return;
    if(key==='Enter'){
      event.preventDefault();
      if(items.length)choose(Math.max(0,active));else queued=true;
    }else if(key==='ArrowDown'||key==='ArrowUp'){
      event.preventDefault();
      highlight(moveChoice(active,key==='ArrowDown'?1:-1,items.length));
    }
  });
  document.addEventListener('pointerdown',e=>{if(!box.hidden&&!e.target.closest('.search-box'))close();});
  return close;
}

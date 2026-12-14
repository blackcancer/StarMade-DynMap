import {ui} from './languages.js';
import {category,typeName} from '../src/map-view.js';

// A single hit surface covers both the icons and the gaps. The original
// group remains above the disc so its click and double click still work.
export class ContactRing {
  constructor(layer,callbacks){
    this.layer=layer;
    this.callbacks=callbacks;
    document.addEventListener('pointerdown',event=>{
      this.touch=event.pointerType==='touch';
      this.dismissed=false;
      if(!this.disc || this.contains(event.target))return;
      this.close();
      if(this.touch){
        this.dismissed=true;
        event.stopPropagation();
        event.preventDefault();
      }
    },true);
    document.addEventListener('click',event=>{
      if(this.dismissed && event.detail){
        this.dismissed=false;
        event.preventDefault();
        event.stopPropagation();
      }
    },true);
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape')this.close();
    });
  }
  contains(node){
    return node && (this.disc?.contains(node)||this.anchor?.contains(node));
  }
  leave(event){
    if(!this.touch && !this.contains(event.relatedTarget))this.close();
  }
  close(){
    if(!this.disc)return;
    this.anchor.classList.remove('expanded');
    this.anchor.setAttribute('aria-expanded','false');
    this.disc.remove();
    this.disc=this.anchor=null;
    this.callbacks.onHover(null);
  }
  open(anchor){
    if(this.anchor===anchor)return;
    this.close();
    const {clientWidth:w,clientHeight:h}=this.layer;
    const {x,y}=anchor.point;
    let radius=Math.min(100,Math.max(65,anchor.group.length*8.6),Math.min(w,h)*.38);
    const slots=[];
    const count=Math.max(2,Math.min(anchor.group.length,Math.floor(2*Math.PI*radius/50)));
    // Try all angles near edges, reserving room for a page control.
    const clipped=x<radius+24 || y<radius+24 || x>w-radius-24 || y>h-radius-24;
    const n=clipped?Math.floor(2*Math.PI*radius/50):count;
    for(let i=0;i<n;i++){
      const angle=2*Math.PI*i/n-Math.PI/2;
      const dx=radius*Math.cos(angle),dy=radius*Math.sin(angle);
      if(x+dx>=23 && x+dx<=w-23 && y+dy>=23 && y+dy<=h-23)slots.push([dx,dy]);
    }
    // At a corner only a narrow arc fits. Keep the hub clickable by
    // putting the page control farther out on the same inward diagonal.
    if(slots.length<2){
      slots.length=0;
      const sx=x<w/2?1:-1,sy=y<h/2?1:-1;
      slots.push([sx*42,sy*42],[sx*80,sy*80]);
      radius=Math.hypot(80,80);
    }
    const disc=this.disc=document.createElement('div');
    this.anchor=anchor;
    this.members=anchor.dataset.members;
    anchor.classList.add('expanded');
    anchor.setAttribute('aria-expanded','true');
    disc.className='contact-ring';
    disc.setAttribute('role','group');
    disc.setAttribute('aria-label',ui('Entités du groupe'));
    disc.style.cssText='left:'+x+'px;top:'+y+'px;width:'+2*(radius+30)+'px';
    disc.onpointerleave=event=>this.leave(event);
    const paged=anchor.group.length>slots.length;
    const perPage=Math.max(1,slots.length-Number(paged));
    const pages=Math.ceil(anchor.group.length/perPage);
    const draw=page=>{
      disc.replaceChildren();
      const add=([dx,dy])=>{
        const node=document.createElement('button');
        node.style.left='calc(50% + '+dx+'px)';
        node.style.top='calc(50% + '+dy+'px)';
        disc.append(node);
        return node;
      };
      anchor.group.slice(page*perPage,(page+1)*perPage).forEach(({entity},index)=>{
        const node=add(slots[index]);
        node.className='ring-item '+category(entity)+(entity.predicted?' predicted':'');
        node.dataset.member=entity.id;
        node.setAttribute('aria-label',entity.name||entity.uid||ui(typeName(entity)));
        node.append(document.createElement('i'));
        node.onpointerenter=event=>{
          if(event.pointerType!=='touch')this.callbacks.onHover({entity},event);
        };
        node.onpointerleave=()=>this.callbacks.onHover(null);
        node.group=[{entity}];
      });
      if(paged){
        const more=add(slots.at(-1));
        more.className='ring-next';
        more.textContent=(page+1)+'/'+pages;
        more.setAttribute('aria-label',ui('Page suivante du groupe'));
        more.onclick=()=>draw((page+1)%pages);
      }
    };
    draw(0);
    this.layer.append(disc);
  }
}

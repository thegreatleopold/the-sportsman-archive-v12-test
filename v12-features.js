// The Sportsman Archive V1.2.1 TEST — UI helpers, no direct database privileges.
import {parseVersion,groupAlbum,pickCoverId} from './v12-media.js?v=1.2.3';
export {parseVersion,groupAlbum,pickCoverId};
export function latestCover(rows, album) {
  const markers=rows.filter(x=>parseVersion(x)?.kind==='cover').sort((a,b)=> {
    const t=x=>x.at?.toMillis?.()??x.at?.seconds*1000??0;
    return t(b)-t(a) || b.id.localeCompare(a.id);
  });
  for(const marker of markers){const v=parseVersion(marker);if(album.some(x=>x.id===v.groupId&&x.display.type.startsWith('image/')))return {id:v.groupId,x:v.x,y:v.y};}
  const id=pickCoverId(album);
  return id?{id,x:50,y:50}:null;
}
export const markerFile=()=>new Blob([Uint8Array.of(137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,6,0,0,0,31,21,196,137,0,0,0,11,73,68,65,84,120,156,99,248,15,4,0,9,251,3,253,160,134,81,190,0,0,0,0,73,69,78,68,174,66,96,130)],{type:'image/png'});
export function galleryControls() {
  const modal=document.getElementById('photoViewer');let items=[],index=0;
  const $=id=>document.getElementById(id);
  function draw(){const item=items[index];if(!item)return;
    $('lightboxImage').src=item.url;$('lightboxImage').alt='Expanded family photograph';
    $('lightboxCaption').textContent=`Added by ${item.by}`;
    $('lightboxCount').textContent=`${index+1} of ${items.length}`;
    $('lightboxPrev').disabled=items.length<2;$('lightboxNext').disabled=items.length<2;
    $('lightboxImage').style.transform='';
  }
  function step(n){if(items.length){index=(index+n+items.length)%items.length;draw();}}
  $('lightboxPrev').addEventListener('click',()=>step(-1));$('lightboxNext').addEventListener('click',()=>step(1));
  modal.querySelector('.lightbox-close').addEventListener('click',()=>modal.close());
  modal.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'){e.preventDefault();step(-1)}else if(e.key==='ArrowRight'){e.preventDefault();step(1)}});
  let start=null;
  $('lightboxImage').addEventListener('touchstart',e=>{if(e.touches.length===1)start={x:e.touches[0].clientX,y:e.touches[0].clientY}}, {passive:true});
  $('lightboxImage').addEventListener('touchend',e=>{if(!start||!e.changedTouches.length)return;const dx=e.changedTouches[0].clientX-start.x,dy=e.changedTouches[0].clientY-start.y;if(Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*1.3)step(dx<0?1:-1);start=null},{passive:true});
  let scale=1,initial=0;
  $('lightboxImage').addEventListener('touchmove',e=>{if(e.touches.length===2){const a=e.touches[0],b=e.touches[1],dist=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);if(!initial)initial=dist;scale=Math.min(3.5,Math.max(1,scale*dist/initial));initial=dist;$('lightboxImage').style.transform=`scale(${scale})`;}},{passive:true});
  $('lightboxImage').addEventListener('touchend',e=>{if(e.touches.length<2)initial=0;if(e.touches.length===0)scale=1},{passive:true});
  modal.addEventListener('close',()=>{$('lightboxImage').removeAttribute('src');items=[];index=0;scale=1});
  return {open(pictures,first){items=pictures;index=Math.max(0,pictures.findIndex(x=>x.id===first));draw();modal.showModal()},close(){if(modal.open)modal.close()}};
}

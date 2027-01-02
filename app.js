/* The Sportsman Archive v1.2.3 TEST — Google-authenticated, family-scoped Firestore + protected Firebase Storage. */
'use strict';
import {firebaseConfig} from './firebase-config.js?v=1.3';
import {processPhoto,encodeVersion,parseVersion,groupAlbum,pickCoverId} from './v12-media.js?v=1.3';
import {latestCover,markerFile,galleryControls} from './v12-features.js?v=1.3';
import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth,GoogleAuthProvider,signInWithPopup,signInWithRedirect,getRedirectResult,onAuthStateChanged,signOut} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {getFirestore,doc,collection,collectionGroup,getDoc,getDocs,setDoc,addDoc,deleteDoc,updateDoc,writeBatch,runTransaction,serverTimestamp,deleteField,Timestamp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import {getStorage,ref,uploadBytes,getBlob,deleteObject} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-storage.js';
const $=id=>document.getElementById(id);
const safe=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const lines=s=>safe(s).replace(/\n/g,'<br>');
const stamp=()=>new Date().toISOString();
const safeURL=s=>{try{const url=new URL(s);return url.protocol==='https:'&&url.hostname.includes('.')}catch{return false}};
const typeName=t=>({harvest:'Harvest',trip:'Hunting Trip',memory:'Hunting Memory'})[t]||'Memory';
// Use the original stock artwork for each animal.
const image=s=>{
  const species=String(s||'').trim().toLowerCase();
  const artwork={
    deer:'deer.webp',
    elk:'elk.webp',
    duck:'duck.webp',
    goose:'goose.webp',
    pheasant:'pheasant.webp'
  };
  return artwork[species] ? 'assets/'+artwork[species]+'?v=1.3.1' : 'assets/elk.webp?v=1.3.1';
};
const empty=(title,detail)=>`<div class="empty-state"><strong>${safe(title)}</strong><p>${safe(detail)}</p></div>`;
const opts=(select,values,preserve)=>{select.innerHTML=values.map(v=>`<option value="${safe(v.value)}">${safe(v.label)}</option>`).join('');if(values.some(v=>v.value===preserve))select.value=preserve};
const yearsort=rows=>[...rows].sort((a,b)=>b.year-a.year||b.month-a.month||b.day-a.day);
const labelDate=e=>`${e.month?new Date(2020,e.month-1,1).toLocaleString('en',{month:'long'})+' ':''}${e.day?e.day+', ':''}${e.year}`;
const id=()=>crypto.randomUUID();
let app,auth,db,storage;
let photoViewer,coverSerial=0,coverUrls=[],coverPositions=new Map(),albumPhotos=[],selectedFileIndex=0,uploadPreviews=[],activeAlbumCoverId=null,loadingDetail=0;
const isPhoto=x=>x?.type?.startsWith('image/');
const photoPath=(e,mid)=>`families/${e.familyId}/events/${e.id}/${mid}`;
function disposeCovers(){for(const url of coverUrls)URL.revokeObjectURL(url);coverUrls=[];}
function disposeUploadPreviews(){for(const url of uploadPreviews)URL.revokeObjectURL(url);uploadPreviews=[];}
function renderUploadChoices(input,container){
  disposeUploadPreviews();const target=$(container),files=[...input.files];
  const choices=files.map((file,i)=>({file,i})).filter(x=>isPhoto(x.file));
  selectedFileIndex=choices.length?choices[0].i:-1;
  target.replaceChildren();
  if(!choices.length){target.textContent='Choose photos above to select a cover; the first saved photo is used otherwise.';return;}
  choices.forEach(({file,i})=>{
    const label=document.createElement('label'),radio=document.createElement('input'),title=document.createElement('span');
    radio.type='radio';radio.name=container+'-cover';radio.value=String(i);radio.checked=i===selectedFileIndex;
    radio.addEventListener('change',()=>selectedFileIndex=i);
    title.textContent=file.name;
    if(file.type.startsWith('image/')){const img=document.createElement('img');const url=URL.createObjectURL(file);uploadPreviews.push(url);img.src=url;img.alt='Preview';label.append(img)}
    label.append(radio,title);target.append(label);
  });
}
function markCoverLocally(e,cover){coverPositions.set(`${e.familyId}/${e.id}`,cover)}
let account=null,groups=[],families=[],entries=[],hunters=[],identities={},family=null,view='home',selectedHunter=null,selectedEntry=null,editing=null,mediaUrls=[],busy=false;
const group=fid=>groups.find(g=>g.id===fid);
const member=fid=>!!group(fid);
const admin=fid=>group(fid)?.role==='admin';
const canEdit=e=>e.uploader===account?.uid||admin(e.familyId);
const hunterName=e=>hunters.find(h=>h.id===e.hunter&&h.familyId===e.familyId)?.name||'Unknown hunter';
const readable=(uid,fid)=>identities[fid]?.[uid]||'Family member';
const scoped=()=>entries.filter(e=>!e.deleted&&e.familyId===family);
const shownHunters=()=>hunters.filter(h=>h.familyId===family);
const speciesList=()=>[...(group(family)?.species||[])];
const hKey=h=>`${h.familyId}/${h.id}`;
const tell=t=>{const box=$('toast');box.textContent=t;box.classList.add('show');setTimeout(()=>box.classList.remove('show'),4500)};
const errorMsg=e=>({ 'auth/popup-blocked':'Your browser blocked the sign-in popup. Trying redirect sign-in.','auth/unauthorized-domain':'Add this website domain to Firebase Authentication authorized domains.','permission-denied':'Access denied. Check your family membership and deployed Firebase security rules.','storage/unauthorized':'Cloud album access denied by family privacy rules.' })[e.code]||e.message||String(e);
const respond=e=>{console.error(e);tell(errorMsg(e))};
function busyRun(fn){if(busy)return;busy=true;Promise.resolve().then(fn).catch(respond).finally(()=>busy=false)}
function setView(next){if(!['home','timeline','hunters','family'].includes(next))return;view=next;if(next==='family')busyRun(renderFamilies);document.querySelectorAll('.view').forEach(node=>node.classList.toggle('hidden',node.id!==next+'View'));document.querySelectorAll('.nav-btn').forEach(b=>b.classList.toggle('active',b.dataset.view===next));render();document.querySelector('.context-bar').scrollIntoView({behavior:'smooth',block:'start'})}
function closeDialogs(){document.querySelectorAll('dialog[open]').forEach(d=>d.close())}
async function reload(){
  if(!account)return;
  // User-owned references are only an index: never treat them as proof of membership.
  const refs=await getDocs(collection(db,'users',account.uid,'familyRefs'));
  const next=[];
  for(const row of refs.docs){
    try{
      const membership=await getDoc(doc(db,'families',row.id,'members',account.uid));
      if(!membership.exists())continue;
      const familyDoc=await getDoc(doc(db,'families',row.id));
      if(familyDoc.exists())next.push({id:row.id,...familyDoc.data(),role:membership.data().role});
    }catch(e){console.warn('Inaccessible or revoked family',row.id,e.code)}
  }
  groups=next;families=next.map(({role,...f})=>f);
  // The remembered family is tied to this signed-in account and revalidated against actual membership.
  const stored=localStorage.getItem(`tsa-v13-family:${account.uid}`);
  if(!member(family))family=groups.find(g=>g.id===stored)?.id||groups[0]?.id||null;
  if(family)localStorage.setItem(`tsa-v13-family:${account.uid}`,family);
  const perFamily=await Promise.all(groups.map(async g=>{
    const [e,h,m]=await Promise.all([getDocs(collection(db,'families',g.id,'events')),getDocs(collection(db,'families',g.id,'hunters')),getDocs(collection(db,'families',g.id,'members'))]);
    return {e:e.docs.map(d=>({id:d.id,...d.data()})),h:h.docs.map(d=>({id:d.id,familyId:g.id,...d.data()})),m:m.docs.map(d=>({uid:d.id,...d.data()}))};
  }));
  entries=perFamily.flatMap(x=>x.e);hunters=perFamily.flatMap(x=>x.h);
  identities=Object.fromEntries(groups.map((g,i)=>[g.id,Object.fromEntries(perFamily[i].m.map(m=>[m.uid,m.displayName?.trim()||'Family member']))]));
  render();
}

function syncFamilyMenu(){
  const select=$('familySelect');
  const button=$('familyMenuButton');
  const menu=$('familyMenu');
  const chosen=select.options[select.selectedIndex];

  $('familyMenuLabel').textContent=chosen?.textContent||'Select family';

  menu.replaceChildren();

  for(const option of select.options){
    const item=document.createElement('button');
    item.type='button';
    item.className='family-menu-item';
    item.setAttribute('role','menuitemradio');
    item.setAttribute('aria-checked',String(option.value===select.value));

    const label=document.createElement('span');
    label.textContent=option.textContent;

    const check=document.createElement('span');
    check.className='family-check';
    check.textContent=option.value===select.value?'✓':'';
    check.setAttribute('aria-hidden','true');

    item.append(label,check);

    item.addEventListener('click',()=>{
      select.value=option.value;
      select.dispatchEvent(new Event('change',{bubbles:true}));
      closeFamilyMenu();
      $('familyMenuButton').focus();
    });

    menu.append(item);
  }
}


function positionFamilyMenu(){
  const menu=$('familyMenu');
  const button=$('familyMenuButton');
  if(menu.classList.contains('hidden'))return;

  const rect=button.getBoundingClientRect();
  const width=Math.min(290,Math.max(190,rect.width));
  const margin=8;

  menu.style.width=width+'px';

  const left=Math.max(
    margin,
    Math.min(rect.left,window.innerWidth-width-margin)
  );

  menu.style.left=left+'px';

  const menuHeight=menu.offsetHeight;
  const below=window.innerHeight-rect.bottom;
  const above=rect.top;

  let top;

  if(below>=menuHeight+margin){
    top=rect.bottom+6;
  }else if(above>=menuHeight+margin){
    top=rect.top-menuHeight-6;
  }else{
    top=Math.max(
      margin,
      Math.min(rect.bottom+6,window.innerHeight-menuHeight-margin)
    );
  }

  menu.style.top=top+'px';
}

function closeFamilyMenu(){
  $('familyMenu').classList.add('hidden');
  $('familyMenuButton').setAttribute('aria-expanded','false');
}

function render(){
  const fChoices=groups.length?groups.map(g=>({value:g.id,label:g.name})):[{value:'',label:'No family selected'}];
  opts($('familySelect'),fChoices,family);syncFamilyMenu();
  const scope=group(family)?.name||'your family archive';
  $('contextHeading').textContent=`Welcome to ${scope}.`;
  $('contextSub').textContent=groups.length?'Only events from families you belong to are shown.':'Create a family or join with an invitation to begin.';
  $('addTop').disabled=!member(family);
  $('addSpecies').classList.toggle('hidden',!admin(family));
  renderHome();renderFilters();renderTimeline();renderHunters();renderFamilySummary();void refreshCovers();
}
function card(e){return `<article class="entry-card"><button class="entry-photo" data-open="${safe(e.id)}" aria-label="Open ${safe(e.title)}"><img data-cover-image="${safe(e.familyId)}/${safe(e.id)}" src="${image(e.species)}" alt="${safe(e.species)} artwork" loading="lazy"><span class="photo-label">${safe(typeName(e.type))}</span></button><div class="entry-card-body"><span class="entry-meta">${safe(labelDate(e))} · ${safe(group(e.familyId)?.name)}</span><h3>${safe(e.title)}</h3><p>${safe(hunterName(e))} · ${safe(e.species)}</p><div class="entry-bottom"><span>${safe(typeName(e.type))}</span><button class="text-link" data-open="${safe(e.id)}">Open Memory & Album ↗</button></div></div></article>`}
async function refreshCovers(){
  const run=++coverSerial;disposeCovers();
  const cards=[...document.querySelectorAll('img[data-cover-image]')];
  const keys=[...new Set(cards.map(x=>x.dataset.coverImage))];
  await Promise.all(keys.map(async key=>{
    const [fid,eid]=key.split('/');if(!member(fid))return;
    const e=entries.find(x=>x.familyId===fid&&x.id===eid&&!x.deleted);if(!e)return;
    try{
      const snap=await getDocs(collection(db,'families',fid,'events',eid,'media'));
      const album=groupAlbum(snap.docs.map(x=>({id:x.id,...x.data()})));
      const cover=latestCover(snap.docs.map(x=>({id:x.id,...x.data()})),album);
      if(!cover)return;
      const selected=album.find(x=>x.id===cover.id),source=selected?.thumb;
      if(!source||!isPhoto(source))return;
      const blob=await getBlob(ref(storage,photoPath(e,source.id)));
      if(run!==coverSerial||!member(fid))return;
      const url=URL.createObjectURL(blob);coverUrls.push(url);
      for(const img of document.querySelectorAll('img[data-cover-image]')){
        if(img.dataset.coverImage===key){img.src=url;img.alt=`Cover photo of ${e.title}`;img.classList.add('cover-photo');img.style.objectPosition=`${cover.x}% ${cover.y}%`;}
      }
    }catch(err){console.warn('Private cover unavailable for',key,err.code||err.message)}
  }));
}
function renderHome(){
  const all=scoped(),species=speciesList();
  $('speciesGrid').innerHTML=species.map(s=>`<button class="species-card" data-species="${safe(s)}"><img alt="${safe(s)}" loading="lazy" src="${image(s)}"><span class="species-card-content"><strong>${safe(s)}</strong><small>${all.filter(e=>e.species===s).length} memories</small><b>↗</b></span></button>`).join('')||empty('No animal timelines','Create a family to begin.');
  $('homeEntries').innerHTML=yearsort(all).slice(0,3).map(card).join('')||empty('A story starts here','Add a family and your first hunting memory.');
  const distinct=[...new Set(all.map(e=>e.familyId+'/'+e.hunter))];
  $('statsBlock').innerHTML=[[all.length,'Memories'],[distinct.length,'Sportsmen'],[species.length,'Animal timelines'],[all.length?Math.min(...all.map(e=>e.year)):'—','Earliest year']].map(([val,key])=>`<div class="stat"><strong>${safe(val)}</strong><small>${safe(key)}</small></div>`).join('');
  $('miniHunters').innerHTML=shownHunters().filter(h=>all.some(e=>e.familyId===h.familyId&&e.hunter===h.id)).slice(0,5).map(h=>`<button class="mini-hunter" data-hunter="${safe(hKey(h))}"><span class="hunter-avatar">${safe(h.name.slice(0,1))}</span><span><strong>${safe(h.name)}</strong><small>${safe(group(h.familyId)?.name)}</small></span><i>↗</i></button>`).join('')||'<p class="historical-note">Your family sportsmen will appear here.</p>';
}
function renderFilters(){
  const h=$('hunterFilter').value,s=$('speciesFilter').value;
  opts($('speciesFilter'),[{value:'all',label:'All animals'},...speciesList().map(x=>({value:x,label:x}))],s);
  opts($('hunterFilter'),[{value:'all',label:'All sportsmen'},...shownHunters().map(x=>({value:hKey(x),label:`${x.name} · ${group(x.familyId)?.name}`}))],h);
}
function renderTimeline(){
  const s=$('speciesFilter').value,h=$('hunterFilter').value,t=$('typeFilter').value,y=$('yearFilter').value.trim();
  const all=yearsort(scoped().filter(e=>(s==='all'||e.species===s)&&(h==='all'||`${e.familyId}/${e.hunter}`===h)&&(t==='all'||e.type===t)&&(!y||String(e.year)===y)));
  $('resultsCount').textContent=`${all.length} ${all.length===1?'memory':'memories'} in this view`;
  let last; $('timelineEntries').innerHTML=all.map(e=>{const mark=e.year!==last?`<div class="year-divider">${e.year}</div>`:'';last=e.year;return mark+card(e)}).join('')||empty('No memories match','Try another hunter, species, or year.');
}
function renderHunters(){
  const hs=shownHunters();
  $('hunterGrid').innerHTML=hs.map(h=>`<button class="hunter-card" data-hunter="${safe(hKey(h))}"><span class="hunter-avatar">${safe(h.name.slice(0,1))}</span><span><strong>${safe(h.name)}</strong><small>${safe(group(h.familyId)?.name)} · ${scoped().filter(e=>e.familyId===h.familyId&&e.hunter===h.id).length} memories</small></span><span class="tile-arrow">↗</span></button>`).join('')||empty('No hunters yet','Add a historical hunter to a memory.');
  const h=hs.find(x=>hKey(x)===selectedHunter),panel=$('hunterHistory');
  if(!h){panel.classList.add('hidden');return}
  const all=yearsort(scoped().filter(e=>e.familyId===h.familyId&&e.hunter===h.id));panel.classList.remove('hidden');
  panel.innerHTML=`<span class="eyebrow">SPORTSMAN HISTORY · ALL SPECIES</span><h2>${safe(h.name)}'s sportsman history</h2><p class="historical-note">${safe(group(h.familyId)?.name)} · This hunter does not need a sign-in account.</p><div class="detail-tools"><button class="btn btn-outline" id="hunterAll">Full Sportsman History</button><button class="btn btn-outline" id="hunterHarvests">Harvests Only</button></div><div class="entry-list" id="hunterEntryList">${all.map(card).join('')||empty('No entries','Add a memory to begin this history.')}</div>`;
}
function chooseFamily(fid){if(!member(fid))return;family=fid;localStorage.setItem(`tsa-v13-family:${account.uid}`,fid);selectedHunter=null;selectedEntry=null;closeDialogs();$('yearFilter').value='';$('typeFilter').value='all';render();if(view==='family')busyRun(renderFamilies)}
function renderFamilySummary(){
  const g=group(family),own=!!g&&admin(g.id);
  $('familySettingsDetails').innerHTML=g?`<div class="correction"><strong>${safe(g.name)}</strong> · ${own?'Administrator':'Member'}<p>Animal timelines: ${safe((g.species||[]).join(', ')||'None yet')}</p>${own?'<form class="detail-form" id="renameFamilyForm"><label for="renameFamilyName">Family name</label><input id="renameFamilyName" maxlength="70" required value="${safe(g.name)}"><button class="btn btn-forest" type="submit">Update Family Name</button></form><div class="detail-tools"><button class="btn btn-outline" id="settingsAddSpecies" type="button">Add Animal Timeline</button><button class="btn btn-outline" id="settingsRestore" type="button">Restore Deleted Record</button></div>':''}</div>`:empty('No family selected','Create or join a private family below.');
  $('inviteSection').classList.toggle('hidden',!own);
  opts($('inviteFamily'),own?[{value:g.id,label:g.name}]:[],family);
}
function familyTab(name){
  for(const tab of document.querySelectorAll('[data-family-tab]')){const active=tab.dataset.familyTab===name;tab.classList.toggle('active',active);tab.setAttribute('aria-selected',String(active));}
  for(const section of ['members','invitations','settings'])$('family'+section[0].toUpperCase()+section.slice(1)).classList.toggle('hidden',section!==name);
}
async function renderFamilies(){
  const g=group(family);renderFamilySummary();
  if(!g){$('familyRoster').innerHTML=empty('No family selected','Create or join a family under Settings or Invitations.');return}
  const fid=g.id,listedFamily=fid;
  const list=await getDocs(collection(db,'families',fid,'members'));
  if(family!==listedFamily)return;
  $('familyRoster').innerHTML=list.docs.map(m=>{
    const label=m.data().displayName?.trim()||'Family member';
    const isAdmin=admin(fid);
    return `<article class="family-member"><div><strong>${safe(label)}</strong><small>${safe(m.data().role)}</small>${isAdmin?`<small class="member-email">Account: ${safe(m.data().email||'unknown')}</small>`:''}</div>${isAdmin?`<form class="member-name-form" data-member-name="${safe(m.id)}"><label>Family display name<input maxlength="75" required value="${safe(m.data().displayName||'')}" placeholder="e.g. Uncle Bob" aria-label="Display name for ${safe(m.data().email||label)}"></label><button class="btn btn-outline" type="submit">Save Name</button></form>`:''}${isAdmin&&m.id!==g.ownerUid?`<button type="button" class="text-link" data-remove-member="${safe(fid)}/${safe(m.id)}">Remove Membership</button>`:''}</article>`;
  }).join('')||empty('No members','Your family does not have members yet.');
}
async function saveMemberName(ev){
  const form=ev.target.closest('[data-member-name]');if(!form)return;
  ev.preventDefault();const uid=form.dataset.memberName,fid=family;
  if(!admin(fid))throw Error('Only family administrators can manage contributor names.');
  const displayName=form.querySelector('input').value.trim();
  if(displayName.length<1||displayName.length>75)throw Error('Choose a display name of 1 to 75 characters.');
  await updateDoc(doc(db,'families',fid,'members',uid),{displayName});
  await reload();if(view==='family')await renderFamilies();tell('Family display name saved.');
}
async function renameFamily(ev){
  ev.preventDefault();if(!admin(family))return;
  const name=$('renameFamilyName').value.trim();if(!name||name.length>70)throw Error('Family name must be 1 to 70 characters.');
  await updateDoc(doc(db,'families',family),{name});await reload();await renderFamilies();tell('Family name updated.');
}
async function makeFamily(ev){
  ev.preventDefault();const name=$('newFamilyName').value.trim();if(!name)return;
  const f=doc(collection(db,'families'));const batch=writeBatch(db);
  batch.set(f,{name,ownerUid:account.uid,species:['Deer'],createdAt:serverTimestamp()});
  batch.set(doc(db,'families',f.id,'members',account.uid),{uid:account.uid,email:account.email.toLowerCase(),role:'admin',joinedAt:serverTimestamp(),inviteCode:''});
  batch.set(doc(db,'users',account.uid,'familyRefs',f.id),{familyId:f.id});
  await batch.commit();$('newFamilyName').value='';family=f.id;await reload();await renderFamilies();familyTab('members');tell(`${name} is ready. You're its administrator.`);
}
async function invite(ev){
  ev.preventDefault();const fid=$('inviteFamily').value,email=$('inviteEmail').value.trim().toLowerCase();if(!admin(fid)||!email)throw Error('Select one of your administered families and a Google email.');
  const secret=`HH-${id()}-${id()}`;
  await setDoc(doc(db,'invitations',secret),{familyId:fid,email,issuedBy:account.uid,createdAt:serverTimestamp(),expiresAt:Timestamp.fromDate(new Date(Date.now()+7*24*60*60*1000)),claimedBy:null,claimedAt:null});
  $('newInvitation').textContent=`Invitation for ${email}: ${secret} — give this code to your relative privately. It expires in 7 days.`;
  $('inviteEmail').value='';tell('Invitation generated. Share the code privately.');
}
async function joinFamily(ev){
  ev.preventDefault();const code=$('inviteCode').value.trim();if(!code)return;
  const inviteRef=doc(db,'invitations',code);let inviteFamilyId=null;
  await runTransaction(db,async tx=>{
    const inviteDoc=await tx.get(inviteRef);
    if(!inviteDoc.exists())throw Error('No invitation is available to this signed-in email.');
    const invite=inviteDoc.data();inviteFamilyId=invite.familyId;
    if(invite.email!==account.email.toLowerCase()||invite.claimedBy||invite.expiresAt.toMillis()<=Date.now())throw Error('Invitation expired, used, or assigned to another Google email.');
    if(member(invite.familyId))throw Error('You are already part of that family.');
    tx.update(inviteRef,{claimedBy:account.uid,claimedAt:serverTimestamp()});
    tx.set(doc(db,'families',invite.familyId,'members',account.uid),{uid:account.uid,email:account.email.toLowerCase(),role:'member',joinedAt:serverTimestamp(),inviteCode:code});
    tx.set(doc(db,'users',account.uid,'familyRefs',invite.familyId),{familyId:invite.familyId});
  });
  $('inviteCode').value='';family=inviteFamilyId;await reload();await renderFamilies();familyTab('members');tell('Welcome to your family archive.');
}
async function addSpecies(){
  if(!admin(family))return;
  const name=prompt(`Add an animal timeline to ${group(family).name}:`)?.trim().slice(0,40);if(!name)return;
  const g=group(family),s=g.species||[];if(s.some(x=>x.toLowerCase()===name.toLowerCase())){tell('That animal timeline already exists.');return}
  if(s.length>=30){tell('Each family supports up to 30 animal timelines.');return}
  await updateDoc(doc(db,'families',family),{species:[...s,name]});await reload();tell('Animal timeline added.');
}
function formSpecies(preserve=''){const g=group($('entryFamily').value);opts($('entrySpecies'),[{value:'',label:'Choose an animal…'},...(g?.species||[]).map(s=>({value:s,label:s}))],preserve);formHunters()}
function formHunters(preserve=''){const fid=$('entryFamily').value;opts($('entryHunter'),[{value:'',label:'Choose a hunter…'},...hunters.filter(h=>h.familyId===fid).map(h=>({value:h.id,label:h.name})),...(fid?[{value:'__new__',label:'＋ Add a historical hunter…'}]:[])],preserve)}
function openForm(editId){
  const e=editId?entries.find(x=>x.id===editId&&x.familyId===family):null;
  if(e&&e.familyId!==family)return;
  if(e&&!canEdit(e)){tell('Only the uploader or a family administrator can edit the original record.');return}
  if(!member(family)){setView('family');familyTab('settings');tell('Create or join a family before adding a memory.');return}
  editing=e?.id||null;$('entryForm').reset();disposeUploadPreviews();selectedFileIndex=-1;$('uploadCoverChoices').textContent='Choose photos to select a cover.';$('formTitle').textContent=e?'Edit family memory':'A new family memory';$('submitEntry').textContent=e?'Save Corrections':'Save to Family Archive';
  opts($('entryFamily'),[{value:family,label:group(family).name}],family);
  $('entryFamily').disabled=true;formSpecies(e?.species);formHunters(e?.hunter);
  if(e){for(const [key,v] of Object.entries({Type:e.type,Title:e.title,Year:e.year,Month:e.month||'',Day:e.day||'',Location:e.location,Time:e.time,Score:e.score,Others:(e.otherHunters||[]).join(', '),Story:e.story,Links:(e.links||[]).join('\n')}))$('entry'+key).value=v}
  $('entryAnimalSex').value=e?.type==='harvest'&&['Male','Female'].includes(e.animalSex)?e.animalSex:'';syncAnimalSexVisibility();
$('preserveOriginal').checked=false;$('mediaStatus').textContent='Optimized by default; videos and existing attachments remain unchanged.';$('entryDialog').showModal();
}
function syncAnimalSexVisibility(){
  const harvest=$('entryType').value==='harvest';
  $('animalSexField').classList.toggle('hidden',!harvest);
  $('entryAnimalSex').disabled=!harvest;
  if(!harvest)$('entryAnimalSex').value='';
}
const validDate=(year,month,day)=>!day||!!month&&new Date(year,month-1,day).getFullYear()===year&&new Date(year,month-1,day).getMonth()===month-1&&new Date(year,month-1,day).getDate()===day;
function validateFiles(files){const fs=[...files];if(fs.length>12||fs.some(f=>f.size>104857600||f.size===0||!(f.type.startsWith('image/')||f.type.startsWith('video/'))))throw Error('Choose up to 12 images/videos at once, each between 1 byte and 100 MB.');return fs}
// Uses the EXACT existing Storage path and Firestore media fields required by V1.1 rules.
// A photo's display/thumbnail/original variants are separate media objects using tagged names.
async function storeObject(e,blob,name,type,uid=account.uid){
  const mediaId=id(),path=photoPath(e,mediaId);
  if(blob.size>104857600||!blob.size)throw Error('File exceeds the 100 MB per-object limit.');
  const payload={by:uid,name:name.slice(0,180),type,size:blob.size,at:serverTimestamp()};
  await uploadBytes(ref(storage,path),blob,{contentType:type,customMetadata:{ownerUid:uid}});
  try{await setDoc(doc(db,'families',e.familyId,'events',e.id,'media',mediaId),payload)}
  catch(err){try{await deleteObject(ref(storage,path))}catch{}throw err}
  return {id:mediaId,...payload};
}
async function eraseObject(e,m){
  await deleteObject(ref(storage,photoPath(e,m.id)));
  await deleteDoc(doc(db,'families',e.familyId,'events',e.id,'media',m.id));
}
async function addMedia(e,files,{preserve=false,coverIndex=-1}={}){
  const added=[],chosen=[];
  for(const [index,file] of validateFiles(files).entries()){
    const created=[];
    try{
      if(isPhoto(file)){
        // Do not alter existing photographs. Compress ONLY new photo uploads.
        const variants=await processPhoto(file,preserve);const groupId=id();
        for(const kind of ['display','thumb',...(preserve?['original']:[])]){
          const blob=variants[kind];created.push(await storeObject(e,blob,encodeVersion(kind,groupId,file.name),blob.type||file.type));
        }
        added.push({groupId,created});
        if(index===coverIndex)chosen.push(groupId);
      }else{
        const single=await storeObject(e,file,file.name,file.type);
        added.push({groupId:single.id,created:[single]});
      }
    }catch(err){
      // Roll back incomplete variants; keep already completed photos visible.
      for(const m of created)try{await eraseObject(e,m)}catch(cleanupError){console.warn(cleanupError)};
      err.message=`${file.name}: ${err.message}`;throw err;
    }
  }
  // An editor may set the cover; other family members may still contribute photos.
  if(chosen.length&&canEdit(e))await saveCover(e,chosen[0],50,50);
  return added;
}
// Selected cover and its object position are stored as a small private image marker.
// This uses existing /media create rules without adding forbidden event/media fields.
async function saveCover(e,groupId,x=50,y=50){
  if(!canEdit(e))throw Error('Only the record owner or family administrator can choose a cover.');
  x=Math.max(0,Math.min(100,Math.round(x)));y=Math.max(0,Math.min(100,Math.round(y)));
  const marker=await storeObject(e,markerFile(),`TSA12:cover:${groupId}:${x}:${y}`,'image/png');
  markCoverLocally(e,{id:groupId,x,y});
  // Delete older markers when their author is authorized, to avoid unbounded growth.
  try{
    const snap=await getDocs(collection(db,'families',e.familyId,'events',e.id,'media'));
    for(const docSnap of snap.docs){const m={id:docSnap.id,...docSnap.data()};
      if(m.id!==marker.id&&parseVersion(m)?.kind==='cover'&&(m.by===account.uid||admin(e.familyId)))try{await eraseObject(e,m)}catch(cleanupError){console.warn(cleanupError)};
    }
  }catch(err){console.warn('Could not clean up old cover marker',err)}
  await refreshCovers();
}
async function saveEntry(ev){
  ev.preventDefault();const fid=$('entryFamily').value,species=$('entrySpecies').value,hunter=$('entryHunter').value;
  if(fid!==family||!member(fid)||!group(fid).species.includes(species)||!hunters.some(h=>h.id===hunter&&h.familyId===fid))throw Error('Choose a valid family, species, and hunter.');
  const year=Number($('entryYear').value),month=Number($('entryMonth').value||0),day=Number($('entryDay').value||0);
  if(year<1800||year>2100||!validDate(year,month,day))throw Error('Use a valid historical date (day requires a month).');
  const links=$('entryLinks').value.split(/\n/).map(s=>s.trim()).filter(Boolean);
  if(links.length>20||links.some(s=>!safeURL(s)))throw Error('Use up to 20 valid HTTPS video links.');
  const files=validateFiles($('entryMedia').files);
  const fields={familyId:fid,species,type:$('entryType').value,hunter,title:$('entryTitle').value.trim(),year,month,day,location:$('entryLocation').value.trim(),time:$('entryTime').value,score:$('entryScore').value.trim(),otherHunters:$('entryOthers').value.split(',').map(s=>s.trim()).filter(Boolean).slice(0,15),story:$('entryStory').value.trim(),links,updatedAt:serverTimestamp()};
  const animalSex=$('entryType').value==='harvest'?$('entryAnimalSex').value:'';
if(animalSex&&!['Male','Female'].includes(animalSex))throw Error('Choose Not Specified, Male, or Female.');
if(animalSex)fields.animalSex=animalSex;
if(!fields.title)throw Error('A title is required.');
  let e=editing?entries.find(e=>e.id===editing&&e.familyId===family):null;
  if(e){
    if(!canEdit(e)||e.familyId!==fid)throw Error('The family of an existing memory cannot change.');
    if(!animalSex&&Object.prototype.hasOwnProperty.call(e,'animalSex'))fields.animalSex=deleteField();
const batch=writeBatch(db);batch.set(doc(collection(db,'families',fid,'events',e.id,'revisions')),{by:account.uid,at:serverTimestamp(),old:{title:e.title,year:e.year,month:e.month,day:e.day,story:e.story}});batch.update(doc(db,'families',fid,'events',e.id),fields);await batch.commit();
  }else{
    const eventRef=doc(collection(db,'families',fid,'events'));e={id:eventRef.id,...fields,uploader:account.uid};await setDoc(eventRef,{...fields,uploader:account.uid,createdAt:serverTimestamp(),deleted:false});
  }
  $('mediaStatus').textContent=files.length?'Uploading private media…':'Saving…';
  let uploadError=null;try{await addMedia(e,files,{preserve:$('preserveOriginal').checked,coverIndex:selectedFileIndex})}catch(err){uploadError=err}disposeUploadPreviews();
  editing=null;$('entryDialog').close();await reload();await openDetail(e.id);
  tell(uploadError?'Record saved, but some media did not upload: '+errorMsg(uploadError):'Family memory saved to its private family.');
}
async function addHunter(){
  const fid=$('entryFamily').value;if(!member(fid))return;
  const name=prompt('Historical hunter name (no sign-in required):')?.trim().slice(0,75);
  if(!name){formHunters();return}
  const row=await addDoc(collection(db,'families',fid,'hunters'),{name,createdBy:account.uid,createdAt:serverTimestamp()});
  // Reload refreshes the library while preserving the in-progress modal.
  await reload();formHunters(row.id);tell('Historical hunter added.');
}
const eventRef=e=>doc(db,'families',e.familyId,'events',e.id);
async function detailData(e){
  const base=doc(db,'families',e.familyId,'events',e.id);
  const [comments,media,corrections]=await Promise.all(['comments','media','corrections'].map(c=>getDocs(collection(base,c))));
  return {comments:comments.docs.map(x=>({id:x.id,...x.data()})),media:media.docs.map(x=>({id:x.id,...x.data()})),corrections:corrections.docs.map(x=>({id:x.id,...x.data()}))};
}
// Compact facts show only recorded fields; no AI or derived summaries.
function detailFacts(e){
  const fields=[['Hunter',hunterName(e)],['Type',typeName(e.type)],['Species',e.species],...(e.type==='harvest'?[['Animal Sex',['Male','Female'].includes(e.animalSex)?e.animalSex:'Not Specified']]:[]),['Date',labelDate(e)],['Location',e.location],['Time',e.time],['Score',e.score]];
  return fields.filter(([,v])=>v!==null&&v!==undefined&&String(v).trim()).map(([label,v])=>`<span class="detail-fact"><strong>${safe(label)}:</strong> ${safe(v)}</span>`).join('');
}
function when(d){if(!d)return '';if(typeof d==='string')return d.slice(0,10);return d.toDate?.().toLocaleDateString()||''}
async function openDetail(eid){
  const e=entries.find(e=>e.id===eid&&!e.deleted&&e.familyId===family);if(!e||!member(e.familyId)){tell('This record is unavailable to your family.');return}
  selectedEntry=eid;const detailRun=++loadingDetail;photoViewer?.close();releaseMedia();const dialog=$('detailDialog');$('detailEyebrow').textContent=`${group(e.familyId).name} · ${e.species} · ${labelDate(e)}`;$('detailTitle').textContent=e.title;
  const d=await detailData(e),editable=canEdit(e);
  if(selectedEntry!==eid||detailRun!==loadingDetail)return;
  const links=(e.links||[]).filter(safeURL);
  $('detailBody').innerHTML=`<div class="detail-hero-frame"><img class="detail-hero-backdrop" aria-hidden="true" alt="" src="${image(e.species)}"><img class="detail-hero" src="${image(e.species)}" alt="Traditional ${safe(e.species)} illustration"></div><div class="detail-meta"><svg aria-hidden="true" class="detail-meta-symbol decorative-star" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.7"><path d="M16 3v26M3 16h26M6.8 6.8l18.4 18.4M25.2 6.8L6.8 25.2"/></g><circle cx="16" cy="16" fill="currentColor" r="3"/></svg>${detailFacts(e)} </div>${(e.otherHunters||[]).length?`<p class="historical-note">Also present: ${safe(e.otherHunters.join(', '))}</p>`:''}<section class="detail-section"><span class="eyebrow">ORIGINAL STORY</span><h3>The memory</h3><p>${lines(e.story||'This story has not been recorded yet.')}</p><span class="historical-note">Added by ${safe(readable(e.uploader,e.familyId))}. ${editable?'You can edit the original record.':'Suggest a correction for historical details.'}</span></section><section class="detail-section"><span class="eyebrow">THE FAMILY ALBUM</span><h3>Photos & videos</h3><div id="detailGallery" class="media-gallery"><p class="historical-note">Loading private album…</p></div>${links.length?`<p class="historical-note">External video links (may be visible to anyone with access on the external site):</p>${links.map(link=>`<p><a target="_blank" rel="noopener noreferrer" href="${safe(link)}">${safe(link)} ↗</a></p>`).join('')}`:''}<div class="detail-tools"><button class="btn btn-contribute" id="addAlbumMedia">Contribute Photos / Videos</button></div></section><section class="detail-section"><span class="eyebrow">SHARED RECOLLECTIONS</span><h3>Family memories</h3>${d.comments.map(c=>`<div class="comment"><strong>${safe(readable(c.by,e.familyId))}</strong><small>${safe(when(c.at))}</small><p>${lines(c.text)}</p>${c.by===account.uid||admin(e.familyId)?`<button class="text-link" data-edit-comment="${safe(c.id)}">Edit Recollection</button> <button class="text-link" data-remove-comment="${safe(c.id)}">Remove Contribution</button>`:''}</div>`).join('')||'<p class="historical-note">No family memories added yet.</p>'}<form class="detail-form" id="commentForm"><label for="newComment">Add a memory or recollection</label><textarea id="newComment" required maxlength="1800" rows="2"></textarea><button type="submit" class="btn btn-forest">Add Family Memory</button></form></section><section class="detail-section"><span class="eyebrow">KEEPING THE RECORD ACCURATE</span><h3>Record details</h3><div class="detail-tools">${editable?`<button class="btn btn-outline" id="editDetail">Edit Original Record</button><button class="btn btn-outline" id="deleteDetail">Move to Family Trash</button>`:`<button class="btn btn-outline" id="suggestCorrection">Suggest a Correction</button>`}</div>${d.corrections.map(c=>`<div class="correction"><strong>${safe(readable(c.by,e.familyId))}</strong><small>${safe(when(c.at))}</small><p>${lines(c.text)}</p>${editable&&!c.reviewed?`<button class="text-link" data-review="${safe(c.id)}">Mark Reviewed</button>`:c.reviewed?'<small>Reviewed</small>':''}</div>`).join('')}</section>`;
  if(!dialog.open)dialog.showModal();
  const box=$('detailGallery');box.innerHTML='';
  const album=groupAlbum(d.media);const cover=latestCover(d.media,album);
  albumPhotos=[];activeAlbumCoverId=cover?.id||null;
  if(cover)coverPositions.set(`${e.familyId}/${e.id}`,cover);
  for(const m of album){
    if(selectedEntry!==eid||!dialog.open||detailRun!==loadingDetail)break;
    const wrapper=document.createElement('div');wrapper.className='media-item';
    const isImage=isPhoto(m.display);
    let displayUrl=null;
    try{
      const blob=await getBlob(ref(storage,photoPath(e,m.display.id)));
      if(selectedEntry!==eid||!dialog.open||detailRun!==loadingDetail)return;
      displayUrl=URL.createObjectURL(blob);mediaUrls.push(displayUrl);
      const tag=document.createElement(isImage?'img':'video');tag.src=displayUrl;
      if(!isImage){tag.controls=true;tag.preload='metadata'}
      else{
        tag.alt=`Photo added by ${readable(m.by,e.familyId)}`;tag.tabIndex=0;tag.setAttribute('role','button');tag.setAttribute('aria-label','Enlarge photo');
        tag.dataset.enlarge=m.id;albumPhotos.push({id:m.id,url:displayUrl,by:readable(m.by,e.familyId)});
        if(cover?.id===m.id){
          const hero=$('detailBody').querySelector('.detail-hero');
          const backdrop=$('detailBody').querySelector('.detail-hero-backdrop');
          if(hero){hero.src=displayUrl;hero.alt=`Cover photograph of ${e.title}`;}
          if(backdrop)backdrop.src=displayUrl;
        }
      }
      wrapper.append(tag);
    }catch(err){const note=document.createElement('p');note.textContent='Private file unavailable';wrapper.append(note)}
    const footer=document.createElement('div');footer.className='media-footer';
    const credit=document.createElement('span');credit.className='media-credit';credit.textContent=`Added by ${readable(m.by,e.familyId)}`;footer.append(credit);
    const canChooseCover=isImage&&canEdit(e);
    // Permission to remove media is checked on every stored variant in onDetailClick.
    const canRemove=m.by===account.uid||admin(e.familyId);
    const canDownload=m.versioned&&m.original&&isPhoto(m.original);
    if(canChooseCover||canRemove||canDownload){
      const menu=document.createElement('details');menu.className='photo-menu';
      const toggle=document.createElement('summary');toggle.setAttribute('aria-label','Photo Options');toggle.title='Photo Options';toggle.textContent='⋯';menu.append(toggle);
      const actions=document.createElement('div');actions.className='photo-menu-list';
      const action=(title,attr,value)=>{const b=document.createElement('button');b.type='button';b.textContent=title;b.dataset[attr]=value;actions.append(b)};
      if(canChooseCover){
        if(activeAlbumCoverId!==m.id)action('Set as Cover','setCover',m.id);
        else{const badge=document.createElement('span');badge.className='photo-menu-status';badge.textContent='✓ Current Cover';actions.append(badge)}
        action('Adjust Cover Position','adjustCover',m.id);
      }
      if(canDownload)action('Download Preserved Original','downloadOriginal',m.original.id);
      if(canRemove)action(isImage?'Remove Photo':'Remove Video','removeMedia',m.id);
      menu.append(actions);footer.append(menu);
    }
    wrapper.append(footer);
    box.append(wrapper);
  }
  if(!album.length)box.innerHTML='<p class="historical-note">No uploaded media yet. Add the first photo or video.</p>';
  if(!albumPhotos.length && cover?.id){const hero=$('detailBody').querySelector('.detail-hero');const backdrop=$('detailBody').querySelector('.detail-hero-backdrop');if(hero)hero.src=image(e.species);if(backdrop)backdrop.src=image(e.species);}
}
function releaseMedia(){for(const url of mediaUrls)URL.revokeObjectURL(url);mediaUrls=[]}
function updatePositionPreview(panel){
  if(!panel)return;
  const x=panel.querySelector('[data-position=x]')?.value??50;
  const y=panel.querySelector('[data-position=y]')?.value??50;
  const image=panel.querySelector('.cover-preview');if(image)image.style.objectPosition=`${x}% ${y}%`;
}
async function onDetailClick(ev){
  const e=entries.find(x=>x.id===selectedEntry&&x.familyId===family);if(!e||!member(e.familyId))return;
  const photo=ev.target.closest('[data-enlarge]');if(photo){photoViewer.open(albumPhotos,photo.dataset.enlarge);return}
  const adjust=ev.target.closest('[data-adjust-cover]');
  if(adjust&&canEdit(e)){
    const card=adjust.closest('.media-item');card.querySelector('.photo-menu')?.removeAttribute('open');
    const existing=card.querySelector('.cover-position-panel');
    if(existing){existing.remove();return}
    document.querySelectorAll('.cover-position-panel').forEach(panel=>panel.remove());
    const photo=card.querySelector('img[data-enlarge]');if(!photo)return;
    const position=coverPositions.get(`${e.familyId}/${e.id}`);
    const x=activeAlbumCoverId===adjust.dataset.adjustCover?position?.x??50:50;
    const y=activeAlbumCoverId===adjust.dataset.adjustCover?position?.y??50:50;
    const panel=document.createElement('div');panel.className='cover-position-panel';
    panel.innerHTML=`<strong>Cover Crop Preview</strong><p>Drag the sliders to position the cropped timeline cover. The full photo above stays uncropped.</p><img class="cover-preview" alt="Live preview of cropped cover image"><div class="cover-sliders"><label>Left / Right <input type="range" min="0" max="100" value="${x}" data-position="x" aria-label="Cover Left / Right"></label><label>Up / Down <input type="range" min="0" max="100" value="${y}" data-position="y" aria-label="Cover Up / Down"></label></div><div class="cover-position-buttons"><button type="button" data-save-position="${adjust.dataset.adjustCover}">Save Position</button><button type="button" data-cancel-position>Cancel</button></div>`;
    panel.querySelector('.cover-preview').src=photo.src;
    card.append(panel);updatePositionPreview(panel);return;
  }
  if(ev.target.closest('[data-cancel-position]')){ev.target.closest('.cover-position-panel')?.remove();return}
  const btn=ev.target.closest('[data-download-original],[data-set-cover],[data-save-position],[data-remove-media],[data-remove-comment],[data-edit-comment],[data-review],#addAlbumMedia,#editDetail,#deleteDetail,#suggestCorrection');if(!btn)return;
  const base=doc(db,'families',e.familyId,'events',e.id);
  if(btn.dataset.downloadOriginal){
    const snap=await getDoc(doc(base,'media',btn.dataset.downloadOriginal));if(!snap.exists()||!parseVersion(snap.data())||parseVersion(snap.data()).kind!=='original')return;
    const blob=await getBlob(ref(storage,photoPath(e,snap.id)));const url=URL.createObjectURL(blob);
    const anchor=document.createElement('a');anchor.href=url;anchor.download=parseVersion(snap.data()).name;document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);return;
  }
  if(btn.dataset.setCover&&canEdit(e)){await saveCover(e,btn.dataset.setCover);await openDetail(e.id);return}
  if(btn.dataset.savePosition&&canEdit(e)){const card=btn.closest('.media-item');const x=Number(card.querySelector('[data-position=x]')?.value??50),y=Number(card.querySelector('[data-position=y]')?.value??50);await saveCover(e,btn.dataset.savePosition,x,y);await openDetail(e.id);return}
  if(btn.dataset.removeMedia){
    const snap=await getDocs(collection(base,'media'));
    const album=groupAlbum(snap.docs.map(x=>({id:x.id,...x.data()})));
    const item=album.find(x=>x.id===btn.dataset.removeMedia);if(!item)return;
    const variants=[...new Map([item.display,item.thumb,item.original].filter(Boolean).map(m=>[m.id,m])).values()];
    if(variants.some(m=>!(m.by===account.uid||admin(e.familyId))))return;
    if(!confirm('Remove this photo/video from the family album? Preserved original copies (if any) are also deleted.'))return;
    // Permission is checked per object; never remove someone else's photo.
    for(const m of variants)await eraseObject(e,m);
    // If cover was removed, latestCover falls back to another photo, or to artwork.
    markCoverLocally(e,null);await openDetail(e.id);await refreshCovers();
  }else if(btn.dataset.editComment){
    const c=await getDoc(doc(base,'comments',btn.dataset.editComment));if(!c.exists()||!(c.data().by===account.uid||admin(e.familyId)))return;
    const text=prompt('Edit the family recollection:',c.data().text)?.trim().slice(0,1800);if(!text)return;
    await updateDoc(c.ref,{text});await openDetail(e.id);
  }else if(btn.dataset.removeComment){
    const c=await getDoc(doc(base,'comments',btn.dataset.removeComment));if(c.exists()&&(c.data().by===account.uid||admin(e.familyId))&&confirm('Remove this recollection?')){await deleteDoc(c.ref);await openDetail(e.id)}
  }else if(btn.dataset.review&&canEdit(e)){await updateDoc(doc(base,'corrections',btn.dataset.review),{reviewed:true});await openDetail(e.id)}
  else if(btn.id==='addAlbumMedia'){
    $('albumUploadForm').reset();renderUploadChoices($('albumNewMedia'),'albumCoverChoices');$('albumUploadStatus').textContent='';$('albumUploadDialog').showModal();
  }else if(btn.id==='editDetail'&&canEdit(e)){$('detailDialog').close();openForm(e.id)}
  else if(btn.id==='deleteDetail'&&canEdit(e)&&confirm('Move this record to trash? It will be hidden, but can be recovered later by a family administrator.')){await updateDoc(eventRef(e),{deleted:true,deletedAt:serverTimestamp(),deletedBy:account.uid});$('detailDialog').close();await reload();tell('Moved to family trash.')}
  else if(btn.id==='suggestCorrection'){
    const text=prompt('What detail should the uploader or administrator correct?')?.trim().slice(0,1200);
    if(text){await addDoc(collection(base,'corrections'),{by:account.uid,text,at:serverTimestamp(),reviewed:false});await openDetail(e.id)}
  }
}
async function addComment(ev){
  if(ev.target.id!=='commentForm')return;ev.preventDefault();const e=entries.find(x=>x.id===selectedEntry&&x.familyId===family);if(!e||!member(e.familyId))return;
  const text=$('newComment').value.trim();if(!text)return;
  await addDoc(collection(db,'families',e.familyId,'events',e.id,'comments'),{by:account.uid,text,at:serverTimestamp()});await openDetail(e.id);tell('Your recollection has been saved.');
}
async function restoreTrash(fid){
  if(!admin(fid))return;
  const lost=entries.filter(e=>e.familyId===fid&&e.deleted);if(!lost.length){tell('The family trash is empty.');return}
  const choice=prompt(`Enter the number to restore:\n${lost.map((e,i)=>`${i+1}. ${e.title} (${e.year})`).join('\n')}`);const i=Number(choice)-1;
  if(!Number.isInteger(i)||!lost[i])return;
  await updateDoc(eventRef(lost[i]),{deleted:false,updatedAt:serverTimestamp()});await reload();tell('Record restored.');
}
function hooks(){
  for(let m=1;m<=12;m++)$('entryMonth').add(new Option(new Date(2020,m-1,1).toLocaleString('en',{month:'long'}),String(m)));
  const nav={'homeBtn':()=>setView('home'),'tileFamilies':()=>setView('timeline'),'tileAnimals':()=>setView('timeline'),'tileHunters':()=>setView('hunters'),'allTimelines':()=>setView('timeline'),'allEntries':()=>setView('timeline'),'allHunters':()=>setView('hunters')};
  for(const [key,fn] of Object.entries(nav))$(key).addEventListener('click',fn);
  $('familySelect').addEventListener('change',e=>chooseFamily(e.target.value));
  $('familyMenuButton').addEventListener('click',()=>{
    const menu=$('familyMenu');
    const opening=menu.classList.contains('hidden');
    menu.classList.toggle('hidden',!opening);
    $('familyMenuButton').setAttribute('aria-expanded',String(opening));
    if(opening){
      positionFamilyMenu();
      menu.querySelector('[aria-checked="true"]')?.focus();
    }
  });

  document.addEventListener('click',e=>{
    if(!e.target.closest('.hero-family-selector')&&!e.target.closest('#familyMenu'))closeFamilyMenu();
  });

  window.addEventListener('resize',positionFamilyMenu);
  window.addEventListener('scroll',positionFamilyMenu,{passive:true});

  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!$('familyMenu').classList.contains('hidden')){
      closeFamilyMenu();
      $('familyMenuButton').focus();
    }
  });

  $('addTop').addEventListener('click',()=>{const menu=$('addMenu');menu.classList.toggle('hidden');$('addTop').setAttribute('aria-expanded',String(!menu.classList.contains('hidden')))});
  $('addHunt').addEventListener('click',()=>{$('addMenu').classList.add('hidden');$('addTop').setAttribute('aria-expanded','false');openForm()});
  document.addEventListener('click',e=>{if(!e.target.closest('#floatingActions')){$('addMenu').classList.add('hidden');$('addTop').setAttribute('aria-expanded','false')}});
  const updateFloating=()=>{const bounds=document.querySelector('.hero').getBoundingClientRect();$('floatingActions').style.top=`${Math.max(12,bounds.top+18)}px`;$('backToTop').classList.toggle('hidden',window.scrollY<300)};
  window.addEventListener('scroll',updateFloating,{passive:true});window.addEventListener('resize',updateFloating);updateFloating();
  $('backToTop').addEventListener('click',()=>window.scrollTo({top:0,behavior:'smooth'}));
  document.querySelectorAll('[data-family-tab]').forEach(el=>el.addEventListener('click',()=>familyTab(el.dataset.familyTab)));
  $('familyRoster').addEventListener('submit',e=>{e.preventDefault();busyRun(()=>saveMemberName(e))});
  $('familySettingsDetails').addEventListener('submit',e=>{e.preventDefault();if(e.target.id==='renameFamilyForm')busyRun(()=>renameFamily(e))});
  $('familySettingsDetails').addEventListener('click',e=>{if(e.target.id==='settingsAddSpecies')busyRun(addSpecies);else if(e.target.id==='settingsRestore')busyRun(()=>restoreTrash(family))});
  $('addSpecies').addEventListener('click',()=>busyRun(addSpecies));$('aboutBtn').addEventListener('click',()=>$('aboutDialog').showModal());
  $('familyRoster').addEventListener('click',e=>busyRun(async()=>{const remove=e.target.closest('[data-remove-member]');if(remove){const [fid,uid]=remove.dataset.removeMember.split('/');if(!admin(fid)||!confirm('Revoke this relative\'s access to the family archive?'))return;await deleteDoc(doc(db,'families',fid,'members',uid));await reload();await renderFamilies();tell('Membership revoked.')}}));
  $('createFamilyForm').addEventListener('submit',e=>busyRun(()=>makeFamily(e)));$('inviteFamilyForm').addEventListener('submit',e=>busyRun(()=>invite(e)));$('joinFamilyForm').addEventListener('submit',e=>busyRun(()=>joinFamily(e)));
  $('entryType').addEventListener('change',syncAnimalSexVisibility);
$('entryFamily').addEventListener('change',()=>formSpecies());$('entryHunter').addEventListener('change',()=>{if($('entryHunter').value==='__new__')busyRun(addHunter)});$('entryForm').addEventListener('submit',e=>busyRun(()=>saveEntry(e)));
  ['speciesFilter','hunterFilter','typeFilter'].forEach(k=>$(k).addEventListener('change',renderTimeline));$('yearFilter').addEventListener('input',renderTimeline);$('clearFilters').addEventListener('click',()=>{$('speciesFilter').value='all';$('hunterFilter').value='all';$('typeFilter').value='all';$('yearFilter').value='';renderTimeline()});
  photoViewer=galleryControls();
  $('entryMedia').addEventListener('change',()=>renderUploadChoices($('entryMedia'),'uploadCoverChoices'));
  $('albumNewMedia').addEventListener('change',()=>renderUploadChoices($('albumNewMedia'),'albumCoverChoices'));
  $('albumUploadDialog').addEventListener('close',disposeUploadPreviews);
  $('albumUploadForm').addEventListener('submit',ev=>{ev.preventDefault();busyRun(async()=>{
    const e=entries.find(x=>x.id===selectedEntry&&x.familyId===family);if(!e||!member(e.familyId))return;
    $('albumUploadStatus').textContent='Optimizing and uploading your private media…';
    await addMedia(e,$('albumNewMedia').files,{preserve:$('albumPreserveOriginal').checked,coverIndex:selectedFileIndex});
    $('albumUploadDialog').close();await openDetail(e.id);await refreshCovers();tell('Family album updated.');
  })});
  $('detailGallery')?.addEventListener('keydown',ev=>{if((ev.key==='Enter'||ev.key===' ')&&ev.target.matches('[data-enlarge]')){ev.preventDefault();photoViewer.open(albumPhotos,ev.target.dataset.enlarge)}});
  $('detailBody').addEventListener('input',ev=>{
  if(ev.target.matches('[data-position]')){
    updatePositionPreview(ev.target.closest('.cover-position-panel'));
  }
});
  document.addEventListener('click',ev=>{if(!ev.target.closest('.photo-menu'))document.querySelectorAll('.photo-menu[open]').forEach(menu=>menu.removeAttribute('open'))});
  // Keep photo options next to their original trigger, but fit within the visible
  // viewport on iPhone (including either column of the two-column gallery).
  function keepPhotoMenuInViewport(menu){
    if(!menu?.open)return;
    const list=menu.querySelector('.photo-menu-list');if(!list)return;
    list.style.removeProperty('--menu-shift-x');
    const viewport=window.visualViewport;
    const left=viewport?.offsetLeft??0;
    const right=left+(viewport?.width??window.innerWidth);
    const margin=8;
    const bounds=list.getBoundingClientRect();
    const shift=Math.max(left+margin-bounds.left,Math.min(0,right-margin-bounds.right));
    list.style.setProperty('--menu-shift-x',`${Math.round(shift)}px`);
  }
  const fitOpenPhotoMenus=()=>document.querySelectorAll('.photo-menu[open]').forEach(keepPhotoMenuInViewport);
  window.addEventListener('resize',fitOpenPhotoMenus);
  window.visualViewport?.addEventListener('resize',fitOpenPhotoMenus);
  window.visualViewport?.addEventListener('scroll',fitOpenPhotoMenus);
  $('detailBody').addEventListener('toggle',ev=>{
  if(ev.target.matches('.photo-menu')&&ev.target.open){
    requestAnimationFrame(()=>keepPhotoMenuInViewport(ev.target));
    document.querySelectorAll('.photo-menu[open]').forEach(menu=>{
      if(menu!==ev.target)menu.removeAttribute('open');
    });
  }
},true);
  $('detailDialog').addEventListener('click',e=>busyRun(()=>onDetailClick(e)));$('detailBody').addEventListener('submit',e=>busyRun(()=>addComment(e)));
  $('detailDialog').addEventListener('close',()=>{selectedEntry=null;loadingDetail++;photoViewer?.close();releaseMedia()});
  document.querySelectorAll('.close-dialog').forEach(btn=>btn.addEventListener('click',()=>btn.closest('dialog').close()));
  document.querySelectorAll('dialog').forEach(d=>d.addEventListener('click',ev=>{if(ev.target===d)d.close()}));
  document.addEventListener('click',ev=>{
    const el=ev.target.closest('[data-view],[data-open],[data-species],[data-hunter]');if(!el)return;
    if(el.dataset.view)setView(el.dataset.view);
    else if(el.dataset.open)busyRun(()=>openDetail(el.dataset.open));
    else if(el.dataset.species){setView('timeline');$('speciesFilter').value=el.dataset.species;renderTimeline()}
    else if(el.dataset.hunter){selectedHunter=el.dataset.hunter;setView('hunters');$('hunterHistory').scrollIntoView({behavior:'smooth'})}
  });
  $('hunterHistory').addEventListener('click',e=>{if(!['hunterAll','hunterHarvests'].includes(e.target.id))return;const all=yearsort(scoped().filter(x=>`${x.familyId}/${x.hunter}`===selectedHunter));$('hunterEntryList').innerHTML=(e.target.id==='hunterHarvests'?all.filter(x=>x.type==='harvest'):all).map(card).join('')||empty('No entries','No records in this view.')});
  $('signOut').addEventListener('click',()=>busyRun(async()=>{closeDialogs();await signOut(auth)}));
  $('signIn').addEventListener('click',()=>busyRun(async()=>{try{await signInWithPopup(auth,new GoogleAuthProvider())}catch(e){if(['auth/popup-blocked','auth/operation-not-supported-in-this-environment'].includes(e.code)){await signInWithRedirect(auth,new GoogleAuthProvider())}else throw e}}));
}
async function start(){
  hooks();$('authGate').classList.remove('hidden');
  // Safety: V1.3 cannot be run against the existing production project.
  // V1.3: Allow the existing Firebase project with a valid configuration.
if (firebaseConfig.apiKey.startsWith('REPLACE_')) {
  $('authStatus').textContent =
    'Firebase configuration is incomplete.';
  $('signIn').disabled = true;
  return;
}
  app=initializeApp(firebaseConfig);auth=getAuth(app);db=getFirestore(app);storage=getStorage(app);
  getRedirectResult(auth).catch(e=>{$('authStatus').textContent=errorMsg(e)});
  onAuthStateChanged(auth,async u=>{
    closeDialogs();++coverSerial;disposeCovers();account=null;groups=[];families=[];entries=[];hunters=[];identities={};render();
    family=null;if(!u){$('authGate').classList.remove('hidden');return}
    if(!u.emailVerified){$('authStatus').textContent='Your Google account must have a verified email address.';await signOut(auth);return}
    account={uid:u.uid,email:u.email,displayName:u.displayName};
    try{await reload();$('authGate').classList.add('hidden');if(!groups.length){setView('family');familyTab('settings');await renderFamilies()}}
    catch(e){$('authStatus').textContent=errorMsg(e);$('authGate').classList.remove('hidden')}
  });
}
start().catch(respond);

(() => {
const input=document.getElementById('stopInput'),button=document.getElementById('searchButton'),message=document.getElementById('searchMessage'),results=document.getElementById('searchResults'),list=document.getElementById('favourites'),count=document.getElementById('favouriteCount'),install=document.getElementById('installButton'),KEY='cican-bus-favourite-stops-v1';
let installPrompt=null, arrivalsData=null;
function read(){try{const x=JSON.parse(localStorage.getItem(KEY)||'[]');return Array.isArray(x)?x.filter(v=>v&&typeof v.stop==='string'):[]}catch{return[]}}
function feedIsFresh(){if(!arrivalsData?.fetchedAt)return false;const age=Date.now()-Date.parse(arrivalsData.fetchedAt);return Number.isFinite(age)&&age>=0&&age<15*60*1000}
function localTime(epoch){return new Intl.DateTimeFormat('en-IE',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Europe/Dublin'}).format(new Date(epoch*1000))}
async function loadFeed(){
 try{const response=await fetch('./data/arrivals.json?ts='+Date.now(),{cache:'no-store'});if(!response.ok)throw new Error('Feed unavailable (HTTP '+response.status+')');const data=await response.json();if(!data||!data.arrivalsByStop||!data.stopsByCode||!data.fetchedAt)throw new Error('Arrival index is incomplete');arrivalsData=data;return true}
 catch(error){arrivalsData=null;console.warn('CICAN BUS feed:',error);return false}
}
function stopInfo(code){return arrivalsData?.stopsByCode?.[code]||null}
function makeArrivalCard(values){
 const wrap=document.createElement('div');wrap.className='arrival-list';
 values.slice(0,8).forEach(bus=>{
  const card=document.createElement('article');card.className='arrival-card';
  const main=document.createElement('div');main.className='arrival-main';
  const route=document.createElement('strong');route.className='arrival-route';route.textContent=bus.route?'Route '+bus.route:'Bus';
  const destination=document.createElement('span');destination.className='arrival-destination';destination.textContent=bus.destination||'Destination unavailable';
  const time=document.createElement('strong');time.className='arrival-time';time.textContent=localTime(bus.arrivalEpoch);
  const delta=Math.round((bus.arrivalEpoch*1000-Date.now())/60000);
  const status=document.createElement('small');status.className='arrival-status';
  status.textContent=delta>0?'In about '+delta+' min':delta>=-2?'Due / just passed':'Predicted time passed';
  main.append(route,destination);card.append(main,time,status);wrap.append(card);
 });return wrap
}
function showResults(stop,known,values){
 results.replaceChildren();results.hidden=false;
 const heading=document.createElement('div');heading.className='results-heading';
 const title=document.createElement('strong');title.textContent='Stop '+stop+' · '+known.name;
 const stamp=document.createElement('small');stamp.textContent='NTA data updated '+new Intl.DateTimeFormat('en-IE',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Dublin'}).format(new Date(arrivalsData.fetchedAt));
 heading.append(title,stamp);results.append(heading);
 if(values.length){results.append(makeArrivalCard(values))}
 else{const none=document.createElement('p');none.className='no-arrivals';none.textContent='This is a valid stop, but the latest NTA feed has no live arrival predictions for it.';results.append(none)}
}
function render(){
 const saved=read();count.textContent=saved.length+' SAVED';
 if(!saved.length){list.className='empty-state';list.innerHTML='<span class="empty-icon" aria-hidden="true">＋</span><p>Your favourite stops will appear here.</p><small>Save a stop for quicker access next time.</small>';return}
 list.className='favourite-list';list.replaceChildren();
 saved.forEach(item=>{
  const row=document.createElement('div');row.className='favourite-item';
  const info=document.createElement('div'),title=document.createElement('strong'),sub=document.createElement('small'),remove=document.createElement('button');
  const known=stopInfo(item.stop);title.textContent=known?'Stop '+item.stop+' · '+known.name:'Stop '+item.stop;info.append(title);
  const values=arrivalsData?.arrivalsByStop?.[item.stop]||[];
  if(values.length&&feedIsFresh())info.append(makeArrivalCard(values.slice(0,4)));
  else{sub.textContent=!feedIsFresh()?'Live data is temporarily out of date.':'No live departures currently listed for this stop.';info.append(sub)}
  remove.type='button';remove.textContent='REMOVE';remove.setAttribute('aria-label','Remove stop '+item.stop);
  remove.addEventListener('click',()=>{localStorage.setItem(KEY,JSON.stringify(read().filter(v=>v.stop!==item.stop)));render()});
  row.append(info,remove);list.append(row);
 });
}
async function search(){
 const stop=input.value.trim();
 if(!stop){message.textContent='Enter a bus stop number to continue.';input.focus();return}
 if(!/^\d{1,12}$/.test(stop)){message.textContent='Enter the numeric stop number printed on the stop sign.';return}
 button.disabled=true;results.hidden=true;message.textContent='Loading official NTA arrivals…';
 const ok=await loadFeed();
 if(!ok){message.textContent='The NTA arrival data could not be loaded. Please try again after the next feed refresh.';button.disabled=false;return}
 const known=stopInfo(stop);
 if(!known){message.textContent='Stop number '+stop+' was not found in the official NTA stop directory. Check the number on the stop sign.';button.disabled=false;return}
 const saved=read();if(!saved.some(v=>v.stop===stop)){saved.push({stop});localStorage.setItem(KEY,JSON.stringify(saved))}
 const values=(arrivalsData.arrivalsByStop[stop]||[]).filter(v=>v.arrivalEpoch>Date.now()/1000-180).sort((a,b)=>a.arrivalEpoch-b.arrivalEpoch);
 if(!feedIsFresh()){message.textContent='The NTA snapshot is older than 15 minutes. Arrival predictions are hidden until fresh data is published.'}
 else{message.textContent='';showResults(stop,known,values)}
 render();button.disabled=false;
}
button.addEventListener('click',search);input.addEventListener('keydown',e=>{if(e.key==='Enter')search()});
document.getElementById('stopsNav').addEventListener('click',()=>{document.getElementById('stop-heading').scrollIntoView({behavior:'smooth',block:'center'});input.focus({preventScroll:true})});
document.getElementById('savedNav').addEventListener('click',()=>list.scrollIntoView({behavior:'smooth',block:'center'}));
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;install.hidden=false});
install.addEventListener('click',async()=>{if(!installPrompt)return;installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;install.hidden=true});
if('serviceWorker'in navigator&&location.protocol.startsWith('http'))addEventListener('load',()=>navigator.serviceWorker.register('./service-worker.js').catch(e=>console.warn('Offline support registration failed',e)));
loadFeed().then(render);render();
})();

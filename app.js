(() => {
const input=document.getElementById('stopInput'),button=document.getElementById('searchButton'),message=document.getElementById('searchMessage'),list=document.getElementById('favourites'),count=document.getElementById('favouriteCount'),install=document.getElementById('installButton'),KEY='cican-bus-favourite-stops-v1';
let installPrompt=null, arrivalsData=null;
function read(){try{const x=JSON.parse(localStorage.getItem(KEY)||'[]');return Array.isArray(x)?x.filter(v=>v&&typeof v.stop==='string'):[]}catch{return[]}}
function feedIsFresh(){if(!arrivalsData?.fetchedAt)return false;const age=Date.now()-Date.parse(arrivalsData.fetchedAt);return Number.isFinite(age)&&age>=0&&age<15*60*1000}
async function loadFeed(){
 try{
  const response=await fetch('./data/arrivals.json?ts='+Date.now(),{cache:'no-store'});
  if(!response.ok)throw new Error('Feed unavailable (HTTP '+response.status+')');
  const data=await response.json();
  if(!data||!data.arrivalsByStop||!data.stopsByCode||!data.fetchedAt)throw new Error('Arrival index is incomplete');
  arrivalsData=data;return true;
 }catch(error){arrivalsData=null;console.warn('CICAN BUS feed:',error);return false}
}
function stopInfo(code){return arrivalsData?.stopsByCode?.[code]||null}
function arrivalLines(values){
 const arrivals=document.createElement('div');arrivals.className='arrival-list';
 values.slice(0,6).forEach(bus=>{
  const line=document.createElement('p');line.className='arrival-item';
  const mins=Math.max(0,Math.round((bus.arrivalEpoch*1000-Date.now())/60000));
  const when=mins===0?'Due':mins+' min';
  line.textContent=(bus.route?'Route '+bus.route+' · ':'')+(bus.destination?bus.destination+' · ':'')+when;
  arrivals.append(line);
 });return arrivals;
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
  if(values.length&&feedIsFresh())info.append(arrivalLines(values));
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
 button.disabled=true;message.textContent='Checking the official NTA stop directory…';
 const ok=await loadFeed();
 if(!ok){message.textContent='The NTA arrival data could not be loaded. Please try again after the next feed refresh.';button.disabled=false;return}
 const known=stopInfo(stop);
 if(!known){message.textContent='Stop number '+stop+' was not found in the official NTA stop directory. Check the number on the stop sign.';button.disabled=false;return}
 const saved=read();if(!saved.some(v=>v.stop===stop)){saved.push({stop});localStorage.setItem(KEY,JSON.stringify(saved))}
 const values=arrivalsData.arrivalsByStop[stop]||[];
 if(!feedIsFresh())message.textContent='Stop '+stop+' · '+known.name+'. The NTA snapshot is older than 15 minutes, so arrivals are hidden until fresh data is published.';
 else if(values.length)message.textContent='Stop '+stop+' · '+known.name+'. '+values.length+' realtime arrival update(s) found.';
 else message.textContent='Stop '+stop+' · '+known.name+' is valid, but the current NTA feed has no live departure prediction for it.';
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

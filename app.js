(() => {
const input=document.getElementById('stopInput'),button=document.getElementById('searchButton'),message=document.getElementById('searchMessage'),list=document.getElementById('favourites'),count=document.getElementById('favouriteCount'),install=document.getElementById('installButton'),KEY='cican-bus-favourite-stops-v1';
let installPrompt=null, arrivalsData=null;
const escapeHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function read(){try{const x=JSON.parse(localStorage.getItem(KEY)||'[]');return Array.isArray(x)?x.filter(v=>v&&typeof v.stop==='string'):[]}catch{return[]}}
async function loadFeed(){
 try{
  const response=await fetch('./data/arrivals.json?ts='+Date.now(),{cache:'no-store'});
  if(!response.ok)throw new Error('Feed unavailable (HTTP '+response.status+')');
  const data=await response.json();
  if(!data||!data.arrivalsByStop||!data.fetchedAt)throw new Error('Feed data is incomplete');
  arrivalsData=data;return true;
 }catch(error){arrivalsData=null;console.warn('CICAN BUS feed:',error);return false}
}
function render(){
 const saved=read();count.textContent=saved.length+' SAVED';
 if(!saved.length){list.className='empty-state';list.innerHTML='<span class="empty-icon" aria-hidden="true">＋</span><p>Your favourite stops will appear here.</p><small>Save a stop for quicker access next time.</small>';return}
 list.className='favourite-list';list.replaceChildren();
 saved.forEach(item=>{
  const row=document.createElement('div');row.className='favourite-item';
  const info=document.createElement('div'),title=document.createElement('strong'),sub=document.createElement('small'),remove=document.createElement('button');
  title.textContent='Stop '+item.stop;info.append(title);
  const values=arrivalsData?.arrivalsByStop?.[item.stop]||[];
  if(values.length){
   const arrivals=document.createElement('div');arrivals.className='arrival-list';
   values.slice(0,6).forEach(bus=>{
    const line=document.createElement('p');line.className='arrival-item';
    const mins=Math.max(0,Math.round((bus.arrivalEpoch*1000-Date.now())/60000));
    line.textContent=(bus.route?'Route '+bus.route+' · ':'')+(bus.destination?bus.destination+' · ':'')+(mins===0?'Due':mins+' min');
    arrivals.append(line);
   });info.append(arrivals);
  }else{
   sub.textContent=arrivalsData?'No realtime departures currently listed for this stop.':'Realtime feed is temporarily unavailable; try again shortly.';
   info.append(sub);
  }
  remove.type='button';remove.textContent='REMOVE';remove.setAttribute('aria-label','Remove stop '+item.stop);
  remove.addEventListener('click',()=>{localStorage.setItem(KEY,JSON.stringify(read().filter(v=>v.stop!==item.stop)));render()});
  row.append(info,remove);list.append(row);
 });
}
async function search(){
 const stop=input.value.trim();
 if(!stop){message.textContent='Enter a bus stop number to continue.';input.focus();return}
 if(!/^\d{1,8}$/.test(stop)){message.textContent='Enter the numeric stop number printed on the stop sign.';return}
 button.disabled=true;message.textContent='Checking official NTA arrivals…';
 const ok=await loadFeed();
 const saved=read();if(!saved.some(v=>v.stop===stop)){saved.push({stop});localStorage.setItem(KEY,JSON.stringify(saved))}
 const values=arrivalsData?.arrivalsByStop?.[stop]||[];
 if(!ok)message.textContent='The official arrivals feed is unavailable right now. Please try again later.';
 else if(values.length)message.textContent='Found '+values.length+' realtime arrival update(s) for stop '+stop+'.';
 else message.textContent='No realtime arrivals are currently listed for stop '+stop+'. Check the stop number or try again shortly.';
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

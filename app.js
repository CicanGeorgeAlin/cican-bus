(() => {
const input=document.getElementById('stopInput'),button=document.getElementById('searchButton'),message=document.getElementById('searchMessage'),results=document.getElementById('searchResults'),list=document.getElementById('favourites'),count=document.getElementById('favouriteCount'),install=document.getElementById('installButton'),KEY='cican-bus-favourite-stops-v1';
let installPrompt=null, arrivalsData=null, selectedStop=null, selectedRoute=null, searchMode='stop';
let vehicleMap=null, vehicleLayer=null, stopLayer=null, userLocationLayer=null, liveVehicleFeed=null, liveTripFeed=null, renderedStopIndex=null, liveArrivalOverlay=new Map(), vehicleMarkers=new Map();
function initVehicleMap(){if(vehicleMap||!window.L)return;const node=document.getElementById('busMap');if(!node)return;vehicleMap=L.map(node,{zoomControl:true}).setView([53.3498,-6.2603],12);L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap contributors'}).addTo(vehicleMap);vehicleMap.options.renderer=L.canvas({padding:0.5});vehicleLayer=L.layerGroup().addTo(vehicleMap);stopLayer=L.layerGroup().addTo(vehicleMap);userLocationLayer=L.layerGroup().addTo(vehicleMap);addLocationControl();vehicleMap.on('moveend zoomend',()=>{renderedStopIndex=null;renderStopMarkers();if(liveVehicleFeed)renderVehicleMap(liveVehicleFeed)});setTimeout(()=>vehicleMap.invalidateSize(),250)}
function addLocationControl(){
 if(!vehicleMap||!window.L)return;
 const control=L.control({position:'topleft'});
 control.onAdd=()=>{
  const wrap=L.DomUtil.create('div','leaflet-bar cican-location-control');
  const button=L.DomUtil.create('button','',wrap);
  button.type='button';button.textContent='◎';button.title='Show my location';button.setAttribute('aria-label','Show my location');
  L.DomEvent.disableClickPropagation(wrap);L.DomEvent.disableScrollPropagation(wrap);
  button.addEventListener('click',()=>{
   if(!navigator.geolocation){const caption=document.getElementById('vehicleMapCaption');if(caption)caption.textContent='Location is not supported by this browser.';return;}
   button.disabled=true;button.textContent='…';
   navigator.geolocation.getCurrentPosition(position=>{
    const lat=position.coords.latitude,lon=position.coords.longitude,accuracy=Math.max(10,Math.min(Number(position.coords.accuracy)||50,2000));
    userLocationLayer.clearLayers();
    L.circle([lat,lon],{radius:accuracy,color:'#8ec5ff',weight:1,fillColor:'#2f8fff',fillOpacity:.12}).addTo(userLocationLayer);
    L.circleMarker([lat,lon],{radius:8,color:'#fff',weight:3,fillColor:'#258cff',fillOpacity:1}).bindPopup('Your current location · visible only on this device').addTo(userLocationLayer);
    vehicleMap.setView([lat,lon],Math.max(vehicleMap.getZoom(),16),{animate:true});
    const caption=document.getElementById('vehicleMapCaption');if(caption)caption.textContent='Your location is shown on this device only. Nearby official stops load as you zoom in.';
    button.disabled=false;button.textContent='◎';
   },error=>{
    const caption=document.getElementById('vehicleMapCaption');
    if(caption)caption.textContent=error.code===1?'Location permission was denied. Allow location access in your browser settings and try again.':'Your location could not be determined. Check GPS and try again.';
    button.disabled=false;button.textContent='◎';
   },{enableHighAccuracy:true,maximumAge:15000,timeout:12000});
  });
  return wrap;
 };
 control.addTo(vehicleMap);
}
function renderStopMarkers(){
 if(!vehicleMap||!stopLayer||!arrivalsData?.stopsByCode)return;
 const version=arrivalsData.fetchedAt;
 const zoom=vehicleMap.getZoom();
 if(zoom<11){if(renderedStopIndex!=="zoomed-out"){stopLayer.clearLayers();renderedStopIndex="zoomed-out";}const caption=document.getElementById('vehicleMapCaption');if(caption)caption.textContent='Zoom in to see nearby official Dublin Bus stops. This keeps the map responsive on mobile.';return;}
 const bounds=vehicleMap.getBounds();
 const seen=new Set(),visible=[];
 Object.values(arrivalsData.stopsByCode).forEach(stop=>{
  if(!stop||!stop.stopId||seen.has(stop.stopId))return;seen.add(stop.stopId);
  const lat=Number(stop.lat),lon=Number(stop.lon);
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||!lat||!lon||!bounds.contains([lat,lon]))return;
  visible.push(stop);
 });
 const signature=version+'|'+zoom+'|'+bounds.toBBoxString();
 if(renderedStopIndex===signature)return;
 stopLayer.clearLayers();
 // Render every stop in the current map area. Nearby points are grouped into
 // lightweight screen-space clusters so thousands of stops do not create
 // thousands of DOM/SVG nodes on mobile devices.
 const cellSize=zoom>=16?18:zoom>=14?26:zoom>=13?32:zoom>=12?38:46;
 const buckets=new Map();
 visible.forEach(stop=>{
  const point=vehicleMap.latLngToContainerPoint([Number(stop.lat),Number(stop.lon)]);
  const key=Math.floor(point.x/cellSize)+':'+Math.floor(point.y/cellSize);
  if(!buckets.has(key))buckets.set(key,[]);
  buckets.get(key).push(stop);
 });
 buckets.forEach(group=>{
  if(group.length===1){
   const stop=group[0],lat=Number(stop.lat),lon=Number(stop.lon);
   const marker=L.circleMarker([lat,lon],{radius:4,color:'#fff1a3',weight:1,fillColor:'#ffd400',fillOpacity:.9,renderer:vehicleMap.options.renderer});
   const safeName=String(stop.name||'Bus stop').replace(/[&<>"']/g,'');
   const code=String(stop.stopCode||stop.stopId).replace(/[&<>"']/g,'');
   marker.bindPopup('<strong>BUS STOP '+code+'</strong><br>'+safeName);
   stopLayer.addLayer(marker);
   return;
  }
  const lat=group.reduce((sum,s)=>sum+Number(s.lat),0)/group.length;
  const lon=group.reduce((sum,s)=>sum+Number(s.lon),0)/group.length;
  const icon=L.divIcon({className:'stop-cluster-shell',html:'<span class="stop-cluster-count">'+group.length+'</span>',iconSize:[30,30],iconAnchor:[15,15]});
  const cluster=L.marker([lat,lon],{icon,keyboard:true,title:group.length+' bus stops · zoom in to separate'});
  cluster.bindPopup('<strong>'+group.length+' OFFICIAL BUS STOPS</strong><br>Zoom in to see individual stops.');
  cluster.on('click',()=>vehicleMap.setView([lat,lon],Math.min(vehicleMap.getZoom()+2,18),{animate:true}));
  stopLayer.addLayer(cluster);
 });
 renderedStopIndex=signature;
 const caption=document.getElementById('vehicleMapCaption');
 if(caption)caption.textContent=visible.length+' official stops in this map area'+(visible.length>350?' · zoom in further to see all nearby stops':'')+'. Zoom in to reveal stops; pan the map to load the next area.';
}
function vehicleEntries(payload){const entities=payload?.data?.entity||[];const now=Math.floor(Date.now()/1000);const allowedRoutes=new Set(arrivalsData?.dublinBusRouteIds||[]);if(!allowedRoutes.size)return[];return entities.map(e=>({entity:e,vehicle:e.vehicle||e.vehicle_position||e.vehiclePosition})).filter(x=>x.vehicle&&x.vehicle.position&&Number.isFinite(Number(x.vehicle.position.latitude))&&Number.isFinite(Number(x.vehicle.position.longitude))).map(({entity,vehicle:v})=>({id:v.vehicle?.id||v.vehicle?.label||v.vehicle?.license_plate||v.trip?.trip_id||entity.id||'Unknown vehicle',route:v.trip?.route_id||v.trip?.routeId||'',routeId:String(v.trip?.route_id||v.trip?.routeId||''),lat:Number(v.position.latitude),lon:Number(v.position.longitude),bearing:Number(v.position.bearing),speed:Number(v.position.speed),timestamp:Number(v.timestamp)||0})).filter(v=>allowedRoutes.has(v.routeId)&&v.lat>=-90&&v.lat<=90&&v.lon>=-180&&v.lon<=180&&v.timestamp>0&&now-v.timestamp<=300&&now-v.timestamp>=-60);}
function renderVehicleMap(payload){
 initVehicleMap();if(!vehicleMap||!vehicleLayer)return;renderStopMarkers();
 const bounds=vehicleMap.getBounds(),vehicles=vehicleEntries(payload),seen=new Set();let shown=0;
 vehicles.forEach(v=>{
  const id=String(v.id||'').trim();if(!id)return;
  if(!bounds.contains([v.lat,v.lon])||shown>=120)return;
  seen.add(id);shown++;
  const bearing=Number.isFinite(v.bearing)?v.bearing:0;
  let marker=vehicleMarkers.get(id);
  if(marker){
   const old=marker.getLatLng();
   if(Math.abs(old.lat-v.lat)>0.00001||Math.abs(old.lng-v.lon)>0.00001)marker.setLatLng([v.lat,v.lon]);
   if(marker._cicanBearing!==bearing){
    const icon=L.divIcon({className:'vehicle-icon-shell',html:'<span class="vehicle-marker" style="transform:rotate('+bearing+'deg)" aria-hidden="true">▲</span>',iconSize:[28,28],iconAnchor:[14,14]});
    marker.setIcon(icon);marker._cicanBearing=bearing;
   }
  }else{
   const icon=L.divIcon({className:'vehicle-icon-shell',html:'<span class="vehicle-marker" style="transform:rotate('+bearing+'deg)" aria-hidden="true">▲</span>',iconSize:[28,28],iconAnchor:[14,14]});
   marker=L.marker([v.lat,v.lon],{icon});marker._cicanBearing=bearing;vehicleMarkers.set(id,marker);vehicleLayer.addLayer(marker);
  }
  if(!marker._cicanPopup){
   const safe=(value)=>String(value??'').replace(/[&<>"']/g,'');
   const reported=new Date(v.timestamp*1000).toLocaleTimeString('en-IE',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
   marker.bindPopup('<strong>BUS '+safe(v.id)+'</strong><br>Route: '+safe(v.route)+'<br>GPS reported: '+reported);
   marker._cicanPopup=true;
  }
 });
 vehicleMarkers.forEach((marker,id)=>{if(!seen.has(id)){vehicleLayer.removeLayer(marker);vehicleMarkers.delete(id);}});
 const status=document.getElementById('vehicleFeedStatus'),caption=document.getElementById('vehicleMapCaption');
 if(!arrivalsData?.dublinBusRouteIds?.length){if(status)status.textContent='VERIFYING ROUTES';if(caption)caption.textContent='Waiting for the refreshed official stop index to verify Dublin Bus route IDs. Unverified vehicles are hidden.';return;}
 if(status)status.textContent=shown+' VEHICLES IN VIEW';
 if(caption)caption.textContent=vehicles.length?('Yellow dots: official stops. Triangles: verified Dublin Bus GPS positions. Showing '+shown+' vehicles in this map area; up to 120 are drawn at once to protect mobile performance. GPS snapshot: '+new Date(payload.fetchedAt).toLocaleTimeString('en-IE',{hour:'2-digit',minute:'2-digit',second:'2-digit'})+'.'):'Yellow dots show official stops. No recent verified Dublin Bus GPS positions are currently available; no locations are guessed.';
}
function rebuildLiveArrivalOverlay(){
 liveArrivalOverlay=new Map();const fetched=Date.parse(liveTripFeed?.fetchedAt||'');
 if(!Number.isFinite(fetched)||Date.now()-fetched>150000||Date.now()<fetched-60000)return;
 const entities=liveTripFeed?.data?.entity||[];
 const baseByTripStop=new Map();
 Object.values(arrivalsData?.arrivalsByStop||{}).forEach(items=>(items||[]).forEach(item=>{
  const key=String(item.tripId||'')+'|'+String(item.stopId||'');if(item.tripId&&item.stopId&&!baseByTripStop.has(key))baseByTripStop.set(key,item);
 }));
 entities.forEach(entity=>{
  const update=entity.trip_update||entity.tripUpdate||{};const trip=update.trip||{};
  const tripId=String(trip.trip_id||trip.tripId||'');if(!tripId)return;
  const updates=update.stop_time_update||update.stopTimeUpdate||[];
  updates.forEach(stopUpdate=>{
   const stopId=String(stopUpdate.stop_id||stopUpdate.stopId||'');if(!stopId)return;
   const base=baseByTripStop.get(tripId+'|'+stopId);if(!base)return;
   const arrival=stopUpdate.arrival||{},departure=stopUpdate.departure||{};
   const absolute=arrival.time??departure.time;let epoch=Number(absolute);
   if(!Number.isFinite(epoch)||epoch<=0){
    const delay=arrival.delay??departure.delay;
    if(delay===undefined||delay===null||!Number.isFinite(Number(delay)))return;
    const previousDelay=Number(base.delaySeconds)||0;epoch=Number(base.arrivalEpoch)+(Number(delay)-previousDelay);
   }
   if(epoch<Date.now()/1000-60||epoch>Date.now()/1000+4*3600)return;
   liveArrivalOverlay.set(tripId+'|'+stopId,{arrivalEpoch:epoch,delaySeconds:(arrival.delay??departure.delay??base.delaySeconds),live:true});
  });
 });
}
function arrivalWithLiveUpdate(item){const live=liveArrivalOverlay.get(String(item.tripId||'')+'|'+String(item.stopId||''));return live?{...item,...live}:item;}
async function loadSecureGateway(){const base=String(window.CICAN_BUS_API_BASE||'').replace(/\/$/,'');const status=document.getElementById('vehicleFeedStatus');if(!base){if(status)status.textContent='SETUP REQUIRED';return false;}try{const [vehicles,tripUpdates]=await Promise.all([fetch(base+'/api/vehicles',{cache:'no-store'}),fetch(base+'/api/trip-updates',{cache:'no-store'})]);if(!vehicles.ok||!tripUpdates.ok)throw new Error('Gateway HTTP '+vehicles.status+'/'+tripUpdates.status);liveVehicleFeed=await vehicles.json();liveTripFeed=await tripUpdates.json();rebuildLiveArrivalOverlay();renderVehicleMap(liveVehicleFeed);return true;}catch(error){if(status)status.textContent='FEED ERROR';const caption=document.getElementById('vehicleMapCaption');if(caption)caption.textContent='The secure NTA connection could not be reached. Check Worker deployment and API configuration.';console.warn('CICAN BUS secure gateway:',error);return false;}}

function read(){try{const x=JSON.parse(localStorage.getItem(KEY)||'[]');return Array.isArray(x)?x.filter(v=>v&&typeof v.stop==='string'):[]}catch{return[]}}
function feedIsFresh(){if(!arrivalsData?.fetchedAt)return false;const age=Date.now()-Date.parse(arrivalsData.fetchedAt);return Number.isFinite(age)&&age>=0&&age<7*60*1000}
function fmtTime(epoch){return new Intl.DateTimeFormat('en-IE',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Europe/Dublin'}).format(new Date(epoch*1000))}
function countdown(epoch){const seconds=Math.ceil(epoch-Date.now()/1000);if(seconds<=0)return 'DUE';if(seconds<60)return '00:'+String(seconds).padStart(2,'0');const mins=Math.ceil(seconds/60);return mins===1?'1 MIN':mins+' MIN' }
function updateStationClock(){const now=new Date();const clock=document.getElementById('stationClock'),date=document.getElementById('stationDate');if(clock)clock.textContent=new Intl.DateTimeFormat('en-IE',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false,timeZone:'Europe/Dublin'}).format(now);if(date)date.textContent=new Intl.DateTimeFormat('en-IE',{weekday:'short',day:'2-digit',month:'short',year:'numeric',timeZone:'Europe/Dublin'}).format(now).toUpperCase()+' · DUBLIN';}
function updateBoardFeedStatus(){const badge=document.getElementById('boardFeedStatus');if(!badge)return;const stamp=arrivalsData?.fetchedAt?Date.parse(arrivalsData.fetchedAt):NaN;const age=Number.isFinite(stamp)?Math.max(0,Math.floor((Date.now()-stamp)/60000)):null;const fresh=feedIsFresh();badge.textContent=age===null?'FEED UNAVAILABLE':age===0?'UPDATED JUST NOW':'UPDATED '+age+' MIN AGO';badge.classList.toggle('feed-delayed',!fresh||age>=5);}
async function loadFeed(){try{const response=await fetch('./data/arrivals.json?ts='+Date.now(),{cache:'no-store'});if(!response.ok)throw new Error('HTTP '+response.status);const data=await response.json();if(!data?.arrivalsByStop||!data?.stopsByCode||!data?.fetchedAt)throw new Error('Arrival index incomplete');arrivalsData=data;updateBoardFeedStatus();return true}catch(error){arrivalsData=null;updateBoardFeedStatus();console.warn('CICAN BUS feed',error);return false}}
function stopInfo(code){return arrivalsData?.stopsByCode?.[code]||null}
function makeArrivalCard(values){
 const wrap=document.createElement('div');wrap.className='arrival-list';
 values.slice(0,8).forEach(bus=>{
  const card=document.createElement('article');card.className='arrival-card';
  const main=document.createElement('div');main.className='arrival-main';
  const route=document.createElement('strong');route.className='arrival-route';route.textContent=bus.route?'Route '+bus.route:'Bus';
  const dest=document.createElement('span');dest.className='arrival-destination';dest.textContent=bus.destination||'Destination unavailable';
  const operator=document.createElement('small');operator.className='arrival-operator';operator.textContent=bus.operator||'Operator information unavailable';
  const clock=document.createElement('strong');clock.className='arrival-time';clock.textContent=fmtTime(bus.arrivalEpoch);
  clock.setAttribute('aria-label','Expected arrival at '+fmtTime(bus.arrivalEpoch));
  const status=document.createElement('small');status.className='arrival-status';status.textContent=countdown(bus.arrivalEpoch);status.dataset.arrivalEpoch=String(bus.arrivalEpoch);
  main.append(route,dest,operator);card.append(main,clock,status);wrap.append(card);
 });return wrap
}
function showResults(stop,known,values){
 results.replaceChildren();results.hidden=false;
 const heading=document.createElement('div');heading.className='results-heading';
 const title=document.createElement('strong');title.textContent='STOP '+stop+' · '+known.name;
 const fetched=Date.parse(arrivalsData.fetchedAt);
 const age=Math.max(0,Math.floor((Date.now()-fetched)/60000));
 const stamp=document.createElement('small');stamp.textContent='NTA UPDATE '+fmtTime(fetched/1000)+' · '+(age===0?'JUST NOW':age+' MIN AGO')+(liveArrivalOverlay.size?' · '+liveArrivalOverlay.size+' LIVE PREDICTION UPDATES':'');
 heading.append(title,stamp);results.append(heading);
 if(values.length){const note=document.createElement('p');note.className='arrival-label';note.textContent='EXPECTED ARRIVAL · IRISH LOCAL TIME';results.append(note,makeArrivalCard(values))}
 else{
  const all=arrivalsData?.arrivalsByStop?.[stop]||[];
  const past=all.filter(v=>Number(v.arrivalEpoch)<=Date.now()/1000).sort((a,b)=>b.arrivalEpoch-a.arrivalEpoch)[0];
  const none=document.createElement('p');none.className='no-arrivals';
  if(past) none.textContent='The last recorded bus was due at '+fmtTime(past.arrivalEpoch)+', and that prediction has passed. '+(age>=5?'The NTA snapshot is '+age+' minutes old. Waiting for the next feed refresh.':'There are no later live predictions for this stop yet.');
  else none.textContent='No live buses are currently listed for this stop. Check again shortly.';
  results.append(none);
 }
}
function getValues(stop){return (arrivalsData?.arrivalsByStop?.[stop]||[]).map(arrivalWithLiveUpdate).filter(v=>Number(v.arrivalEpoch)>Date.now()/1000).sort((a,b)=>a.arrivalEpoch-b.arrivalEpoch)}
function render(){
 const saved=read();count.textContent=saved.length+' SAVED';
 if(!saved.length){list.className='empty-state';list.innerHTML='<span class="empty-icon" aria-hidden="true">＋</span><p>Your favourite stops will appear here.</p><small>Save a stop for quicker access next time.</small>';return}
 list.className='favourite-list';list.replaceChildren();
 saved.forEach(item=>{
  const row=document.createElement('div');row.className='favourite-item';
  const info=document.createElement('div'),title=document.createElement('strong'),remove=document.createElement('button');
  const known=stopInfo(item.stop);title.textContent=known?'Stop '+item.stop+' · '+known.name:'Stop '+item.stop;info.append(title);
  const values=getValues(item.stop);
  if(values.length&&feedIsFresh())info.append(makeArrivalCard(values.slice(0,4)));
  else{const sub=document.createElement('small');sub.textContent=!feedIsFresh()?'Live data is temporarily out of date.':'No upcoming live departures currently listed.';info.append(sub)}
  remove.type='button';remove.textContent='REMOVE';remove.addEventListener('click',()=>{localStorage.setItem(KEY,JSON.stringify(read().filter(v=>v.stop!==item.stop)));render()});
  row.append(info,remove);list.append(row);
 });
}
function routeValues(route){
 const seen=new Set(),values=[];
 const uniqueStops=[],seenStops=new Set();Object.values(arrivalsData?.stopsByCode||{}).forEach(stop=>{if(stop?.stopId&&!seenStops.has(stop.stopId)){seenStops.add(stop.stopId);uniqueStops.push(stop)}});
 uniqueStops.forEach(stop=>(arrivalsData?.arrivalsByStop?.[stop.stopId]||[]).map(arrivalWithLiveUpdate).forEach(bus=>{
  if(String(bus.route||'').trim().toUpperCase()!==route||Number(bus.arrivalEpoch)<=Date.now()/1000)return;
  const key=bus.tripId+'|'+bus.stopId+'|'+bus.arrivalEpoch;if(seen.has(key))return;seen.add(key);
  values.push({...bus,stopNumber:stop.stopCode||stop.stopId,stopName:stop.name||bus.stopName||'Stop'});
 }));
 return values.sort((a,b)=>a.arrivalEpoch-b.arrivalEpoch);
}
function showRouteResults(route,values){
 results.replaceChildren();results.hidden=false;const heading=document.createElement('div');heading.className='results-heading';
 const title=document.createElement('strong');title.textContent='ROUTE '+route;const stamp=document.createElement('small');
 stamp.textContent=(values.length?values.length+' UPCOMING STOP PREDICTIONS · ':'')+'NTA UPDATE '+fmtTime(Date.parse(arrivalsData.fetchedAt)/1000)+(liveArrivalOverlay.size?' · '+liveArrivalOverlay.size+' LIVE UPDATES':'');heading.append(title,stamp);results.append(heading);
 if(!values.length){const none=document.createElement('p');none.className='no-arrivals';none.textContent='No upcoming live predictions for route '+route+' are currently listed. Try again after the next NTA update.';results.append(none);return;}
 const label=document.createElement('p');label.className='arrival-label';label.textContent='NEXT PREDICTED DEPARTURES BY STOP · IRISH LOCAL TIME';results.append(label);
 const wrap=document.createElement('div');wrap.className='arrival-list';values.slice(0,20).forEach(bus=>{
  const card=document.createElement('article');card.className='arrival-card route-result-card';const main=document.createElement('div');main.className='arrival-main';
  const stop=document.createElement('strong');stop.className='arrival-route';stop.textContent='STOP '+bus.stopNumber;
  const name=document.createElement('span');name.className='arrival-destination';name.textContent=bus.stopName;
  const dest=document.createElement('small');dest.className='arrival-operator';dest.textContent=bus.destination||'Destination unavailable';
  const time=document.createElement('strong');time.className='arrival-time';time.textContent=fmtTime(bus.arrivalEpoch);
  const cd=document.createElement('small');cd.className='arrival-status';cd.textContent=countdown(bus.arrivalEpoch);cd.dataset.arrivalEpoch=String(bus.arrivalEpoch);main.append(stop,name,dest);card.append(main,time,cd);wrap.append(card);
 });results.append(wrap);
}
async function search(){
 const term=input.value.trim();if(!term){message.textContent=searchMode==='stop'?'Enter a bus stop number to continue.':'Enter a route number, for example 15A.';input.focus();return}
 if(searchMode==='stop'&&!/^\d{1,12}$/.test(term)){message.textContent='Enter the numeric stop number printed on the stop sign.';return}
 if(searchMode==='route'&&!/^[A-Za-z0-9]{1,6}$/.test(term)){message.textContent='Enter a route such as 7, 15A or 41.';return}
 button.disabled=true;results.hidden=true;message.textContent='Loading official NTA arrival times…';
 const ok=await loadFeed();if(!ok){message.textContent='Could not load NTA data. Please try again shortly.';button.disabled=false;return}
 if(!feedIsFresh()){message.textContent='NTA data is older than seven minutes. Arrival times are hidden until a fresh update is published.';button.disabled=false;return}
 if(searchMode==='route'){const route=term.toUpperCase();selectedStop=null;selectedRoute=route;message.textContent='';showRouteResults(route,routeValues(route));button.disabled=false;return}
 const stop=term,known=stopInfo(stop);if(!known){message.textContent='Stop '+stop+' was not found in the official NTA directory.';button.disabled=false;return}
 selectedStop=stop;selectedRoute=null;const saved=read();if(!saved.some(v=>v.stop===stop)){saved.push({stop});localStorage.setItem(KEY,JSON.stringify(saved))}
 message.textContent='';showResults(stop,known,getValues(stop));render();button.disabled=false;
}
function setSearchMode(mode){searchMode=mode;const isStop=mode==='stop';document.getElementById('stopMode').classList.toggle('active',isStop);document.getElementById('routeMode').classList.toggle('active',!isStop);document.getElementById('stopMode').setAttribute('aria-pressed',String(isStop));document.getElementById('routeMode').setAttribute('aria-pressed',String(!isStop));input.inputMode=isStop?'numeric':'text';input.placeholder=isStop?'Enter stop number':'Enter route, e.g. 15A';document.getElementById('searchHelp').textContent=isStop?'Enter the stop number shown on the bus-stop sign.':'Search a Dublin Bus route to see its upcoming predicted stops.';message.textContent='';results.hidden=true;selectedStop=null;selectedRoute=null;input.value='';input.focus();}
document.getElementById('stopMode').addEventListener('click',()=>setSearchMode('stop'));
document.getElementById('routeMode').addEventListener('click',()=>setSearchMode('route'));
button.addEventListener('click',search);input.addEventListener('keydown',e=>{if(e.key==='Enter')search()});
document.getElementById('stopsNav').addEventListener('click',()=>{document.getElementById('stop-heading').scrollIntoView({behavior:'smooth',block:'center'});input.focus({preventScroll:true})});
document.getElementById('savedNav').addEventListener('click',()=>list.scrollIntoView({behavior:'smooth',block:'center'}));
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;install.hidden=false});
install.addEventListener('click',async()=>{if(!installPrompt)return;installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;install.hidden=true});
if('serviceWorker'in navigator&&location.protocol.startsWith('http'))addEventListener('load',()=>navigator.serviceWorker.register('./service-worker.js').catch(e=>console.warn(e)));
loadFeed().then(()=>{updateBoardFeedStatus();render();renderStopMarkers()});render();initVehicleMap();renderStopMarkers();loadSecureGateway();updateStationClock();setInterval(updateStationClock,15000);
// Refresh the published NTA snapshot regularly; update the countdown locally every second.
setInterval(async()=>{if(document.visibilityState!=='visible')return;await loadFeed();updateBoardFeedStatus();if(selectedStop){const known=stopInfo(selectedStop);if(known&&feedIsFresh())showResults(selectedStop,known,getValues(selectedStop));else if(!feedIsFresh()){results.replaceChildren();results.hidden=false;const p=document.createElement('p');p.className='no-arrivals';p.textContent='Waiting for a fresh NTA update before showing arrival predictions.';results.append(p)}}else if(selectedRoute&&feedIsFresh())showRouteResults(selectedRoute,routeValues(selectedRoute));renderStopMarkers();render()},60000);
let gatewayBusy=false;setInterval(async()=>{if(document.visibilityState!=='visible'||gatewayBusy)return;gatewayBusy=true;try{await loadSecureGateway()}finally{gatewayBusy=false}},30000);
setInterval(()=>{if(document.visibilityState!=='visible'||results.hidden)return;document.querySelectorAll('.arrival-status[data-arrival-epoch]').forEach(node=>{node.textContent=countdown(Number(node.dataset.arrivalEpoch))})},15000);
})();

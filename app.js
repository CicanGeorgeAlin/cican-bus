(() => {
const input=document.getElementById('stopInput'),button=document.getElementById('searchButton'),message=document.getElementById('searchMessage'),results=document.getElementById('searchResults'),list=document.getElementById('favourites'),count=document.getElementById('favouriteCount'),install=document.getElementById('installButton'),KEY='cican-bus-favourite-stops-v1';
const bootStatus=document.getElementById('boardFeedStatus'),bootVehicle=document.getElementById('vehicleFeedStatus'),bootStats=document.getElementById('busCityStats');if(bootStatus)bootStatus.textContent='APP STARTED · CHECKING';if(bootVehicle)bootVehicle.textContent='CHECKING GPS';if(bootStats)bootStats.textContent='LOADING OFFICIAL STOPS';window.addEventListener('error',event=>{const message='APP ERROR: '+String(event.message||'JavaScript error').slice(0,100);if(bootStatus)bootStatus.textContent='APP ERROR';if(bootVehicle)bootVehicle.textContent='APP ERROR';if(bootStats)bootStats.textContent='APP ERROR';const caption=document.getElementById('vehicleMapCaption');if(caption)caption.textContent=message;});window.addEventListener('unhandledrejection',event=>{const message='APP REQUEST ERROR: '+String(event.reason?.message||event.reason||'Unknown error').slice(0,100);if(bootStatus)bootStatus.textContent='REQUEST ERROR';const caption=document.getElementById('vehicleMapCaption');if(caption)caption.textContent=message;});
let installPrompt=null, arrivalsData=null, timetableData=null, timetablePromise=null, timetableChunkCache=new Map(), selectedStop=null, selectedRoute=null, searchMode='stop';
function fetchWithTimeout(url,options={},timeoutMs=10000){const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeoutMs);return fetch(url,{...options,signal:controller.signal}).finally(()=>clearTimeout(timer));}
let vehicleMap=null, vehicleLayer=null, stopLayer=null, userLocationLayer=null, liveVehicleFeed=null, liveTripFeed=null, renderedStopIndex=null, liveArrivalOverlay=new Map(), vehicleMarkers=new Map(), inferredVehicleSpeeds=new Map();
function stopFeatureCollection(){const seen=new Set(),features=[];Object.values(arrivalsData?.stopsByCode||{}).forEach(stop=>{if(!stop?.stopId||seen.has(String(stop.stopId)))return;seen.add(String(stop.stopId));const lat=Number(stop.lat),lon=Number(stop.lon);if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat<51.2||lat>55.8||lon<-11.2||lon>-5.2)return;features.push({type:'Feature',geometry:{type:'Point',coordinates:[lon,lat]},properties:{stopId:String(stop.stopId),stopCode:String(stop.stopCode||stop.stopId),name:String(stop.name||'Bus stop')}});});return{type:'FeatureCollection',features};}
async function openMapStop(properties){
 const code=String(properties?.stopCode||'').trim(),known=stopInfo(code);if(!known)return;
 selectedStop=code;selectedRoute=null;input.value=code;searchMode='stop';
 document.getElementById('stopMode').classList.add('active');document.getElementById('routeMode').classList.remove('active');
 document.getElementById('stopMode').setAttribute('aria-pressed','true');document.getElementById('routeMode').setAttribute('aria-pressed','false');
 message.textContent='';results.hidden=false;results.replaceChildren();
 const loading=document.createElement('p');loading.className='no-arrivals';loading.textContent='Checking the latest official Dublin Bus arrivals…';results.append(loading);
 const saved=read();if(!saved.some(v=>v.stop===code)){saved.push({stop:code});localStorage.setItem(KEY,JSON.stringify(saved));}
 // A map tap must refresh the published NTA snapshot before presenting departures.
 const ok=await loadFeed();
 if(selectedStop!==code)return;
 if(!ok){results.replaceChildren();const p=document.createElement('p');p.className='no-arrivals';p.textContent='Arrival information is temporarily unavailable. Please try this stop again shortly.';results.append(p);render();return;}
 if(!feedIsFresh()){results.replaceChildren();const p=document.createElement('p');p.className='no-arrivals';p.textContent='The official NTA timetable feed is delayed. We will not present an old arrival as live. Please try again shortly.';results.append(p);render();return;}
 await loadTimetable(code);
 const refreshed=stopInfo(code);
 if(!refreshed){results.replaceChildren();const p=document.createElement('p');p.className='no-arrivals';p.textContent='This stop is not present in the latest official stop directory.';results.append(p);render();return;}
 showResults(code,refreshed,getValues(code));render();
}
function initVehicleMap(){if(vehicleMap)return;if(!window.maplibregl){const status=document.getElementById('vehicleFeedStatus');if(status)status.textContent='MAP LIBRARY UNAVAILABLE';const caption=document.getElementById('vehicleMapCaption');if(caption)caption.textContent='The map library did not load. Refresh the page when your connection is available.';return;}const node=document.getElementById('busMap');if(!node)return;vehicleMap=new maplibregl.Map({container:'busMap',style:'https://tiles.openfreemap.org/styles/liberty',center:[-6.2594,53.3477],zoom:12,minZoom:9,maxZoom:19,attributionControl:false,renderWorldCopies:false,dragRotate:false,touchPitch:false,pitchWithRotate:false,cooperativeGestures:false,fadeDuration:0,antialias:false,trackResize:true});vehicleMap.addControl(new maplibregl.NavigationControl({showCompass:false,visualizePitch:false}),'top-right');vehicleMap.addControl(new maplibregl.AttributionControl({compact:true}),'bottom-left');vehicleMap.on('load',()=>{vehicleMap.addSource('cican-bus-stops',{type:'geojson',data:stopFeatureCollection(),cluster:true,clusterMaxZoom:16,clusterRadius:38});vehicleMap.addLayer({id:'cican-stop-clusters',type:'circle',source:'cican-bus-stops',filter:['has','point_count'],paint:{'circle-color':'#111713','circle-radius':['step',['get','point_count'],18,10,22,30,26,75,30],'circle-stroke-color':'#ffd400','circle-stroke-width':2,'circle-opacity':.98}});vehicleMap.addLayer({id:'cican-stop-cluster-count',type:'symbol',source:'cican-bus-stops',filter:['has','point_count'],layout:{'text-field':['to-string',['get','point_count']],'text-font':['Open Sans Bold','Arial Unicode MS Bold'],'text-size':12},paint:{'text-color':'#ffd400'}});vehicleMap.addLayer({id:'cican-stop-points',type:'circle',source:'cican-bus-stops',filter:['!',['has','point_count']],paint:{'circle-radius':['interpolate',['linear'],['zoom'],9,3.5,14,5,17,7],'circle-color':'#ffd400','circle-stroke-color':'#111713','circle-stroke-width':2,'circle-opacity':1}});vehicleMap.addSource('cican-live-buses',{type:'geojson',data:{type:'FeatureCollection',features:[]}});vehicleMap.addLayer({id:'cican-bus-dots',type:'circle',source:'cican-live-buses',paint:{'circle-radius':8,'circle-color':'#00c853','circle-stroke-color':'#eafff0','circle-stroke-width':2}});vehicleMap.addLayer({id:'cican-bus-direction',type:'symbol',source:'cican-live-buses',layout:{'text-field':'▲','text-font':['Open Sans Bold','Arial Unicode MS Bold'],'text-size':17,'text-rotate':['get','bearing'],'text-rotation-alignment':'map','text-allow-overlap':true},paint:{'text-color':'#00e676','text-halo-color':'#07140b','text-halo-width':1.5}});vehicleMap.addSource('cican-user-location',{type:'geojson',data:{type:'FeatureCollection',features:[]}});vehicleMap.addLayer({id:'cican-user-accuracy',type:'circle',source:'cican-user-location',filter:['==',['get','kind'],'accuracy'],paint:{'circle-radius':18,'circle-color':'#258cff','circle-opacity':.12,'circle-stroke-color':'#8ec5ff','circle-stroke-width':1}});vehicleMap.addLayer({id:'cican-user-dot',type:'circle',source:'cican-user-location',filter:['==',['get','kind'],'position'],paint:{'circle-radius':7,'circle-color':'#258cff','circle-stroke-color':'#fff','circle-stroke-width':2}});vehicleMap.on('click','cican-stop-clusters',e=>{const f=vehicleMap.queryRenderedFeatures(e.point,{layers:['cican-stop-clusters']})[0];if(!f)return;vehicleMap.getSource('cican-bus-stops').getClusterExpansionZoom(f.properties.cluster_id,(err,zoom)=>{if(!err)vehicleMap.easeTo({center:f.geometry.coordinates,zoom:Math.min(zoom,18),duration:450});});});vehicleMap.on('click','cican-stop-points',e=>{const f=vehicleMap.queryRenderedFeatures(e.point,{layers:['cican-stop-points']})[0];if(f)openMapStop(f.properties);});vehicleMap.on('click','cican-bus-dots',showBusPopup);vehicleMap.on('click','cican-bus-direction',showBusPopup);['cican-stop-clusters','cican-stop-points','cican-bus-dots','cican-bus-direction'].forEach(layer=>{vehicleMap.on('mouseenter',layer,()=>vehicleMap.getCanvas().style.cursor='pointer');vehicleMap.on('mouseleave',layer,()=>vehicleMap.getCanvas().style.cursor='');});vehicleMap.on('moveend',()=>{if(liveVehicleFeed)renderVehicleMap(liveVehicleFeed);});if(arrivalsData)renderStopMarkers();if(liveVehicleFeed)renderVehicleMap(liveVehicleFeed);const caption=document.getElementById('vehicleMapCaption');if(caption)caption.textContent='Tap a yellow stop to see its timetable. Tap a bus to inspect its route and GPS report.';});vehicleMap.on('error',e=>{console.warn('CICAN BUS map:',e.error||e);const caption=document.getElementById('vehicleMapCaption');if(caption&&!vehicleMap?.isStyleLoaded())caption.textContent='Map tiles are not responding. Check your connection; live data diagnostics continue separately.';});}
function showBusPopup(event){const feature=vehicleMap.queryRenderedFeatures(event.point,{layers:['cican-bus-dots','cican-bus-direction']})[0];if(!feature)return;const p=feature.properties||{},safe=v=>String(v??'').replace(/[&<>"']/g,'');const stamp=Number(p.timestamp)>0?new Date(Number(p.timestamp)*1000).toLocaleTimeString('en-IE',{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'Unavailable';new maplibregl.Popup({closeButton:true,closeOnClick:true,offset:14}).setLngLat(feature.geometry.coordinates).setHTML('<strong>BUS '+safe(p.id)+'</strong><br>Route: '+safe(p.route)+'<br>GPS reported: '+stamp).addTo(vehicleMap);}
function addLocationControl(){const button=document.getElementById('locateBusButton');if(!button||button.dataset.bound)return;button.dataset.bound='1';button.addEventListener('click',()=>{if(!navigator.geolocation){const caption=document.getElementById('vehicleMapCaption');if(caption)caption.textContent='Location is not supported by this browser.';return;}button.disabled=true;button.textContent='…';navigator.geolocation.getCurrentPosition(position=>{const lat=position.coords.latitude,lon=position.coords.longitude,accuracy=Math.max(10,Math.min(Number(position.coords.accuracy)||50,2000));const apply=()=>{const source=vehicleMap?.getSource('cican-user-location');if(source)source.setData({type:'FeatureCollection',features:[{type:'Feature',geometry:{type:'Point',coordinates:[lon,lat]},properties:{kind:'position'}},{type:'Feature',geometry:{type:'Point',coordinates:[lon,lat]},properties:{kind:'accuracy',accuracy}}]});if(vehicleMap)vehicleMap.easeTo({center:[lon,lat],zoom:Math.max(vehicleMap.getZoom(),16),duration:550});};if(vehicleMap?.isStyleLoaded())apply();else if(vehicleMap)vehicleMap.once('load',apply);button.disabled=false;button.textContent='◎';},error=>{const caption=document.getElementById('vehicleMapCaption');if(caption)caption.textContent=error.code===1?'Location permission was denied. Allow location access in browser settings and try again.':'Your location could not be determined. Check GPS and try again.';button.disabled=false;button.textContent='◎';},{enableHighAccuracy:true,maximumAge:15000,timeout:12000});});}
function renderStopMarkers(){if(!vehicleMap||!arrivalsData?.stopsByCode||!vehicleMap.isStyleLoaded())return;const version=arrivalsData.fetchedAt||'initial';if(renderedStopIndex===version)return;const source=vehicleMap.getSource('cican-bus-stops');if(source){source.setData(stopFeatureCollection());renderedStopIndex=version;}const caption=document.getElementById('vehicleMapCaption');if(caption)caption.textContent=Object.keys(arrivalsData.stopsByCode).length.toLocaleString('en-IE')+' official Dublin Bus stops mapped. Tap a stop for its timetable; clusters separate as you zoom in.';}
function vehicleEntries(payload){const now=Math.floor(Date.now()/1000),fetched=Date.parse(payload?.fetchedAt||'');if(!Number.isFinite(fetched)||Date.now()-fetched>7*60*1000||fetched>Date.now()+60000)return[];const allowedRoutes=new Set(arrivalsData?.dublinBusRouteIds||[]);if(!allowedRoutes.size)return[];return (Array.isArray(payload?.vehicles)?payload.vehicles:[]).filter(v=>v&&allowedRoutes.has(String(v.routeId||''))).map(v=>({id:String(v.id||''),route:String(v.route||v.routeId||''),routeId:String(v.routeId||''),lat:Number(v.lat),lon:Number(v.lon),bearing:Number(v.bearing),speed:v.speed!==null&&v.speed!==undefined&&v.speed!==''&&Number.isFinite(Number(v.speed))?Number(v.speed):(inferredVehicleSpeeds.get(String(v.id||''))??null),timestamp:Number(v.timestamp)||0})).filter(v=>v.id&&Number.isFinite(v.lat)&&Number.isFinite(v.lon)&&v.lat>=51.2&&v.lat<=55.8&&v.lon>=-11.2&&v.lon<=-5.2&&v.timestamp>0&&now-v.timestamp<=300&&now-v.timestamp>=-60);}
function renderVehicleMap(payload){initVehicleMap();if(!vehicleMap||!vehicleMap.isStyleLoaded())return;const vehicles=vehicleEntries(payload),center=vehicleMap.getCenter(),bounds=vehicleMap.getBounds();const inView=vehicles.filter(v=>bounds.contains([v.lon,v.lat])).map(v=>({v,distance:Math.hypot((v.lon-center.lng)*Math.cos(center.lat*Math.PI/180),v.lat-center.lat)}));inView.sort((a,b)=>a.distance-b.distance);const visible=inView.slice(0,250);const features=visible.map(({v})=>({type:'Feature',geometry:{type:'Point',coordinates:[v.lon,v.lat]},properties:{id:v.id,route:v.route,bearing:Number.isFinite(v.bearing)&&v.bearing>=0&&v.bearing<=360?v.bearing:0,timestamp:v.timestamp,speed:Number.isFinite(v.speed)?v.speed:0}}));const source=vehicleMap.getSource('cican-live-buses');if(source)source.setData({type:'FeatureCollection',features});const moving=vehicles.filter(v=>Number.isFinite(v.speed)&&v.speed>0.5).length;const speedKnown=vehicles.filter(v=>Number.isFinite(v.speed)).length;const status=document.getElementById('vehicleFeedStatus'),caption=document.getElementById('vehicleMapCaption');if(status)status.textContent=vehicles.length.toLocaleString('en-IE')+' BUSES LOCATED'+(speedKnown?' · '+moving+' MOVING':' · LIVE GPS');if(caption)caption.textContent=vehicles.length?'Showing '+visible.length+' buses in this map view. '+vehicles.length+' verified Dublin Bus GPS positions across the feed. Tap a bus to inspect its location, route and GPS report.':'No recent verified Dublin Bus GPS positions are currently available. Stops and timetable search remain available.';const stats=document.getElementById('busCityStats');if(stats)stats.textContent=vehicles.length.toLocaleString('en-IE')+' BUSES TRACKED';}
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
function normaliseNtaVehicleSnapshot(payload){
 const fetchedAt=Date.parse(payload?.fetchedAt||'');
 if(!Number.isFinite(fetchedAt)||Date.now()-fetchedAt>5*60*1000||fetchedAt>Date.now()+60000)return null;
 const entities=payload?.data?.entity;
 const allowedRoutes=new Set(arrivalsData?.dublinBusRouteIds||[]);
 if(!Array.isArray(entities)||!allowedRoutes.size)return null;
 const vehicles=entities.map(entity=>{
  const report=entity?.vehicle||entity?.vehicle_position||entity?.vehiclePosition||{};
  const position=report.position||{};
  const trip=report.trip||{};
  const identity=report.vehicle||{};
  const id=String(identity.id||entity?.id||'');
  const routeId=String(trip.route_id||trip.routeId||'');
  const lat=Number(position.latitude??position.lat),lon=Number(position.longitude??position.lon);
  const timestamp=Number(report.timestamp||report.timestamp_seconds||entity?.timestamp||entity?.timestamp_seconds||0);
  const bearing=Number(position.bearing);
  const speed=position.speed===undefined||position.speed===null?null:Number(position.speed);
  return{id,routeId,route:routeId,lat,lon,timestamp,bearing,speed:Number.isFinite(speed)?speed:null};
 }).filter(v=>v.id&&allowedRoutes.has(v.routeId)&&v.routeId&&Number.isFinite(v.lat)&&Number.isFinite(v.lon)&&v.lat>=51.2&&v.lat<=55.8&&v.lon>=-11.2&&v.lon<=-5.2&&v.timestamp>0&&Date.now()/1000-v.timestamp<=300&&Date.now()/1000-v.timestamp>=-60);
 return{source:'National Transport Authority',feed:'Vehicles',fetchedAt:payload.fetchedAt,vehicleCount:vehicles.length,vehicles};
}
async function loadVehicleSnapshot(){
 const status=document.getElementById('vehicleFeedStatus');
 const apiBase=String(window.CICAN_BUS_API_BASE||'').replace(/\\/$/,'');
 let payload=null,liveError=null;
 if(apiBase){
  try{
   const response=await fetchWithTimeout(apiBase+'/api/vehicles',{cache:'no-store',headers:{Accept:'application/json'}},10000);
   if(!response.ok)throw new Error('NTA gateway HTTP '+response.status);
   const raw=await response.json();payload=normaliseNtaVehicleSnapshot(raw);
   if(!payload||!payload.vehicles.length)throw new Error('No fresh, valid GPS positions in the NTA vehicle feed');
  }catch(error){liveError=error;console.info('CICAN BUS live vehicle gateway unavailable; trying verified snapshot:',error.message);}
  try{
   const tripResponse=await fetchWithTimeout(apiBase+'/api/trip-updates',{cache:'no-store',headers:{Accept:'application/json'}},10000);
   if(!tripResponse.ok)throw new Error('NTA trip-update gateway HTTP '+tripResponse.status);
   const tripPayload=await tripResponse.json(),tripStamp=Date.parse(tripPayload?.fetchedAt||'');
   if(!Array.isArray(tripPayload?.data?.entity)||!Number.isFinite(tripStamp)||Date.now()-tripStamp>150000||tripStamp>Date.now()+60000)throw new Error('Trip updates are missing or stale');
   liveTripFeed=tripPayload;rebuildLiveArrivalOverlay();
  }catch(error){liveTripFeed=null;liveArrivalOverlay=new Map();console.info('CICAN BUS live trip updates unavailable:',error.message);}
 }else{liveTripFeed=null;liveArrivalOverlay=new Map();liveError=new Error('CICAN_BUS_API_BASE is not configured');}
 if(!payload){
  try{
   const response=await fetchWithTimeout('./data/vehicles.json?ts='+Date.now(),{cache:'no-store'},10000);
   if(!response.ok)throw new Error('HTTP '+response.status);
   const snapshot=await response.json();
   if(!Array.isArray(snapshot?.vehicles)||!snapshot?.fetchedAt)throw new Error('Vehicle snapshot incomplete');
   const stamp=Date.parse(snapshot.fetchedAt);
   if(!Number.isFinite(stamp)||Date.now()-stamp>7*60*1000||stamp>Date.now()+60000)throw new Error('Vehicle snapshot is stale');
   payload=snapshot;
  }catch(error){
   if(status)status.textContent='GPS FEED UNAVAILABLE';
   const caption=document.getElementById('vehicleMapCaption');
   if(caption)caption.textContent='Live NTA GPS and the published vehicle snapshot are unavailable. Official stops and scheduled timetables remain available.';
   console.warn('CICAN BUS vehicle feed:',liveError||error);return false;
  }
 }
 if(liveVehicleFeed?.vehicles?.length){
  const previous=new Map(liveVehicleFeed.vehicles.map(v=>[String(v.id),v]));
  payload.vehicles.forEach(v=>{
   const old=previous.get(String(v.id));if(!old)return;
   const seconds=Number(v.timestamp)-Number(old.timestamp);if(seconds<20||seconds>900)return;
   const rad=Math.PI/180,dLat=(Number(v.lat)-Number(old.lat))*rad,dLon=(Number(v.lon)-Number(old.lon))*rad,a=Math.sin(dLat/2)**2+Math.cos(Number(old.lat)*rad)*Math.cos(Number(v.lat)*rad)*Math.sin(dLon/2)**2,metres=6371000*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a)),speed=metres/seconds;
   if(Number.isFinite(speed)&&speed>=0&&speed<=40)inferredVehicleSpeeds.set(String(v.id),speed);
  });
 }
 liveVehicleFeed=payload;renderVehicleMap(liveVehicleFeed);
 if(selectedStop&&feedIsFresh()){const known=stopInfo(selectedStop);if(known)showResults(selectedStop,known,getValues(selectedStop));}
 if(selectedRoute&&feedIsFresh())showRouteResults(selectedRoute,routeValues(selectedRoute));
 if(status&&payload.vehicles.length)status.textContent=payload.vehicles.length.toLocaleString('en-IE')+' VERIFIED GPS POSITIONS';
 return true;
}

function read(){try{const x=JSON.parse(localStorage.getItem(KEY)||'[]');return Array.isArray(x)?x.filter(v=>v&&typeof v.stop==='string'):[]}catch{return[]}}
function feedIsFresh(){if(!arrivalsData?.fetchedAt)return false;const age=Date.now()-Date.parse(arrivalsData.fetchedAt);return Number.isFinite(age)&&age>=0&&age<7*60*1000}
function fmtTime(epoch){return new Intl.DateTimeFormat('en-IE',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Europe/Dublin'}).format(new Date(epoch*1000))}
function countdown(epoch){const seconds=Math.ceil(epoch-Date.now()/1000);if(seconds<=0)return 'DUE';if(seconds<60)return '00:'+String(seconds).padStart(2,'0');const mins=Math.ceil(seconds/60);return mins===1?'1 MIN':mins+' MIN' }
function updateStationClock(){const now=new Date();const clock=document.getElementById('stationClock'),date=document.getElementById('stationDate');if(clock)clock.textContent=new Intl.DateTimeFormat('en-IE',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false,timeZone:'Europe/Dublin'}).format(now);if(date)date.textContent=new Intl.DateTimeFormat('en-IE',{weekday:'short',day:'2-digit',month:'short',year:'numeric',timeZone:'Europe/Dublin'}).format(now).toUpperCase()+' · DUBLIN';}
function updateBoardFeedStatus(){const badge=document.getElementById('boardFeedStatus');if(!badge)return;const stamp=arrivalsData?.fetchedAt?Date.parse(arrivalsData.fetchedAt):NaN;const age=Number.isFinite(stamp)?Math.max(0,Math.floor((Date.now()-stamp)/60000)):null;const fresh=feedIsFresh();badge.textContent=age===null?'FEED UNAVAILABLE':age===0?'UPDATED JUST NOW':'UPDATED '+age+' MIN AGO';badge.classList.toggle('feed-delayed',!fresh||age>=5);}
async function loadTimetable(stopCode){
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Dublin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 if(!timetableData||timetableData.serviceDate!==today){
  if(!timetablePromise)timetablePromise=(async()=>{try{const response=await fetchWithTimeout('./data/timetables.json?date='+today,{cache:'no-cache'},10000);if(!response.ok)throw new Error('HTTP '+response.status);const data=await response.json();if(!Array.isArray(data?.chunks)||!data?.chunkByStop||data?.operatorScope!=='Bus Átha Cliath – Dublin Bus only')throw new Error('Official timetable index is incomplete');timetableData={...data,timetablesByStop:{}};timetableChunkCache.clear();return data.serviceDate===today;}catch(error){timetableData=null;console.warn('CICAN BUS full-day timetable:',error);return false;}finally{timetablePromise=null;}})();
  if(!await timetablePromise)return false;
 }
 const known=stopInfo(stopCode);if(!known)return false;
 const chunkName=timetableData.chunkByStop[String(known.stopId)];
 if(!chunkName){timetableData.timetablesByStop={};return true;}
 let chunk=timetableChunkCache.get(chunkName);
 if(!chunk){try{const response=await fetchWithTimeout('./data/timetables/'+encodeURIComponent(chunkName),{cache:'force-cache'},10000);if(!response.ok)throw new Error('HTTP '+response.status);chunk=await response.json();if(!chunk?.timetablesByStop)throw new Error('Invalid timetable chunk');timetableChunkCache.set(chunkName,chunk);}catch(error){console.warn('CICAN BUS timetable chunk:',error);return false;}}
 timetableData.timetablesByStop=chunk.timetablesByStop;
 return true;
}
async function loadFeed(){const badge=document.getElementById('boardFeedStatus');if(badge)badge.textContent='CHECKING NTA FEED';try{const response=await fetchWithTimeout('./data/arrivals.json?ts='+Date.now(),{cache:'no-store'},10000);if(!response.ok)throw new Error('HTTP '+response.status);const data=await response.json();if(!data?.arrivalsByStop||!data?.stopsByCode||!data?.fetchedAt)throw new Error('Arrival index incomplete');arrivalsData=data;if(liveTripFeed)rebuildLiveArrivalOverlay();updateBoardFeedStatus();if(liveVehicleFeed)renderVehicleMap(liveVehicleFeed);return true}catch(error){arrivalsData=null;updateBoardFeedStatus();console.warn('CICAN BUS feed',error);return false}}
function stopInfo(code){return arrivalsData?.stopsByCode?.[code]||null}
function makeArrivalCard(values){
 const wrap=document.createElement('div');wrap.className='arrival-list';
 values.forEach(bus=>{
  const card=document.createElement('article');card.className='arrival-card';
  const main=document.createElement('div');main.className='arrival-main';
  const route=document.createElement('strong');route.className='arrival-route';route.textContent=bus.route?'Route '+bus.route:'Bus';
  const dest=document.createElement('span');dest.className='arrival-destination';dest.textContent=bus.destination||'Destination unavailable';
  const operator=document.createElement('small');operator.className='arrival-operator';operator.textContent=bus.isLive?'LIVE NTA PREDICTION':(bus.operator||'Official scheduled timetable');
  const clock=document.createElement('strong');clock.className='arrival-time';clock.textContent=fmtTime(bus.arrivalEpoch);
  clock.setAttribute('aria-label','Expected arrival at '+fmtTime(bus.arrivalEpoch));
  const status=document.createElement('small');status.className='arrival-status';status.textContent=Number(bus.arrivalEpoch)<=Date.now()/1000?'DEPARTED':countdown(bus.arrivalEpoch);if(Number(bus.arrivalEpoch)>Date.now()/1000)status.dataset.arrivalEpoch=String(bus.arrivalEpoch);
  main.append(route,dest,operator);card.append(main,clock,status);wrap.append(card);
 });return wrap
}
function showResults(stop,known,values){
 results.replaceChildren();results.hidden=false;
 const heading=document.createElement('div');heading.className='results-heading';
 const title=document.createElement('strong');title.textContent='STOP '+stop+' · '+known.name;
 const fetched=Date.parse(arrivalsData.fetchedAt);
 const age=Math.max(0,Math.floor((Date.now()-fetched)/60000));
 const stamp=document.createElement('small');stamp.textContent=(timetableData?.serviceDate?'FULL DAY TIMETABLE · '+values.length.toLocaleString('en-IE')+' DEPARTURES TODAY · ':'')+'NTA UPDATE '+fmtTime(fetched/1000)+' · '+(age===0?'JUST NOW':age+' MIN AGO')+(liveArrivalOverlay.size?' · '+liveArrivalOverlay.size+' LIVE PREDICTION UPDATES':'');
 heading.append(title,stamp);results.append(heading);
 if(values.length){const note=document.createElement('p');note.className='arrival-label';note.textContent=timetableData?.serviceDate?'TODAY’S FULL OFFICIAL TIMETABLE · LIVE PREDICTIONS WHERE AVAILABLE':'EXPECTED ARRIVAL · IRISH LOCAL TIME';results.append(note,makeArrivalCard(values))}
 else{
  const all=arrivalsData?.arrivalsByStop?.[stop]||[];
  const past=all.filter(v=>Number(v.arrivalEpoch)<=Date.now()/1000).sort((a,b)=>b.arrivalEpoch-a.arrivalEpoch)[0];
  const none=document.createElement('p');none.className='no-arrivals';
  if(past) none.textContent='The last recorded bus was due at '+fmtTime(past.arrivalEpoch)+', and that prediction has passed. '+(age>=5?'The NTA snapshot is '+age+' minutes old. Waiting for the next feed refresh.':'There are no later live predictions for this stop yet.');
  else none.textContent='No live buses are currently listed for this stop. Check again shortly.';
  results.append(none);
 }
}
function getValues(stop){
 const known=stopInfo(stop),scheduled=(timetableData?.timetablesByStop?.[known?.stopId]||[]),live=(arrivalsData?.arrivalsByStop?.[stop]||[]).map(arrivalWithLiveUpdate),byTrip=new Map();
 scheduled.forEach(item=>byTrip.set(String(item.tripId),{...item,isLive:false}));
 live.forEach(item=>{const key=String(item.staticTripId||item.tripId);byTrip.set(key,{...(byTrip.get(key)||{}),...item,isLive:true});});
 return [...byTrip.values()].sort((a,b)=>a.arrivalEpoch-b.arrivalEpoch);
}
function render(){
 const saved=read();count.textContent=saved.length+' SAVED';
 if(!saved.length){list.className='empty-state';list.innerHTML='<span class="empty-icon" aria-hidden="true">＋</span><p>Your favourite stops will appear here.</p><small>Save a stop for quicker access next time.</small>';return}
 list.className='favourite-list';list.replaceChildren();
 saved.forEach(item=>{
  const row=document.createElement('div');row.className='favourite-item';
  const info=document.createElement('div'),title=document.createElement('strong'),remove=document.createElement('button');
  const known=stopInfo(item.stop);title.textContent=known?'Stop '+item.stop+' · '+known.name:'Stop '+item.stop;info.append(title);
  const values=getValues(item.stop);
  if(values.length&&feedIsFresh())info.append(makeArrivalCard(values.filter(v=>Number(v.arrivalEpoch)>Date.now()/1000).slice(0,4)));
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
 await loadTimetable(stop);
 selectedStop=stop;selectedRoute=null;const saved=read();if(!saved.some(v=>v.stop===stop)){saved.push({stop});localStorage.setItem(KEY,JSON.stringify(saved))}
 message.textContent='';showResults(stop,known,getValues(stop));render();button.disabled=false;
}
function setSearchMode(mode){searchMode=mode;const isStop=mode==='stop';document.getElementById('stopMode').classList.toggle('active',isStop);document.getElementById('routeMode').classList.toggle('active',!isStop);document.getElementById('stopMode').setAttribute('aria-pressed',String(isStop));document.getElementById('routeMode').setAttribute('aria-pressed',String(!isStop));input.inputMode=isStop?'numeric':'text';input.placeholder=isStop?'Enter stop number':'Enter route, e.g. 15A';document.getElementById('searchHelp').textContent=isStop?'Enter the stop number shown on the bus-stop sign.':'Search a Dublin Bus route to see its upcoming predicted stops.';message.textContent='';results.hidden=true;selectedStop=null;selectedRoute=null;input.value='';input.focus();}
document.getElementById('stopMode').addEventListener('click',()=>setSearchMode('stop'));
document.getElementById('routeMode').addEventListener('click',()=>setSearchMode('route'));
button.addEventListener('click',search);input.addEventListener('keydown',e=>{if(e.key==='Enter')search()});
document.getElementById('stopsNav').addEventListener('click',()=>{input.focus({preventScroll:true});document.getElementById('search-card')?.scrollIntoView({behavior:'smooth',block:'nearest'});});
document.getElementById('savedNav').addEventListener('click',()=>document.getElementById('savedPanel')?.classList.add('open'));
document.getElementById('closeSavedPanel')?.addEventListener('click',()=>document.getElementById('savedPanel')?.classList.remove('open'));
document.getElementById('mapNav')?.addEventListener('click',()=>document.getElementById('savedPanel')?.classList.remove('open'));
addLocationControl();
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;install.hidden=false});
install.addEventListener('click',async()=>{if(!installPrompt)return;installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;install.hidden=true});
if('serviceWorker'in navigator&&location.protocol.startsWith('http'))addEventListener('load',()=>navigator.serviceWorker.register('./service-worker.js').catch(e=>console.warn(e)));
loadFeed().then(()=>{updateBoardFeedStatus();render();renderStopMarkers();loadVehicleSnapshot()});render();initVehicleMap();renderStopMarkers();updateStationClock();setInterval(updateStationClock,15000);
// Refresh the published NTA snapshot regularly; update the countdown locally every second.
setInterval(async()=>{if(document.visibilityState!=='visible')return;await loadFeed();updateBoardFeedStatus();if(selectedStop){const known=stopInfo(selectedStop);if(known&&feedIsFresh())showResults(selectedStop,known,getValues(selectedStop));else if(!feedIsFresh()){results.replaceChildren();results.hidden=false;const p=document.createElement('p');p.className='no-arrivals';p.textContent='Waiting for a fresh NTA update before showing arrival predictions.';results.append(p)}}else if(selectedRoute&&feedIsFresh())showRouteResults(selectedRoute,routeValues(selectedRoute));renderStopMarkers();render()},60000);
setInterval(()=>{if(document.visibilityState!=='visible')return;loadVehicleSnapshot()},60000);
setInterval(()=>{if(document.visibilityState!=='visible'||results.hidden)return;document.querySelectorAll('.arrival-status[data-arrival-epoch]').forEach(node=>{node.textContent=countdown(Number(node.dataset.arrivalEpoch))})},15000);
})();

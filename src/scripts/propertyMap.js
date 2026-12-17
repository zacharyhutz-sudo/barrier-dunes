import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export function showPropertyMap(node, units, pick, editing) {
  const map=L.map(node,{scrollWheelZoom:false,maxZoom:21}).setView([29.74865,-85.39765],17);
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{
    attribution:'Tiles © Esri',maxNativeZoom:19,maxZoom:21
  }).addTo(map);
  const groups=new Map();
  for(const unit of units){
    if(unit.lat==null || unit.lng==null)continue;
    const key=[unit.lat,unit.lng].join(',');
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(unit);
  }
  let marker;
  for(const group of groups.values()){
    const first=group[0];
    const point=[Number(first.lat),Number(first.lng)];
    const label=group.map(u=>u.code).join(' / ');
    marker=L.circleMarker(point,{radius:10,color:'white',fillColor:first.location_source==='Board pin'?'#125a54':'#a15c0c',fillOpacity:1,weight:2})
      .bindTooltip(label,{permanent:true,direction:'top'}).addTo(map);
    if(editing){map.setView(point,19);continue}
    marker.on('click',()=>{
      if(group.length===1){pick(first.code);return}
      const list=document.createElement('div');
      for(const unit of group){
        const choose=document.createElement('button');
        choose.type='button';
        choose.textContent=unit.code;
        choose.onclick=()=>pick(unit.code);
        list.append(choose);
      }
      L.popup().setLatLng(point).setContent(list).openOn(map);
    });
  }
  if(editing)map.on('click',event=>{
    const {lat,lng}=event.latlng;
    if(marker)marker.remove();
    marker=L.circleMarker([lat,lng],{radius:9,color:'white',fillColor:'#125a54',fillOpacity:1}).addTo(map);
    pick(lat.toFixed(7),lng.toFixed(7));
  });
  const observer=new MutationObserver(()=>{
    if(!node.isConnected){observer.disconnect();map.remove()}
  });
  observer.observe(document.body,{childList:true,subtree:true});
}

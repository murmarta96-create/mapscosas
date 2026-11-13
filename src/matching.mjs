import { rankCandidate } from './caib.mjs';

export class StopRun extends Error {}

export function isMapsURL(value){
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&
  (u.hostname==='maps.google.com'||u.hostname==='maps.google.es'||u.hostname==='maps.app.goo.gl'||(['www.google.com','www.google.es','google.com','google.es'].includes(u.hostname)&&u.pathname.startsWith('/maps')));
 }catch{return false;}
}

export function selectPlace(record,places){
 const unique=[...new Map(places.filter(p=>typeof p.id==='string'&&p.id).map(p=>[p.id,p])).values()];
 const ranked=unique.map(place=>({place,...rankCandidate(record,{title:place.displayName?.text,address:place.formattedAddress,gps_coordinates:place.location})})).sort((a,b)=>b.score-a.score);
 const best=ranked[0];
 const accepted=best&&best.nombre_similitud>=0.7&&best.ubicacion_coincide&&best.score>=0.775&&(!ranked[1]||best.score-ranked[1].score>=0.1)&&isMapsURL(best.place.googleMapsUri);
 return {elegido:accepted?best.place:null,estado:!best?'sin_resultados':accepted?'verificado':'requiere_revision',
  candidatos:ranked.map(r=>({place_id:r.place.place_id??null,data_id:r.place.data_id??null,url_ficha_google_maps:isMapsURL(r.place.googleMapsUri)?r.place.googleMapsUri:null,puntuacion:r.score,nombre_similitud:r.nombre_similitud,ubicacion_coincide:r.ubicacion_coincide})).slice(0,5)};
}

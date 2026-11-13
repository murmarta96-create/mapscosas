import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const dir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../data/restaurantes-mallorca');
const get=async n=>JSON.parse((await readFile(path.join(dir,n),'utf8')).replace(/^\uFEFF/,''));
const date='2026-11-10';
const mapsVuit='https://www.google.com/maps/place/Restaurante+Pizzer%C3%ADa+Pla%C3%A7a+Vuit/data=!4m2!3m1!1s0x12979251b68fcf69:0x8b12fe3ace03091c';
const mapsFort='https://www.google.com/maps/place/Sa+Fortalesa/data=!4m2!3m1!1s0x1297cdf999919243:0xcac5ec0de687e160';
const mapsSon='https://www.google.com/maps/place/Restaurante+Son+Sabater+by+Zafiro/data=!4m2!3m1!1s0x1297d3dba9d29cfb:0x2a8342058dd4625b';
const source=(id,tipo,url)=>({id,tipo,url,consultado_el:date});
const maps=(url,nombre,categoria,direccion,valoracion,numero_opiniones)=>({estado:'verificado',url_ficha:url,nombre,categoria,direccion,valoracion,numero_opiniones,verificado_el:date,coincidencia:{metodo:'revision_nombre_y_direccion',confianza:'alta'},limitaciones:['Google Maps muestra una vista pública limitada; no se han revisado todas las fotografías.']});
const signal=(terms)=>terms.map(nombre=>({nombre,tipo:'mencion_en_resena',fuente_id:'google_maps',carta_actual_verificada:false,consultado_el:date}));
const entries={
 'caib:R/6294':{contacto:{telefono:'+34971544400',web:'https://rpvuit.com/'},google_maps:maps(mapsVuit,'Restaurante Pizzería Plaça Vuit','Pizzería','Plaça Major, 8, 07420 Sa Pobla',4.4,636),fuentes:[source('google_maps','google_maps',mapsVuit)],cartas:[],productos:[],senales_no_verificadas:signal(['pizza','provolone','ensalada César','pasta con salsa de trufa','lasaña de verduras'])},
 'caib:R/2959':{contacto:{telefono:'+34971540285',redes_sociales:['https://www.instagram.com/safortalesa/']},google_maps:maps(mapsFort,'Sa Fortalesa','Restaurante mallorquín','Carrer Comerç, 55, 07420 Sa Pobla',4.7,685),fuentes:[source('google_maps','google_maps',mapsFort)],cartas:[],productos:[],senales_no_verificadas:signal(['entrecot gallego','solomillo de ciervo','secreto ibérico'])},
 'caib:R/7466':{contacto:{telefono:'+34871253344',web:'https://www.zafirohotels.com/son-sabater-by-zafiro/restaurante-son-sabater/',email:'sonsabater@zafirohotels.com'},google_maps:{...maps(mapsSon,'Restaurante Son Sabater by Zafiro','Restaurante','Polígono 2, parcela 104, 07420 Sa Pobla',4.9,75),estado_negocio_observado:'cerrado_temporalmente',observacion:'La web oficial publica horarios y carta; confirmar apertura antes de prospectar.'},fuentes:[source('google_maps','google_maps',mapsSon),source('carta_cena','carta_oficial_imagen','https://www.zafirohotels.com/info/SonSabater/HtmlCena/images/CartaCenaSonSabater2026dig_ES.png?ver=1.0'),source('web_oficial','web_oficial','https://www.zafirohotels.com/son-sabater-by-zafiro/restaurante-son-sabater/'),source('tripadvisor','directorio_restaurante','https://www.tripadvisor.co.uk/Restaurant_Review-g187462-d28005476-Reviews-Restaurante_Son_Sabater-Majorca_Balearic_Islands.html')],cartas:[{id:'cena-es-2026',tipo:'cena',idioma:'es',fuente_id:'carta_cena',url:'https://www.zafirohotels.com/info/SonSabater/HtmlCena/carta.html#Espa%C3%B1ol',archivo_local:'cartas/son-sabater-cena-es.png',fecha_publicacion:null,consultado_el:date,metodo:'transcripcion_visual',alcance:'Platos, salsas y guarniciones de la carta de cenas; bebidas y almuerzo pendientes',iva_incluido:true}],productos:[]}
};
entries['caib:R/6294'].google_maps.limitaciones.push('La web enlazada devuelve un error de certificado; carta pendiente.');
const dinner=[
 ['Cesta de pan','Entrantes',6.5,['pan','alioli','aceitunas']],
 ['Selección de croquetas (6 uds.)','Entrantes',14,['jamón ibérico','gamba roja','boletus','trufa']],
 ['Coulant de tortilla de patata','Entrantes',13.5,['patata','yema','pan cristal']],
 ['Milanesa de berenjena ahumada','Entrantes',13.5,['berenjena','panko','hummus','cebolla encurtida','rúcula','queso feta']],
 ['Ortiguillas del Mediterráneo','Entrantes',15.5,['ortiguillas','algas','aceitunas Kalamata','hierbabuena','aceite picante']],
 ['Remolacha asada en sal','Entrantes',12.5,['remolacha','sal','yogur de oveja','avellanas']],
 ['Vieiras gratinadas 3 uds.','Entrantes',13.5,['vieiras','mantequilla','pimentón tap de cortí']],
 ['Tartar de atún rojo','Entrantes',18.5,['atún rojo','aguacate','limoncello','pan soplado']],
 ['Ensaladilla de la Serra con sobrasada y yema curada','Ensaladas',14,['patata','zanahorias','alioli','sobrasada','yema curada','piparra']],
 ['Burrata cremosa y melocotón al fuego','Ensaladas',16.5,['burrata','pan de masa madre','melocotón','pesto','albahaca','almendras']],
 ['Ensalada de frutos rojos','Ensaladas',16,['frutos rojos','aguacate','nueces','pistachos','vinagreta balsámica']],
 ['Costilla lacada al Vi de la Terra','Especialidades',25.5,['costilla Angus','patata','melocotón','almendras','sobrasada']],
 ['Hamburguesa de angus a la parrilla','Especialidades',19,['angus','pan brioche','queso mahonés','cebolla caramelizada','huevo','patatas fritas']],
 ['Arroz a la llauna con carpaccio de quisquillas','Especialidades',26,['arroz','quisquillas','mariscos','alioli','azafrán']],
 ['Nuestro canelón vegano con ceps','Especialidades',20.5,['boletus','almendras','tomate de ramellet']],
 ['Filete de lubina salvaje','Brasa',26,['lubina']],
 ['Pulpo crujiente','Brasa',24.5,['pulpo']],
 ['Brocheta de salmón y langostinos','Brasa',22.5,['salmón','langostinos']],
 ['Salsa de cava y limón de Mallorca','Salsas pescado',5.5,['fumet de pescado','espumoso','eneldo','limón']],
 ['Chimichurri casero con hinojo','Salsas pescado',4,['hierbas frescas','especias','hinojo']],
 ['Entrecot de angus (300 gr)','Brasa',26.75,['angus']],
 ['Solomillo de 1ª de ternera nacional','Brasa',27.5,['ternera']],
 ['Tomahawk cerdo ibérico','Brasa',25,['cerdo ibérico']],
 ['Pechuga de pollo campero','Brasa',17,['pollo']],
 ['Salsa de vino tinto D.O. Pla i Llevant y romero','Salsas carne',5,['demi-glace','vino','romero']],
 ['Salsa de gorgonzola','Salsas carne',5,['demi-glace','gorgonzola','mostaza','nata']],
 ['Patatas fritas caseras','Guarniciones',4.5,['patata']],
 ['Patató crujiente con crème fraîche','Guarniciones',4.5,['patató','crème fraîche']],
 ['Verduras de temporada salteadas con almendra mallorquina','Guarniciones',5,['verduras de temporada','almendra']],
 ['Setas salteadas con ajo','Guarniciones',5.5,['setas','ajo']],
 ['Fingers de merluza con patatas fritas y ensalada','Niños',11,['merluza','patata','ensalada']],
 ['Tagliatelle con boloñesa casera','Niños',11,['tagliatelle','boloñesa']],
 ['Escalope de pollo con patatas fritas y ensalada','Niños',12.5,['pollo','patata','ensalada']],
 ['Croquetas de chocolate','Postres',8,['chocolate','regaliz','frambuesa']],
 ['Snickers casero','Postres',8.5,['sablé bretón','toffee salado','chocolate con leche','helado de cacahuete','cacahuetes']],
 ['Coulant de almendra y helado de vainilla bourbon','Postres',8,['almendra','chocolate','vainilla']],
 ['Tarta de brossat con arándanos','Postres',8.5,['requesón','confitura de arándanos']],
 ['Copa de helado artesano con crumble casero','Postres',7.5,['helado','crumble']]
];
entries['caib:R/7466'].productos=dinner.map(([nombre,seccion,precio,ingredientes],i)=>({id:`son-cena-${i+1}`,nombre,seccion,precio,moneda:'EUR',ingredientes_explicitos:ingredientes,fuente_id:'carta_cena',carta_id:'cena-es-2026',consultado_el:date}));
// El precio de las patatas queda pendiente: aparece cortado en el margen de la imagen.
entries['caib:R/7466'].productos.find(p=>p.nombre==='Patatas fritas caseras').precio=null;
const tf=await get('thefork-o96-extraido.json');
entries['caib:R/7321']={fuentes:[source('thefork','carta_thefork',tf.url)],cartas:[{id:'thefork-menu',tipo:'carta',idioma:'es',fuente_id:'thefork',url:tf.url,fecha_publicacion:tf.fecha_carta,consultado_el:date,metodo:tf.metodo}],productos:tf.productos.map((p,i)=>({...p,id:`o96-${i+1}`,fuente_id:'thefork',carta_id:'thefork-menu',consultado_el:date,ingredientes_explicitos:[]}))};
const tfIngredients={
 'Aguachile ensenada de camarón':['camarón','aguacate','cebolla','cilantro','totopos'],
 'Croqueta de cochinilla pibil de cerdo duroc (4 u.)':['cerdo duroc','aguacate','cebolla encurtida'],
 'Patatas bravas (2 u.)':['patata','romesco','chile guajillo','alioli','ajo'],
 'Hamburgesa o96 (ternera de menorca madurada)':['ternera','sobrasada','patata'],
 'Solomillo de ternera menorquina (45 días de maduración - 200gr.)':['ternera','boniato','chalota','cilantro'],
 'Verduras de la huerta':['alcachofas','judías verdes','flores de calabacín']
};
for(const p of entries['caib:R/7321'].productos) p.ingredientes_explicitos=tfIngredients[p.nombre]??[];
const mh=[
 ['Patatas Manhattan',6.5,['patata','champiñones','ajo','parmesano','mayonesa de trufa'],2],['Boniato Manhattan',7.5,['boniato','parmesano','mayonesa de trufa'],2],['Patatas queso y bacon',6.5,['patata','queso','bacon'],2],['Patatas bravas',6,['patata'],2],['Patatas pulled pork',8.9,['patata','pulled pork','barbacoa','cebolla frita'],2],['Salchipapas',7.5,['patata','salchicha','mayonesa','ketchup'],2],['Boniato frito',6,['boniato'],2],['Patatas fritas',4,['patata'],2],
 ['Palitos de mozzarella (6 uds.)',5,['mozzarella','salsa de frambuesa'],2],['Tequeños queso (4 uds.)',5.5,['queso'],2],['Fingers de pollo con salsa (6 uds.)',6.5,['pollo'],2],['Alitas de pollo con salsa (6 uds.)',7,['pollo'],2],['Croquetas (6 uds.)',8.5,['pollo','boletus','rabo de toro'],2],['Pan de ajo con queso',4.5,['pan','ajo','queso'],2],['Jalapeños bites (6 uds.)',6.5,['jalapeños'],2],['Aros de cebolla (8 uds.)',4.9,['cebolla'],2],['Nachos burger',10.9,['chilli','carne','guacamole','salsa agria','jalapeño','queso'],2],
 ['Doble Manhattan',11.9,['carne','queso','lechuga','tomate','cebolla','bacon','pepinillo'],3],['Manhattan Burger',9.9,['carne','queso','lechuga','tomate','pepinillo','cebolla'],3],['Manhattan Chicken',9.9,['pollo crujiente','queso','lechuga','tomate','pepinillo','cebolla'],3],['Doble cheese bacon',11.9,['carne','queso','bacon'],3],['Cheeseburger',8,['carne','queso','ketchup','mostaza','pepinillo','cebolla'],3],['Burger sencilla',7,['carne','ketchup','mostaza','pepinillo','cebolla'],3],['Perrito Manhattan',9.9,['salchicha','cebolla caramelizada','bacon','pulled pork','guacamole','patata','lechuga'],3],['Perrito Mikea',7,['salchicha','pepinillo','cebolla frita'],3],['Boston hot dog',9.9,['salchicha','cheddar','bacon','cebolla frita'],3],['Perrito clásico',5,['ketchup','mostaza'],3],
 ['Manhattan Tower',18,['burger','queso','bacon','huevo','mayonesa','ketchup','cebolla','lechuga','tomate'],4],['Tribeca',16,['burger','queso','pepinillo','cebolla caramelizada','bacon'],4],['Little Spain',13.9,['burger','queso Mahón','alioli','lechuga','jamón serrano'],4],['Brooklyn',13.9,['burger','cebolla','cheddar','aros de cebolla','cebolla caramelizada','bacon'],4],['Bronx',13.9,['burger','queso','guacamole','nachos','jalapeños','salsa agria','lechuga'],4],['Korea Town',13.9,['pollo crujiente','col','kimchi','yakitori','lechuga'],4],['Philadelphia',14.5,['burger','queso','cebolla caramelizada','champiñones','ajo','bacon','pistachos'],4],['Queens',13.9,['burger de cerdo','queso','pulled pork','barbacoa','cebolla'],4],['Little Italy',13.9,['burger','provolone','salsa pomodoro','peperoni','guanciale','lechuga'],4],['Katsika Manhattan',13.9,['burger','cebolla caramelizada','queso de cabra','mermelada de higo','lechuga'],4],
 ['Manhattan veggie',13.9,['veggie burger','queso','lechuga','tomate','pepinillo','cebolla'],5],['Katsika veggie',14.9,['veggie burger','cebolla caramelizada','queso de cabra','mermelada de higo','lechuga'],5],['Cheeseburger veggie',10.9,['veggie burger','cheddar','ketchup','mostaza','cebolla','pepinillo'],5],['Entrecot de ternera',18,['ternera','patata','ensalada'],5],['Costilla cerdo miel y mostaza',17.5,['cerdo','miel','mostaza','patata','ensalada'],5],['Costilla cerdo barbacoa',17.5,['cerdo','barbacoa','patata','ensalada'],5],['Pechuga pollo plancha',11.9,['pollo','patata','ensalada'],5],['Lomo cerdo plancha',11.9,['cerdo','patata','ensalada'],5],['Pan con alioli',2.2,['pan','alioli'],5],['Pulled pork',9.9,['pulled pork','cheddar','bacon','yakitori','cebolla crujiente'],5],['Frikadelle',9.9,['albóndigas','queso','mayonesa','ketchup curry','cebolla'],5],['Pepito de pollo',9,['pollo','mayonesa','queso','bacon','tomate'],5],['Serranito',9,['lomo de cerdo','queso Mahón','jamón serrano','pimientos','tomate'],5],['Pollo Manhattan',9,['pollo','mayonesa','parmesano','lechuga','patata'],5],
 ['Manhattan chocolate cake',5,['chocolate','nata'],7],['Tropical mousse',5,['maracuyá'],7],['Coulant de chocolate',5.5,['chocolate negro','helado de vainilla','galleta','nata'],7],['Coulant de queso manchego',6,['queso manchego','galleta','mermelada de fresa','nata'],7],['American pancakes (crepes)',5,['tortitas','helado de vainilla'],7],['Batidos / milkshake',7,['chocolate','fresa','vainilla','coco','dulce de leche'],7],['Batido de Baileys',8.9,['helado de nata','dulce de leche','Baileys','almendras'],7]
];
const mhSource='https://www.manhattanburger.es/menu/menu-en-espanol/';
entries['caib:C/2971']={contacto:{web:'https://www.manhattanburger.es/'},fuentes:[source('carta_manhattan','carta_oficial_imagen',mhSource)],cartas:[{id:'manhattan-es',tipo:'carta',idioma:'es',fuente_id:'carta_manhattan',url:mhSource,archivos_locales:Array.from({length:7},(_,i)=>`cartas/manhattan-${i+1}.png`),consultado_el:date,metodo:'transcripcion_visual',alcance:'Comida y postres transcritos; páginas de bebidas guardadas como imágenes y pendientes de estructurar'}],productos:mh.map(([nombre,precio,ingredientes,pagina],i)=>({id:`mh-${i+1}`,nombre,seccion:({2:'Entrantes',3:'Clásicos',4:'Especiales',5:'Vegetariano, bocadillos y combinados',7:'Postres'})[pagina],precio,moneda:'EUR',ingredientes_explicitos:ingredientes,fuente_id:'carta_manhattan',carta_id:'manhattan-es',pagina_imagen:pagina,consultado_el:date}))};
const poblana=[['Tostadas de salmón marinado',['salmón','soja','sésamo','jengibre','miel de agave','guacamole','mayonesa chipotle','maíz']],['Ceviche de temporada',['pescado','lima','guacamole','maíz']],['Tacos de langostinos a la talla',['langostinos','achiote','naranja','chiles secos','guacamole','cebolla encurtida','habanero']],['Tacos de setas',['setas','naranja','especias','leche de almendra','almendras','aceite de oliva','chile morita','cebolla','cilantro']],['Tacos de cochinita pibil',['cerdo','cebolla morada','habanero']],['Guacamole',['guacamole','maíz']]];
await writeFile(path.join(dir,'la-poblana-extraido.json'),JSON.stringify({url:'https://www.lapoblana.es/',nombre:'La Poblana',direccion:'Calle Senyor Rafel, 66, 07420 Sa Pobla',telefono:'871741731',consultado_el:date,metodo:'texto de web oficial',productos:poblana.map(([nombre,ingredientes],i)=>({id:`poblana-${i+1}`,nombre,precio:null,moneda:null,ingredientes_explicitos:ingredientes,consultado_el:date}))},null,2)+'\n');
await writeFile(path.join(dir,'enriquecimiento.json'),JSON.stringify({fecha_consulta:date,establecimientos:entries},null,2)+'\n');
console.log(`Preparados ${Object.keys(entries).length} establecimientos y ${dinner.length+tf.productos.length} productos`);

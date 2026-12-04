// ==UserScript==
// @name         Urbania Intelligence · Capturador
// @namespace    https://github.com/cintiacpbv-dev/urbania
// @version      3.0.0
// @description  Captura todos los avisos de una búsqueda de urbania.pe (precios, áreas, ubicación, anunciante) y los envía clasificados al tablero de Urbania Intelligence.
// @author       Urbania Intelligence
// @match        https://urbania.pe/*
// @match        https://www.urbania.pe/*
// @icon         https://urbania.pe/favicon.ico
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      vercel.app
// @connect      raw.githubusercontent.com
// @connect      *
// @downloadURL  https://raw.githubusercontent.com/cintiacpbv-dev/urbania/HEAD/userscript/urbania-scraper.user.js
// @updateURL    https://raw.githubusercontent.com/cintiacpbv-dev/urbania/HEAD/userscript/urbania-scraper.user.js
// @supportURL   https://github.com/cintiacpbv-dev/urbania
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  /* =========================================================================
   * 0. CONFIGURACIÓN
   * ========================================================================= */
  // La versión sale de la cabecera (@version), que GitHub Actions incrementa en cada cambio.
  const VERSION = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '3.0.0';
  // Fuente de actualizaciones: el archivo en la rama principal de GitHub.
  const UPDATE_URL = 'https://raw.githubusercontent.com/cintiacpbv-dev/urbania/HEAD/userscript/urbania-scraper.user.js';
  const UPDATE_KEY = 'ui_update_v1';
  const UPDATE_EVERY_MS = 30 * 60 * 1000; // revisa GitHub como máximo cada 30 min
  const DB_KEY = 'ui_db_v1';
  const CFG_KEY = 'ui_cfg_v1';
  const CRAWL_KEY = 'ui_crawl_v1';

  const DEFAULT_CFG = {
    dashboardUrl: 'https://urbaniaprueba.vercel.app', // tablero desplegado en Vercel
    maxPages: 0,           // 0 = sin límite: recorre TODAS las páginas de la búsqueda
    delayMs: 60,           // separación mínima entre solicitudes (ms)
    speed: 'rapida',       // rapida | maxima | normal | prudente (solicitudes simultáneas)
    detailLimit: 0,        // 0 = todas las fichas pendientes
    autoEnrich: false,     // abrir las fichas automáticamente al terminar una captura
    showBadges: true,      // insertar badges de precio/m² sobre cada aviso
  };

  /* =========================================================================
   * 0b. CATÁLOGO DE UBIGEO (INEI): departamento → provincia → distritos.
   * Sirve para reconocer el distrito real de cada aviso (aunque la tarjeta diga
   * "Chacarilla del Estanque, Santiago de Surco") y para recorrer una provincia.
   * ========================================================================= */
  const UBIGEO_RAW = 'AMAZONAS>CHACHAPOYAS:CHACHAPOYAS|ASUNCION|BALSAS|CHETO|CHILIQUIN|CHUQUIBAMBA|GRANADA|HUANCAS|LA JALCA|LEIMEBAMBA|LEVANTO|MAGDALENA|MARISCAL CASTILLA|MOLINOPAMPA|MONTEVIDEO|OLLEROS|QUINJALCA|SAN FRANCISCO DE DAGUAS|SAN ISIDRO DE MAINO|SOLOCO|SONCHE;BAGUA:BAGUA|ARAMANGO|COPALLIN|EL PARCO|IMAZA|LA PECA;BONGARA:JUMBILLA|CHISQUILLA|CHURUJA|COROSHA|CUISPES|FLORIDA|JAZAN|RECTA|SAN CARLOS|SHIPASBAMBA|VALERA|YAMBRASBAMBA;CONDORCANQUI:NIEVA|EL CENEPA|RIO SANTIAGO;LUYA:LAMUD|CAMPORREDONDO|COCABAMBA|COLCAMAR|CONILA|INGUILPATA|LONGUITA|LONYA CHICO|LUYA|LUYA VIEJO|MARIA|OCALLI|OCUMAL|PISUQUIA|PROVIDENCIA|SAN CRISTOBAL|SAN FRANCISCO DEL YESO|SAN JERONIMO|SAN JUAN DE LOPECANCHA|SANTA CATALINA|SANTO TOMAS|TINGO|TRITA;RODRIGUEZ DE MENDOZA:SAN NICOLAS|CHIRIMOTO|COCHAMAL|HUAMBO|LIMABAMBA|LONGAR|MARISCAL BENAVIDES|MILPUC|OMIA|SANTA ROSA|TOTORA|VISTA ALEGRE;UTCUBAMBA:BAGUA GRANDE|CAJARURO|CUMBA|EL MILAGRO|JAMALCA|LONYA GRANDE|YAMON~ANCASH>HUARAZ:HUARAZ|COCHABAMBA|COLCABAMBA|HUANCHAY|INDEPENDENCIA|JANGAS|LA LIBERTAD|OLLEROS|PAMPAS|PARIACOTO|PIRA|TARICA;AIJA:AIJA|CORIS|HUACLLAN|LA MERCED|SUCCHA;ANTONIO RAYMONDI:LLAMELLIN|ACZO|CHACCHO|CHINGAS|MIRGAS|SAN JUAN DE RONTOY;ASUNCION:CHACAS|ACOCHACA;BOLOGNESI:CHIQUIAN|ABELARDO PARDO LEZAMETA|ANTONIO RAYMONDI|AQUIA|CAJACAY|CANIS|COLQUIOC|HUALLANCA|HUASTA|HUAYLLACAYAN|LA PRIMAVERA|MANGAS|PACLLON|SAN MIGUEL DE CORPANQUI|TICLLOS;CARHUAZ:CARHUAZ|ACOPAMPA|AMASHCA|ANTA|ATAQUERO|MARCARA|PARIAHUANCA|SAN MIGUEL DE ACO|SHILLA|TINCO|YUNGAR;CARLOS FERMIN FITZCARRALD:SAN LUIS|SAN NICOLAS|YAUYA;CASMA:CASMA|BUENA VISTA ALTA|COMANDANTE NOEL|YAUTAN;CORONGO:CORONGO|ACO|BAMBAS|CUSCA|LA PAMPA|YANAC|YUPAN;HUARI:HUARI|ANRA|CAJAY|CHAVIN DE HUANTAR|HUACACHI|HUACCHIS|HUACHIS|HUANTAR|MASIN|PAUCAS|PONTO|RAHUAPAMPA|RAPAYAN|SAN MARCOS|SAN PEDRO DE CHANA|UCO;HUARMEY:HUARMEY|COCHAPETI|CULEBRAS|HUAYAN|MALVAS;HUAYLAS:CARAZ|HUALLANCA|HUATA|HUAYLAS|MATO|PAMPAROMAS|PUEBLO LIBRE|SANTA CRUZ|SANTO TORIBIO|YURACMARCA;MARISCAL LUZURIAGA:PISCOBAMBA|CASCA|ELEAZAR GUZMAN BARRON|FIDEL OLIVAS ESCUDERO|LLAMA|LLUMPA|LUCMA|MUSGA;OCROS:OCROS|ACAS|CAJAMARQUILLA|CARHUAPAMPA|COCHAS|CONGAS|LLIPA|SAN CRISTOBAL DE RAJAN|SAN PEDRO|SANTIAGO DE CHILCAS;PALLASCA:CABANA|BOLOGNESI|CONCHUCOS|HUACASCHUQUE|HUANDOVAL|LACABAMBA|LLAPO|PALLASCA|PAMPAS|SANTA ROSA|TAUCA;POMABAMBA:POMABAMBA|HUAYLLAN|PAROBAMBA|QUINUABAMBA;RECUAY:RECUAY|CATAC|COTAPARACO|HUAYLLAPAMPA|LLACLLIN|MARCA|PAMPAS CHICO|PARARIN|TAPACOCHA|TICAPAMPA;SANTA:CHIMBOTE|CACERES DEL PERU|COISHCO|MACATE|MORO|NEPEÑA|SAMANCO|SANTA|NUEVO CHIMBOTE;SIHUAS:SIHUAS|ACOBAMBA|ALFONSO UGARTE|CASHAPAMPA|CHINGALPO|HUAYLLABAMBA|QUICHES|RAGASH|SAN JUAN|SICSIBAMBA;YUNGAY:YUNGAY|CASCAPARA|MANCOS|MATACOTO|QUILLO|RANRAHIRCA|SHUPLUY|YANAMA~APURIMAC>ABANCAY:ABANCAY|CHACOCHE|CIRCA|CURAHUASI|HUANIPACA|LAMBRAMA|PICHIRHUA|SAN PEDRO DE CACHORA|TAMBURCO;ANDAHUAYLAS:ANDAHUAYLAS|ANDARAPA|CHIARA|HUANCARAMA|HUANCARAY|HUAYANA|KISHUARA|PACOBAMBA|PACUCHA|PAMPACHIRI|POMACOCHA|SAN ANTONIO DE CACHI|SAN JERONIMO|SAN MIGUEL DE CHACCRAMPA|SANTA MARIA DE CHICMO|TALAVERA|TUMAY HUARACA|TURPO|KAQUIABAMBA|JOSE MARIA ARGUEDAS;ANTABAMBA:ANTABAMBA|EL ORO|HUAQUIRCA|JUAN ESPINOZA MEDRANO|OROPESA|PACHACONAS|SABAINO;AYMARAES:CHALHUANCA|CAPAYA|CARAYBAMBA|CHAPIMARCA|COLCABAMBA|COTARUSE|HUAYLLO|JUSTO APU SAHUARAURA|LUCRE|POCOHUANCA|SAN JUAN DE CHACÑA|SAÑAYCA|SORAYA|TAPAIRIHUA|TINTAY|TORAYA|YANACA;COTABAMBAS:TAMBOBAMBA|COTABAMBAS|COYLLURQUI|HAQUIRA|MARA|CHALLHUAHUACHO;CHINCHEROS:CHINCHEROS|ANCO-HUALLO|COCHARCAS|HUACCANA|OCOBAMBA|ONGOY|URANMARCA|RANRACANCHA|ROCCHACC|EL PORVENIR|LOS CHANKAS|AHUAYRO;GRAU:CHUQUIBAMBILLA|CURPAHUASI|GAMARRA|HUAYLLATI|MAMARA|MICAELA BASTIDAS|PATAYPAMPA|PROGRESO|SAN ANTONIO|SANTA ROSA|TURPAY|VILCABAMBA|VIRUNDO|CURASCO~AREQUIPA>AREQUIPA:AREQUIPA|ALTO SELVA ALEGRE|CAYMA|CERRO COLORADO|CHARACATO|CHIGUATA|JACOBO HUNTER|LA JOYA|MARIANO MELGAR|MIRAFLORES|MOLLEBAYA|PAUCARPATA|POCSI|POLOBAYA|QUEQUEÑA|SABANDIA|SACHACA|SAN JUAN DE SIGUAS|SAN JUAN DE TARUCANI|SANTA ISABEL DE SIGUAS|SANTA RITA DE SIGUAS|SOCABAYA|TIABAYA|UCHUMAYO|VITOR|YANAHUARA|YARABAMBA|YURA|JOSE LUIS BUSTAMANTE Y RIVERO;CAMANA:CAMANA|JOSE MARIA QUIMPER|MARIANO NICOLAS VALCARCEL|MARISCAL CACERES|NICOLAS DE PIEROLA|OCOÑA|QUILCA|SAMUEL PASTOR;CARAVELI:CARAVELI|ACARI|ATICO|ATIQUIPA|BELLA UNION|CAHUACHO|CHALA|CHAPARRA|HUANUHUANU|JAQUI|LOMAS|QUICACHA|YAUCA;CASTILLA:APLAO|ANDAGUA|AYO|CHACHAS|CHILCAYMARCA|CHOCO|HUANCARQUI|MACHAGUAY|ORCOPAMPA|PAMPACOLCA|TIPAN|UÑON|URACA|VIRACO;CAYLLOMA:CHIVAY|ACHOMA|CABANACONDE|CALLALLI|CAYLLOMA|COPORAQUE|HUAMBO|HUANCA|ICHUPAMPA|LARI|LLUTA|MACA|MADRIGAL|SAN ANTONIO DE CHUCA|SIBAYO|TAPAY|TISCO|TUTI|YANQUE|MAJES;CONDESUYOS:CHUQUIBAMBA|ANDARAY|CAYARANI|CHICHAS|IRAY|RIO GRANDE|SALAMANCA|YANAQUIHUA;ISLAY:MOLLENDO|COCACHACRA|DEAN VALDIVIA|ISLAY|MEJIA|PUNTA DE BOMBON;LA UNION:COTAHUASI|ALCA|CHARCANA|HUAYNACOTAS|PAMPAMARCA|PUYCA|QUECHUALLA|SAYLA|TAURIA|TOMEPAMPA|TORO~AYACUCHO>HUAMANGA:AYACUCHO|ACOCRO|ACOS VINCHOS|CARMEN ALTO|CHIARA|OCROS|PACAYCASA|QUINUA|SAN JOSE DE TICLLAS|SAN JUAN BAUTISTA|SANTIAGO DE PISCHA|SOCOS|TAMBILLO|VINCHOS|JESUS NAZARENO|ANDRES AVELINO CACERES DORREGARAY;CANGALLO:CANGALLO|CHUSCHI|LOS MOROCHUCOS|MARIA PARADO DE BELLIDO|PARAS|TOTOS;HUANCA SANCOS:SANCOS|CARAPO|SACSAMARCA|SANTIAGO DE LUCANAMARCA;HUANTA:HUANTA|AYAHUANCO|HUAMANGUILLA|IGUAIN|LURICOCHA|SANTILLANA|SIVIA|LLOCHEGUA|CANAYRE|UCHURACCAY|PUCACOLPA|CHACA|PUTIS;LA MAR:SAN MIGUEL|ANCO|AYNA|CHILCAS|CHUNGUI|LUIS CARRANZA|SANTA ROSA|TAMBO|SAMUGARI|ANCHIHUAY|ORONCCOY|UNION PROGRESO|RIO MAGDALENA|NINABAMBA|PATIBAMBA;LUCANAS:PUQUIO|AUCARA|CABANA|CARMEN SALCEDO|CHAVIÑA|CHIPAO|HUAC-HUAS|LARAMATE|LEONCIO PRADO|LLAUTA|LUCANAS|OCAÑA|OTOCA|SAISA|SAN CRISTOBAL|SAN JUAN|SAN PEDRO|SAN PEDRO DE PALCO|SANCOS|SANTA ANA DE HUAYCAHUACHO|SANTA LUCIA;PARINACOCHAS:CORACORA|CHUMPI|CORONEL CASTAÑEDA|PACAPAUSA|PULLO|PUYUSCA|SAN FRANCISCO DE RAVACAYCO|UPAHUACHO;PAUCAR DEL SARA SARA:PAUSA|COLTA|CORCULLA|LAMPA|MARCABAMBA|OYOLO|PARARCA|SAN JAVIER DE ALPABAMBA|SAN JOSE DE USHUA|SARA SARA;SUCRE:QUEROBAMBA|BELEN|CHALCOS|CHILCAYOC|HUACAÑA|MORCOLLA|PAICO|SAN PEDRO DE LARCAY|SAN SALVADOR DE QUIJE|SANTIAGO DE PAUCARAY|SORAS;VICTOR FAJARDO:HUANCAPI|ALCAMENCA|APONGO|ASQUIPATA|CANARIA|CAYARA|COLCA|HUAMANQUIQUIA|HUANCARAYLLA|HUAYA|SARHUA|VILCANCHOS;VILCAS HUAMAN:VILCAS HUAMAN|ACCOMARCA|CARHUANCA|CONCEPCION|HUAMBALPA|INDEPENDENCIA|SAURAMA|VISCHONGO~CAJAMARCA>CAJAMARCA:CAJAMARCA|ASUNCION|CHETILLA|COSPAN|ENCAÑADA|JESUS|LLACANORA|LOS BAÑOS DEL INCA|MAGDALENA|MATARA|NAMORA|SAN JUAN;CAJABAMBA:CAJABAMBA|CACHACHI|CONDEBAMBA|SITACOCHA;CELENDIN:CELENDIN|CHUMUCH|CORTEGANA|HUASMIN|JORGE CHAVEZ|JOSE GALVEZ|MIGUEL IGLESIAS|OXAMARCA|SOROCHUCO|SUCRE|UTCO|LA LIBERTAD DE PALLAN;CHOTA:CHOTA|ANGUIA|CHADIN|CHIGUIRIP|CHIMBAN|CHOROPAMPA|COCHABAMBA|CONCHAN|HUAMBOS|LAJAS|LLAMA|MIRACOSTA|PACCHA|PION|QUEROCOTO|SAN JUAN DE LICUPIS|TACABAMBA|TOCMOCHE|CHALAMARCA;CONTUMAZA:CONTUMAZA|CHILETE|CUPISNIQUE|GUZMANGO|SAN BENITO|SANTA CRUZ DE TOLEDO|TANTARICA|YONAN;CUTERVO:CUTERVO|CALLAYUC|CHOROS|CUJILLO|LA RAMADA|PIMPINGOS|QUEROCOTILLO|SAN ANDRES DE CUTERVO|SAN JUAN DE CUTERVO|SAN LUIS DE LUCMA|SANTA CRUZ|SANTO DOMINGO DE LA CAPILLA|SANTO TOMAS|SOCOTA|TORIBIO CASANOVA;HUALGAYOC:BAMBAMARCA|CHUGUR|HUALGAYOC;JAEN:JAEN|BELLAVISTA|CHONTALI|COLASAY|HUABAL|LAS PIRIAS|POMAHUACA|PUCARA|SALLIQUE|SAN FELIPE|SAN JOSE DEL ALTO|SANTA ROSA;SAN IGNACIO:SAN IGNACIO|CHIRINOS|HUARANGO|LA COIPA|NAMBALLE|SAN JOSE DE LOURDES|TABACONAS;SAN MARCOS:PEDRO GALVEZ|CHANCAY|EDUARDO VILLANUEVA|GREGORIO PITA|ICHOCAN|JOSE MANUEL QUIROZ|JOSE SABOGAL;SAN MIGUEL:SAN MIGUEL|BOLIVAR|CALQUIS|CATILLUC|EL PRADO|LA FLORIDA|LLAPA|NANCHOC|NIEPOS|SAN GREGORIO|SAN SILVESTRE DE COCHAN|TONGOD|UNION AGUA BLANCA;SAN PABLO:SAN PABLO|SAN BERNARDINO|SAN LUIS|TUMBADEN;SANTA CRUZ:SANTA CRUZ|ANDABAMBA|CATACHE|CHANCAYBAÑOS|LA ESPERANZA|NINABAMBA|PULAN|SAUCEPAMPA|SEXI|UTICYACU|YAUYUCAN~CALLAO>CALLAO:CALLAO|BELLAVISTA|CARMEN DE LA LEGUA REYNOSO|LA PERLA|LA PUNTA|VENTANILLA|MI PERU~CUSCO>CUSCO:CUSCO|CCORCA|POROY|SAN JERONIMO|SAN SEBASTIAN|SANTIAGO|SAYLLA|WANCHAQ;ACOMAYO:ACOMAYO|ACOPIA|ACOS|MOSOC LLACTA|POMACANCHI|RONDOCAN|SANGARARA;ANTA:ANTA|ANCAHUASI|CACHIMAYO|CHINCHAYPUJIO|HUAROCONDO|LIMATAMBO|MOLLEPATA|PUCYURA|ZURITE;CALCA:CALCA|COYA|LAMAY|LARES|PISAC|SAN SALVADOR|TARAY|YANATILE;CANAS:YANAOCA|CHECCA|KUNTURKANKI|LANGUI|LAYO|PAMPAMARCA|QUEHUE|TUPAC AMARU;CANCHIS:SICUANI|CHECACUPE|COMBAPATA|MARANGANI|PITUMARCA|SAN PABLO|SAN PEDRO|TINTA;CHUMBIVILCAS:SANTO TOMAS|CAPACMARCA|CHAMACA|COLQUEMARCA|LIVITACA|LLUSCO|QUIÑOTA|VELILLE;ESPINAR:ESPINAR|CONDOROMA|COPORAQUE|OCORURO|PALLPATA|PICHIGUA|SUYCKUTAMBO|ALTO PICHIGUA;LA CONVENCION:SANTA ANA|ECHARATE|HUAYOPATA|MARANURA|OCOBAMBA|QUELLOUNO|QUIMBIRI|SANTA TERESA|VILCABAMBA|PICHARI|INKAWASI|VILLA VIRGEN|VILLA KINTIARINA|MEGANTONI|KUMPIRUSHIATO|CIELO PUNCO|MANITEA|UNION ASHÁNINKA;PARURO:PARURO|ACCHA|CCAPI|COLCHA|HUANOQUITE|OMACHA|PACCARITAMBO|PILLPINTO|YAURISQUE;PAUCARTAMBO:PAUCARTAMBO|CAICAY|CHALLABAMBA|COLQUEPATA|HUANCARANI|KOSÑIPATA;QUISPICANCHI:URCOS|ANDAHUAYLILLAS|CAMANTI|CCARHUAYO|CCATCA|CUSIPATA|HUARO|LUCRE|MARCAPATA|OCONGATE|OROPESA|QUIQUIJANA;URUBAMBA:URUBAMBA|CHINCHERO|HUAYLLABAMBA|MACHUPICCHU|MARAS|OLLANTAYTAMBO|YUCAY~HUANCAVELICA>HUANCAVELICA:HUANCAVELICA|ACOBAMBILLA|ACORIA|CONAYCA|CUENCA|HUACHOCOLPA|HUAYLLAHUARA|IZCUCHACA|LARIA|MANTA|MARISCAL CACERES|MOYA|NUEVO OCCORO|PALCA|PILCHACA|VILCA|YAULI|ASCENSION|HUANDO;ACOBAMBA:ACOBAMBA|ANDABAMBA|ANTA|CAJA|MARCAS|PAUCARA|POMACOCHA|ROSARIO;ANGARAES:LIRCAY|ANCHONGA|CALLANMARCA|CCOCHACCASA|CHINCHO|CONGALLA|HUANCA-HUANCA|HUAYLLAY GRANDE|JULCAMARCA|SAN ANTONIO DE ANTAPARCO|SANTO TOMAS DE PATA|SECCLLA;CASTROVIRREYNA:CASTROVIRREYNA|ARMA|AURAHUA|CAPILLAS|CHUPAMARCA|COCAS|HUACHOS|HUAMATAMBO|MOLLEPAMPA|SAN JUAN|SANTA ANA|TANTARA|TICRAPO;CHURCAMPA:CHURCAMPA|ANCO|CHINCHIHUASI|EL CARMEN|LA MERCED|LOCROJA|PAUCARBAMBA|SAN MIGUEL DE MAYOCC|SAN PEDRO DE CORIS|PACHAMARCA|COSME;HUAYTARA:HUAYTARA|AYAVI|CORDOVA|HUAYACUNDO ARMA|LARAMARCA|OCOYO|PILPICHACA|QUERCO|QUITO-ARMA|SAN ANTONIO DE CUSICANCHA|SAN FRANCISCO DE SANGAYAICO|SAN ISIDRO|SANTIAGO DE CHOCORVOS|SANTIAGO DE QUIRAHUARA|SANTO DOMINGO DE CAPILLAS|TAMBO;TAYACAJA:PAMPAS|ACOSTAMBO|ACRAQUIA|AHUAYCHA|COLCABAMBA|DANIEL HERNANDEZ|HUACHOCOLPA|HUARIBAMBA|ÑAHUIMPUQUIO|PAZOS|QUISHUAR|SALCABAMBA|SALCAHUASI|SAN MARCOS DE ROCCHAC|SURCUBAMBA|TINTAY PUNCU|QUICHUAS|ANDAYMARCA|ROBLE|PICHOS|SANTIAGO DE TUCUMA|LAMBRAS|COCHABAMBA~HUANUCO>HUANUCO:HUANUCO|AMARILIS|CHINCHAO|CHURUBAMBA|MARGOS|QUISQUI|SAN FRANCISCO DE CAYRAN|SAN PEDRO DE CHAULAN|SANTA MARIA DEL VALLE|YARUMAYO|PILLCO MARCA|YACUS|SAN PABLO DE PILLAO;AMBO:AMBO|CAYNA|COLPAS|CONCHAMARCA|HUACAR|SAN FRANCISCO|SAN RAFAEL|TOMAY KICHWA;DOS DE MAYO:LA UNION|CHUQUIS|MARIAS|PACHAS|QUIVILLA|RIPAN|SHUNQUI|SILLAPATA|YANAS;HUACAYBAMBA:HUACAYBAMBA|CANCHABAMBA|COCHABAMBA|PINRA;HUAMALIES:LLATA|ARANCAY|CHAVIN DE PARIARCA|JACAS GRANDE|JIRCAN|MIRAFLORES|MONZON|PUNCHAO|PUÑOS|SINGA|TANTAMAYO;LEONCIO PRADO:RUPA-RUPA|DANIEL ALOMIAS ROBLES|HERMILIO VALDIZAN|JOSE CRESPO Y CASTILLO|LUYANDO|MARIANO DAMASO BERAUN|PUCAYACU|CASTILLO GRANDE|PUEBLO NUEVO|SANTO DOMINGO DE ANDA;MARAÑON:HUACRACHUCO|CHOLON|SAN BUENAVENTURA|LA MORADA|SANTA ROSA DE ALTO YANAJANCA;PACHITEA:PANAO|CHAGLLA|MOLINO|UMARI;PUERTO INCA:PUERTO INCA|CODO DEL POZUZO|HONORIA|TOURNAVISTA|YUYAPICHIS;LAURICOCHA:JESUS|BAÑOS|JIVIA|QUEROPALCA|RONDOS|SAN FRANCISCO DE ASIS|SAN MIGUEL DE CAURI;YAROWILCA:CHAVINILLO|CAHUAC|CHACABAMBA|APARICIO POMARES|JACAS CHICO|OBAS|PAMPAMARCA|CHORAS~ICA>ICA:ICA|LA TINGUIÑA|LOS AQUIJES|OCUCAJE|PACHACUTEC|PARCONA|PUEBLO NUEVO|SALAS|SAN JOSE DE LOS MOLINOS|SAN JUAN BAUTISTA|SANTIAGO|SUBTANJALLA|TATE|YAUCA DEL ROSARIO;CHINCHA:CHINCHA ALTA|ALTO LARAN|CHAVIN|CHINCHA BAJA|EL CARMEN|GROCIO PRADO|PUEBLO NUEVO|SAN JUAN DE YANAC|SAN PEDRO DE HUACARPANA|SUNAMPE|TAMBO DE MORA;NAZCA:NAZCA|CHANGUILLO|EL INGENIO|MARCONA|VISTA ALEGRE;PALPA:PALPA|LLIPATA|RIO GRANDE|SANTA CRUZ|TIBILLO;PISCO:PISCO|HUANCANO|HUMAY|INDEPENDENCIA|PARACAS|SAN ANDRES|SAN CLEMENTE|TUPAC AMARU INCA~JUNIN>HUANCAYO:HUANCAYO|CARHUACALLANGA|CHACAPAMPA|CHICCHE|CHILCA|CHONGOS ALTO|CHUPURO|COLCA|CULLHUAS|EL TAMBO|HUACRAPUQUIO|HUALHUAS|HUANCAN|HUASICANCHA|HUAYUCACHI|INGENIO|PARIAHUANCA|PILCOMAYO|PUCARA|QUICHUAY|QUILCAS|SAN AGUSTIN|SAN JERONIMO DE TUNAN|SAÑO|SAPALLANGA|SICAYA|SANTO DOMINGO DE ACOBAMBA|VIQUES;CONCEPCION:CONCEPCION|ACO|ANDAMARCA|CHAMBARA|COCHAS|COMAS|HEROINAS TOLEDO|MANZANARES|MARISCAL CASTILLA|MATAHUASI|MITO|NUEVE DE JULIO|ORCOTUNA|SAN JOSE DE QUERO|SANTA ROSA DE OCOPA;CHANCHAMAYO:CHANCHAMAYO|PERENE|PICHANAQUI|SAN LUIS DE SHUARO|SAN RAMON|VITOC;JAUJA:JAUJA|ACOLLA|APATA|ATAURA|CANCHAYLLO|CURICACA|EL MANTARO|HUAMALI|HUARIPAMPA|HUERTAS|JANJAILLO|JULCAN|LEONOR ORDOÑEZ|LLOCLLAPAMPA|MARCO|MASMA|MASMA CHICCHE|MOLINOS|MONOBAMBA|MUQUI|MUQUIYAUYO|PACA|PACCHA|PANCAN|PARCO|POMACANCHA|RICRAN|SAN LORENZO|SAN PEDRO DE CHUNAN|SAUSA|SINCOS|TUNAN MARCA|YAULI|YAUYOS;JUNIN:JUNIN|CARHUAMAYO|ONDORES|ULCUMAYO;SATIPO:SATIPO|COVIRIALI|LLAYLLA|MAZAMARI|PAMPA HERMOSA|PANGOA|RIO NEGRO|RIO TAMBO|VIZCATAN DEL ENE;TARMA:TARMA|ACOBAMBA|HUARICOLCA|HUASAHUASI|LA UNION|PALCA|PALCAMAYO|SAN PEDRO DE CAJAS|TAPO;YAULI:LA OROYA|CHACAPALPA|HUAY-HUAY|MARCAPOMACOCHA|MOROCOCHA|PACCHA|SANTA BARBARA DE CARHUACAYAN|SANTA ROSA DE SACCO|SUITUCANCHA|YAULI;CHUPACA:CHUPACA|AHUAC|CHONGOS BAJO|HUACHAC|HUAMANCACA CHICO|SAN JUAN DE YSCOS|SAN JUAN DE JARPA|TRES DE DICIEMBRE|YANACANCHA~LA LIBERTAD>TRUJILLO:TRUJILLO|EL PORVENIR|FLORENCIA DE MORA|HUANCHACO|LA ESPERANZA|LAREDO|MOCHE|POROTO|SALAVERRY|SIMBAL|VICTOR LARCO HERRERA;ASCOPE:ASCOPE|CHICAMA|CHOCOPE|MAGDALENA DE CAO|PAIJAN|RAZURI|SANTIAGO DE CAO|CASA GRANDE;BOLIVAR:BOLIVAR|BAMBAMARCA|CONDORMARCA|LONGOTEA|UCHUMARCA|UCUNCHA;CHEPEN:CHEPEN|PACANGA|PUEBLO NUEVO;JULCAN:JULCAN|CALAMARCA|CARABAMBA|HUASO;OTUZCO:OTUZCO|AGALLPAMPA|CHARAT|HUARANCHAL|LA CUESTA|MACHE|PARANDAY|SALPO|SINSICAP|USQUIL;PACASMAYO:SAN PEDRO DE LLOC|GUADALUPE|JEQUETEPEQUE|PACASMAYO|SAN JOSE;PATAZ:TAYABAMBA|BULDIBUYO|CHILLIA|HUANCASPATA|HUAYLILLAS|HUAYO|ONGON|PARCOY|PATAZ|PIAS|SANTIAGO DE CHALLAS|TAURIJA|URPAY;SANCHEZ CARRION:HUAMACHUCO|CHUGAY|COCHORCO|CURGOS|MARCABAL|SANAGORAN|SARIN|SARTIMBAMBA;SANTIAGO DE CHUCO:SANTIAGO DE CHUCO|ANGASMARCA|CACHICADAN|MOLLEBAMBA|MOLLEPATA|QUIRUVILCA|SANTA CRUZ DE CHUCA|SITABAMBA;GRAN CHIMU:CASCAS|LUCMA|MARMOT|SAYAPULLO;VIRU:VIRU|CHAO|GUADALUPITO~LAMBAYEQUE>CHICLAYO:CHICLAYO|CHONGOYAPE|ETEN|ETEN PUERTO|JOSE LEONARDO ORTIZ|LA VICTORIA|LAGUNAS|MONSEFU|NUEVA ARICA|OYOTUN|PICSI|PIMENTEL|REQUE|SANTA ROSA|SAÑA|CAYALTI|PATAPO|POMALCA|PUCALA|TUMAN;FERREÑAFE:FERREÑAFE|CAÑARIS|INCAHUASI|MANUEL ANTONIO MESONES MURO|PITIPO|PUEBLO NUEVO;LAMBAYEQUE:LAMBAYEQUE|CHOCHOPE|ILLIMO|JAYANCA|MOCHUMI|MORROPE|MOTUPE|OLMOS|PACORA|SALAS|SAN JOSE|TUCUME~LIMA>LIMA:LIMA|ANCON|ATE|BARRANCO|BREÑA|CARABAYLLO|CHACLACAYO|CHORRILLOS|CIENEGUILLA|COMAS|EL AGUSTINO|INDEPENDENCIA|JESUS MARIA|LA MOLINA|LA VICTORIA|LINCE|LOS OLIVOS|LURIGANCHO|LURIN|MAGDALENA DEL MAR|PUEBLO LIBRE|MIRAFLORES|PACHACAMAC|PUCUSANA|PUENTE PIEDRA|PUNTA HERMOSA|PUNTA NEGRA|RIMAC|SAN BARTOLO|SAN BORJA|SAN ISIDRO|SAN JUAN DE LURIGANCHO|SAN JUAN DE MIRAFLORES|SAN LUIS|SAN MARTIN DE PORRES|SAN MIGUEL|SANTA ANITA|SANTA MARIA DEL MAR|SANTA ROSA|SANTIAGO DE SURCO|SURQUILLO|VILLA EL SALVADOR|VILLA MARIA DEL TRIUNFO|SANTA MARIA DE HUACHIPA;BARRANCA:BARRANCA|PARAMONGA|PATIVILCA|SUPE|SUPE PUERTO;CAJATAMBO:CAJATAMBO|COPA|GORGOR|HUANCAPON|MANAS;CANTA:CANTA|ARAHUAY|HUAMANTANGA|HUAROS|LACHAQUI|SAN BUENAVENTURA|SANTA ROSA DE QUIVES;CAÑETE:SAN VICENTE DE CAÑETE|ASIA|CALANGO|CERRO AZUL|CHILCA|COAYLLO|IMPERIAL|LUNAHUANA|MALA|NUEVO IMPERIAL|PACARAN|QUILMANA|SAN ANTONIO|SAN LUIS|SANTA CRUZ DE FLORES|ZUÑIGA;HUARAL:HUARAL|ATAVILLOS ALTO|ATAVILLOS BAJO|AUCALLAMA|CHANCAY|IHUARI|LAMPIAN|PACARAOS|SAN MIGUEL DE ACOS|SANTA CRUZ DE ANDAMARCA|SUMBILCA|VEINTISIETE DE NOVIEMBRE;HUAROCHIRI:MATUCANA|ANTIOQUIA|CALLAHUANCA|CARAMPOMA|CHICLA|CUENCA|HUACHUPAMPA|HUANZA|HUAROCHIRI|LAHUAYTAMBO|LANGA|LARAOS|MARIATANA|RICARDO PALMA|SAN ANDRES DE TUPICOCHA|SAN ANTONIO|SAN BARTOLOME|SAN DAMIAN|SAN JUAN DE IRIS|SAN JUAN DE TANTARANCHE|SAN LORENZO DE QUINTI|SAN MATEO|SAN MATEO DE OTAO|SAN PEDRO DE CASTA|SAN PEDRO DE HUANCAYRE|SANGALLAYA|SANTA CRUZ DE COCACHACRA|SANTA EULALIA|SANTIAGO DE ANCHUCAYA|SANTIAGO DE TUNA|SANTO DOMINGO DE LOS OLLEROS|SURCO;HUAURA:HUACHO|AMBAR|CALETA DE CARQUIN|CHECRAS|HUALMAY|HUAURA|LEONCIO PRADO|PACCHO|SANTA LEONOR|SANTA MARIA|SAYAN|VEGUETA;OYON:OYON|ANDAJES|CAUJUL|COCHAMARCA|NAVAN|PACHANGARA;YAUYOS:YAUYOS|ALIS|AYAUCA|AYAVIRI|AZANGARO|CACRA|CARANIA|CATAHUASI|CHOCOS|COCHAS|COLONIA|HONGOS|HUAMPARA|HUANCAYA|HUANGASCAR|HUANTAN|HUAÑEC|LARAOS|LINCHA|MADEAN|MIRAFLORES|OMAS|PUTINZA|QUINCHES|QUINOCAY|SAN JOAQUIN|SAN PEDRO DE PILAS|TANTA|TAURIPAMPA|TOMAS|TUPE|VIÑAC|VITIS~LORETO>MAYNAS:IQUITOS|ALTO NANAY|FERNANDO LORES|INDIANA|LAS AMAZONAS|MAZAN|NAPO|PUNCHANA|PUTUMAYO|TORRES CAUSANA|BELEN|SAN JUAN BAUTISTA|TENIENTE MANUEL CLAVERO;ALTO AMAZONAS:YURIMAGUAS|BALSAPUERTO|JEBEROS|LAGUNAS|SANTA CRUZ|TENIENTE CESAR LOPEZ ROJAS;LORETO:NAUTA|PARINARI|TIGRE|TROMPETEROS|URARINAS;MARISCAL RAMON CASTILLA:RAMON CASTILLA|PEBAS|YAVARI|SAN PABLO;REQUENA:REQUENA|ALTO TAPICHE|CAPELO|EMILIO SAN MARTIN|MAQUIA|PUINAHUA|SAQUENA|SOPLIN|TAPICHE|JENARO HERRERA|YAQUERANA;UCAYALI:CONTAMANA|INAHUAYA|PADRE MARQUEZ|PAMPA HERMOSA|SARAYACU|VARGAS GUERRA;DATEM DEL MARAÑON:BARRANCA|CAHUAPANAS|MANSERICHE|MORONA|PASTAZA|ANDOAS;PUTUMAYO:PUTUMAYO|ROSA PANDURO|TENIENTE MANUEL CLAVERO|YAGUAS~MADRE DE DIOS>TAMBOPATA:TAMBOPATA|INAMBARI|LAS PIEDRAS|LABERINTO;MANU:MANU|FITZCARRALD|MADRE DE DIOS|HUEPETUHE;TAHUAMANU:IÑAPARI|IBERIA|TAHUAMANU~MOQUEGUA>MARISCAL NIETO:MOQUEGUA|CARUMAS|CUCHUMBAYA|SAMEGUA|SAN CRISTOBAL|TORATA|SAN ANTONIO;GENERAL SANCHEZ CERRO:OMATE|CHOJATA|COALAQUE|ICHUÑA|LA CAPILLA|LLOQUE|MATALAQUE|PUQUINA|QUINISTAQUILLAS|UBINAS|YUNGA;ILO:ILO|EL ALGARROBAL|PACOCHA~PASCO>PASCO:CHAUPIMARCA|HUACHON|HUARIACA|HUAYLLAY|NINACACA|PALLANCHACRA|PAUCARTAMBO|SAN FRANCISCO DE ASIS DE YARUSYACAN|SIMON BOLIVAR|TICLACAYAN|TINYAHUARCO|VICCO|YANACANCHA;DANIEL ALCIDES CARRION:YANAHUANCA|CHACAYAN|GOYLLARISQUIZGA|PAUCAR|SAN PEDRO DE PILLAO|SANTA ANA DE TUSI|TAPUC|VILCABAMBA;OXAPAMPA:OXAPAMPA|CHONTABAMBA|HUANCABAMBA|PALCAZU|POZUZO|PUERTO BERMUDEZ|VILLA RICA|CONSTITUCION~PIURA>PIURA:PIURA|CASTILLA|CATACAOS|CURA MORI|EL TALLAN|LA ARENA|LA UNION|LAS LOMAS|TAMBO GRANDE|VEINTISEIS DE OCTUBRE;AYABACA:AYABACA|FRIAS|JILILI|LAGUNAS|MONTERO|PACAIPAMPA|PAIMAS|SAPILLICA|SICCHEZ|SUYO;HUANCABAMBA:HUANCABAMBA|CANCHAQUE|EL CARMEN DE LA FRONTERA|HUARMACA|LALAQUIZ|SAN MIGUEL DE EL FAIQUE|SONDOR|SONDORILLO;MORROPON:CHULUCANAS|BUENOS AIRES|CHALACO|LA MATANZA|MORROPON|SALITRAL|SAN JUAN DE BIGOTE|SANTA CATALINA DE MOSSA|SANTO DOMINGO|YAMANGO;PAITA:PAITA|AMOTAPE|ARENAL|COLAN|LA HUACA|TAMARINDO|VICHAYAL;SULLANA:SULLANA|BELLAVISTA|IGNACIO ESCUDERO|LANCONES|MARCAVELICA|MIGUEL CHECA|QUERECOTILLO|SALITRAL;TALARA:PARIÑAS|EL ALTO|LA BREA|LOBITOS|LOS ORGANOS|MANCORA;SECHURA:SECHURA|BELLAVISTA DE LA UNION|BERNAL|CRISTO NOS VALGA|VICE|RINCONADA LLICUAR~PUNO>PUNO:PUNO|ACORA|AMANTANI|ATUNCOLLA|CAPACHICA|CHUCUITO|COATA|HUATA|MAÑAZO|PAUCARCOLLA|PICHACANI|PLATERIA|SAN ANTONIO|TIQUILLACA|VILQUE;AZANGARO:AZANGARO|ACHAYA|ARAPA|ASILLO|CAMINACA|CHUPA|JOSE DOMINGO CHOQUEHUANCA|MUÑANI|POTONI|SAMAN|SAN ANTON|SAN JOSE|SAN JUAN DE SALINAS|SANTIAGO DE PUPUJA|TIRAPATA;CARABAYA:MACUSANI|AJOYANI|AYAPATA|COASA|CORANI|CRUCERO|ITUATA|OLLACHEA|SAN GABAN|USICAYOS;CHUCUITO:JULI|DESAGUADERO|HUACULLANI|KELLUYO|PISACOMA|POMATA|ZEPITA;EL COLLAO:ILAVE|CAPAZO|PILCUYO|SANTA ROSA|CONDURIRI;HUANCANE:HUANCANE|COJATA|HUATASANI|INCHUPALLA|PUSI|ROSASPATA|TARACO|VILQUE CHICO;LAMPA:LAMPA|CABANILLA|CALAPUJA|NICASIO|OCUVIRI|PALCA|PARATIA|PUCARA|SANTA LUCIA|VILAVILA;MELGAR:AYAVIRI|ANTAUTA|CUPI|LLALLI|MACARI|NUÑOA|ORURILLO|SANTA ROSA|UMACHIRI;MOHO:MOHO|CONIMA|HUAYRAPATA|TILALI;SAN ANTONIO DE PUTINA:PUTINA|ANANEA|PEDRO VILCA APAZA|QUILCAPUNCU|SINA;SAN ROMAN:JULIACA|CABANA|CABANILLAS|CARACOTO|SAN MIGUEL;SANDIA:SANDIA|CUYOCUYO|LIMBANI|PATAMBUCO|PHARA|QUIACA|SAN JUAN DEL ORO|YANAHUAYA|ALTO INAMBARI|SAN PEDRO DE PUTINA PUNCO;YUNGUYO:YUNGUYO|ANAPIA|COPANI|CUTURAPI|OLLARAYA|TINICACHI|UNICACHI~SAN MARTIN>MOYOBAMBA:MOYOBAMBA|CALZADA|HABANA|JEPELACIO|SORITOR|YANTALO;BELLAVISTA:BELLAVISTA|ALTO BIAVO|BAJO BIAVO|HUALLAGA|SAN PABLO|SAN RAFAEL;EL DORADO:SAN JOSE DE SISA|AGUA BLANCA|SAN MARTIN|SANTA ROSA|SHATOJA;HUALLAGA:SAPOSOA|ALTO SAPOSOA|EL ESLABON|PISCOYACU|SACANCHE|TINGO DE SAPOSOA;LAMAS:LAMAS|ALONSO DE ALVARADO|BARRANQUITA|CAYNARACHI|CUÑUMBUQUI|PINTO RECODO|RUMISAPA|SAN ROQUE DE CUMBAZA|SHANAO|TABALOSOS|ZAPATERO;MARISCAL CACERES:JUANJUI|CAMPANILLA|HUICUNGO|PACHIZA|PAJARILLO;PICOTA:PICOTA|BUENOS AIRES|CASPISAPA|PILLUANA|PUCACACA|SAN CRISTOBAL|SAN HILARION|SHAMBOYACU|TINGO DE PONASA|TRES UNIDOS;RIOJA:RIOJA|AWAJUN|ELIAS SOPLIN VARGAS|NUEVA CAJAMARCA|PARDO MIGUEL|POSIC|SAN FERNANDO|YORONGOS|YURACYACU;SAN MARTIN:TARAPOTO|ALBERTO LEVEAU|CACATACHI|CHAZUTA|CHIPURANA|EL PORVENIR|HUIMBAYOC|JUAN GUERRA|LA BANDA DE SHILCAYO|MORALES|PAPAPLAYA|SAN ANTONIO|SAUCE|SHAPAJA;TOCACHE:TOCACHE|NUEVO PROGRESO|POLVORA|SHUNTE|UCHIZA|SANTA LUCIA~TACNA>TACNA:TACNA|ALTO DE LA ALIANZA|CALANA|CIUDAD NUEVA|INCLAN|PACHIA|PALCA|POCOLLAY|SAMA|CORONEL GREGORIO ALBARRACIN LANCHIPA|LA YARADA LOS PALOS;CANDARAVE:CANDARAVE|CAIRANI|CAMILACA|CURIBAYA|HUANUARA|QUILAHUANI;JORGE BASADRE:LOCUMBA|ILABAYA|ITE;TARATA:TARATA|HEROES ALBARRACIN CHUCATAMANI|ESTIQUE|ESTIQUE-PAMPA|SITAJARA|SUSAPAYA|TARUCACHI|TICACO~TUMBES>TUMBES:TUMBES|CORRALES|LA CRUZ|PAMPAS DE HOSPITAL|SAN JACINTO|SAN JUAN DE LA VIRGEN;CONTRALMIRANTE VILLAR:ZORRITOS|CASITAS|CANOAS DE PUNTA SAL;ZARUMILLA:ZARUMILLA|AGUAS VERDES|MATAPALO|PAPAYAL~UCAYALI>CORONEL PORTILLO:CALLERIA|CAMPOVERDE|IPARIA|MASISEA|YARINACOCHA|NUEVA REQUENA|MANANTAY;ATALAYA:RAYMONDI|SEPAHUA|TAHUANIA|YURUA;PADRE ABAD:PADRE ABAD|IRAZOLA|CURIMANA|NESHUYA|ALEXANDER VON HUMBOLDT|HUIPOCA|BOQUERON;PURUS:PURUS';
  const UBIGEO = (() => {
    const o = {};
    for (const d of UBIGEO_RAW.split('~')) {
      const [dep, rest] = d.split('>'); o[dep] = {};
      for (const pr of rest.split(';')) { const [prov, ds] = pr.split(':'); o[dep][prov] = ds.split('|'); }
    }
    return o;
  })();
  const norm = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const slugify = (v) => norm(v).replace(/ /g, '-');
  const ACCENTS = { 'JESUS MARIA': 'Jesús María', 'RIMAC': 'Rímac', 'LURIN': 'Lurín', 'ANCON': 'Ancón', 'SAN MARTIN DE PORRES': 'San Martín de Porres', 'VILLA MARIA DEL TRIUNFO': 'Villa María del Triunfo', 'SANTA MARIA DEL MAR': 'Santa María del Mar', 'SANTA MARIA DE HUACHIPA': 'Santa María de Huachipa', 'MI PERU': 'Mi Perú', 'PERU': 'Perú', 'APURIMAC': 'Apurímac', 'HUANUCO': 'Huánuco', 'JUNIN': 'Junín', 'SAN MARTIN': 'San Martín', 'CANETE': 'Cañete', 'HUAURA': 'Huaura', 'CHICLAYO': 'Chiclayo', 'CUSCO': 'Cusco' };
  const pretty = (v) => ACCENTS[v] || String(v).toLowerCase().split(' ').map((w, i) => (i && /^(de|del|la|las|los|y|el|e)$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
  const DIST_INDEX = (() => {
    const m = new Map();
    for (const [dep, provs] of Object.entries(UBIGEO)) for (const [prov, ds] of Object.entries(provs)) for (const d of ds) {
      const k = norm(d); if (!m.has(k)) m.set(k, []); m.get(k).push({ dep, prov, name: d });
    }
    return m;
  })();
  /** Partes de ubicación ("Chacarilla, Santiago de Surco, Lima") → distrito/provincia/departamento. */
  function resolveLocation(parts, hint) {
    const ns = parts.map(norm);
    for (let i = 0; i < ns.length; i++) {
      const cands = DIST_INDEX.get(ns[i]); if (!cands) continue;
      // si la parte es la provincia/ciudad final y hay otra parte antes que no es distrito, sigue siendo válida
      let pick = hint && hint.prov ? cands.find((c) => c.prov === hint.prov && c.dep === hint.dep) : null;
      if (!pick) pick = cands.find((c) => ns.slice(i + 1).some((x) => x === norm(c.prov) || x === norm(c.dep)));
      if (!pick && hint && hint.dep) pick = cands.find((c) => c.dep === hint.dep);
      if (!pick) pick = cands.find((c) => c.dep === 'LIMA' || c.dep === 'CALLAO') || cands[0];
      return { district: pretty(pick.name), province: pretty(pick.prov), department: pretty(pick.dep), neighborhood: parts.slice(0, i).join(', ') || null };
    }
    return null;
  }

  const cfg = Object.assign({}, DEFAULT_CFG, GM_getValue(CFG_KEY, {}));
  const saveCfg = () => GM_setValue(CFG_KEY, cfg);
  // Migración v1 → v2: se eliminan los antiguos topes por defecto (30 páginas / 40 fichas)
  if ((cfg.cfgVersion || 1) < 2) {
    if (cfg.maxPages === 30) cfg.maxPages = 0;
    if (cfg.detailLimit === 40) cfg.detailLimit = 0;
    cfg.cfgVersion = 2; saveCfg();
  }
  // Migración v2 → v3: reemplaza la URL de ejemplo por el tablero desplegado
  if (cfg.cfgVersion < 3) {
    if (!cfg.dashboardUrl || /urbania-dashboard\.vercel\.app/.test(cfg.dashboardUrl)) cfg.dashboardUrl = DEFAULT_CFG.dashboardUrl;
    cfg.cfgVersion = 3; saveCfg();
  }
  // Migración v3 → v4: lectura en paralelo; la antigua pausa de 1,2 s entre páginas ya no aplica.
  if (cfg.cfgVersion < 4) {
    cfg.delayMs = DEFAULT_CFG.delayMs; cfg.speed = DEFAULT_CFG.speed;
    cfg.cfgVersion = 4; saveCfg();
  }

  /* =========================================================================
   * 1. UTILIDADES
   * ========================================================================= */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (ms) => ms + Math.round(Math.random() * ms * 0.5);
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const nowISO = () => new Date().toISOString();
  const $ = (root, sel) => { try { return root.querySelector(sel); } catch { return null; } };
  const $$ = (root, sel) => { try { return Array.from(root.querySelectorAll(sel)); } catch { return []; } };
  const txt = (el) => clean(el ? el.textContent : '');
  const abs = (href) => { try { return new URL(href, location.origin).href; } catch { return null; } };

  /** Convierte "1,250,000.50" / "1.250.000" / "120,5" a número. */
  function parseNumber(raw) {
    if (raw == null) return null;
    let s = String(raw).replace(/[^\d.,]/g, '');
    if (!s) return null;
    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');
    if (lastDot > -1 && lastComma > -1) {
      const dec = lastDot > lastComma ? '.' : ',';
      const thou = dec === '.' ? ',' : '.';
      s = s.split(thou).join('').replace(dec, '.');
    } else if (lastComma > -1 || lastDot > -1) {
      const sep = lastComma > -1 ? ',' : '.';
      const parts = s.split(sep);
      // separador de miles si todos los grupos posteriores tienen 3 dígitos
      if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) s = parts.join('');
      else s = parts.join('.');
    }
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : null;
  }

  function detectCurrency(s) {
    if (!s) return null;
    if (/US\$|USD|U\$S|\$\s?\d|dólar|dolar/i.test(s)) return 'USD';
    if (/S\/\.?|PEN|soles?\b/i.test(s)) return 'PEN';
    return null;
  }

  /** "S/ 450,000" → {amount: 450000, currency:'PEN'} */
  function parsePrice(s) {
    s = clean(s);
    if (!s) return null;
    if (/consultar|a convenir/i.test(s)) return { amount: null, currency: null, text: s };
    const m = s.match(/(US\$|USD|U\$S|S\/\.?|PEN|\$)\s*([\d][\d.,]*)/i) || s.match(/([\d][\d.,]{3,})\s*(USD|PEN|soles|d[oó]lares)/i);
    if (!m) return null;
    const cur = detectCurrency(m[1]) || detectCurrency(m[2]) || detectCurrency(s);
    const amount = parseNumber(/\d/.test(m[2]) ? m[2] : m[1]);
    return amount ? { amount, currency: cur, text: s } : null;
  }

  function slugToTitle(slug) {
    return (slug || '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  const TYPES = [
    ['departamento', /departamento|dpto|depa\b|flat|duplex|dúplex|penthouse|triplex/i],
    ['casa', /\bcasas?\b|casa de campo|chalet/i],
    ['terreno', /terreno|lote/i],
    ['oficina', /oficina/i],
    ['local comercial', /local(es)? comercial|local\b|tienda/i],
    ['local industrial', /industrial|almac[eé]n|galp[oó]n|nave/i],
    ['habitación', /habitaci[oó]n|cuarto/i],
    ['casa de playa', /playa/i],
    ['edificio', /edificio/i],
    ['estacionamiento', /cochera|estacionamiento/i],
  ];
  function inferType(...texts) {
    const t = texts.filter(Boolean).join(' ');
    // las casas de playa primero porque contienen "casa"
    if (/casa de playa/i.test(t)) return 'casa de playa';
    for (const [name, re] of TYPES) if (re.test(t)) return name;
    return null;
  }
  function inferOperation(...texts) {
    const t = texts.filter(Boolean).join(' ').toLowerCase();
    if (/alquiler|alquilar|arriendo|renta\b|\/al[a-z]*clapin|temporal/.test(t)) return 'alquiler';
    if (/venta|vender|comprar|\/ve[a-z]*clapin|traspaso/.test(t)) return 'venta';
    return null;
  }

  function idFromUrl(url) {
    const m = (url || '').match(/-(\d{5,})\.html/) || (url || '').match(/(\d{6,})/);
    return m ? m[1] : null;
  }

  /** Extrae área, dormitorios, baños, estacionamientos, antigüedad de un texto libre. */
  function parseFeatures(textOrList) {
    const items = Array.isArray(textOrList) ? textOrList.map(clean) : [clean(textOrList)];
    const out = {};
    for (const raw of items) {
      const t = raw.toLowerCase();
      let m;
      // Áreas
      const areaRe = /([\d][\d.,]*)\s*(m²|m2|mts2?|metros|m\b)\s*([a-zá-ú.]*)/gi;
      while ((m = areaRe.exec(raw))) {
        const v = parseNumber(m[1]);
        if (!v || v > 1e7) continue;
        const qual = (m[3] || '') + ' ' + t.slice(Math.max(0, m.index - 25), m.index);
        if (/cub|tech|constr|const|edif|útil|util/i.test(qual)) out.areaBuilt = out.areaBuilt || v;
        else if (/tot|terr/i.test(qual)) out.areaTotal = out.areaTotal || v;
        else out.area = out.area || v;
      }
      if ((m = t.match(/(\d+)\s*(dorm|habitac|hab\.?|rec[aá]mara|cuartos?)/))) out.bedrooms = out.bedrooms ?? +m[1];
      if ((m = t.match(/(\d+)\s*(baños?|banos?|bañ)/))) out.bathrooms = out.bathrooms ?? +m[1];
      if ((m = t.match(/(\d+)\s*(medios? baños?|1\/2 baño)/))) out.halfBathrooms = out.halfBathrooms ?? +m[1];
      if ((m = t.match(/(\d+)\s*(estac|coch|parq|garaj)/))) out.parking = out.parking ?? +m[1];
      if ((m = t.match(/(\d+)\s*(ambientes?|amb\.)/))) out.rooms = out.rooms ?? +m[1];
      if (/a estrenar|estreno|en construcci[oó]n|en planos?/.test(t)) out.ageYears = out.ageYears ?? 0;
      if ((m = t.match(/(\d+)\s*años?(\s*de antig|\s*antig)?/)) && /antig/.test(t)) out.ageYears = out.ageYears ?? +m[1];
      if ((m = t.match(/antig[üu]edad[:\s]*(\d+)/))) out.ageYears = out.ageYears ?? +m[1];
      if ((m = t.match(/piso\s*(\d+)/))) out.floor = out.floor ?? +m[1];
    }
    if (out.areaTotal == null && out.area != null) out.areaTotal = out.area;
    delete out.area;
    return out;
  }

  /** "Publicado hace 3 días" → 3 */
  function parsePostedDays(s) {
    const t = clean(s).toLowerCase();
    if (!t) return null;
    if (/publicado hoy|\bhoy\b/.test(t)) return 0;
    if (/ayer/.test(t)) return 1;
    const m = t.match(/hace\s+(más de\s+)?(\d+|un|una)\s+(minuto|hora|d[ií]a|semana|mes|año)/);
    if (!m) return null;
    const n = /un/.test(m[2]) ? 1 : +m[2];
    const mult = { minuto: 0, hora: 0, 'día': 1, 'dia': 1, semana: 7, mes: 30, 'año': 365 }[m[3]] ?? 1;
    return n * mult;
  }

  /* =========================================================================
   * 2. EXTRACCIÓN DESDE JSON EMBEBIDO (estado precargado de la plataforma)
   * ========================================================================= */
  function collectPostingObjects(root, out = [], depth = 0, seen = new Set()) {
    if (!root || typeof root !== 'object' || depth > 14 || seen.has(root)) return out;
    seen.add(root);
    if (Array.isArray(root)) { for (const x of root) collectPostingObjects(x, out, depth + 1, seen); return out; }
    if ((root.postingId || root.posting_id) && (root.priceOperationTypes || root.title || root.url)) { out.push(root); return out; }
    for (const k in root) {
      const v = root[k];
      if (v && typeof v === 'object') collectPostingObjects(v, out, depth + 1, seen);
    }
    return out;
  }

  function extractJsonBlobs(doc) {
    const blobs = [];
    for (const s of $$(doc, 'script')) {
      const code = s.textContent || '';
      if (!code || code.length < 50) continue;
      if (s.type === 'application/ld+json') {
        try { blobs.push({ kind: 'ldjson', data: JSON.parse(code) }); } catch { /* ignore */ }
        continue;
      }
      if (s.id === '__NEXT_DATA__') {
        try { blobs.push({ kind: 'next', data: JSON.parse(code) }); } catch { /* ignore */ }
        continue;
      }
      if (/postingId|__PRELOADED_STATE__|listPostings/.test(code)) {
        // Busca asignaciones tipo window.X = {...};
        const re = /(?:window\.)?([\w$]+)\s*=\s*(\{[\s\S]*?\})\s*;?\s*(?=(?:window\.|const |let |var |$))/g;
        let m, any = false;
        while ((m = re.exec(code))) {
          try { blobs.push({ kind: 'state', name: m[1], data: JSON.parse(m[2]) }); any = true; } catch { /* sigue */ }
        }
        if (!any) {
          const a = code.indexOf('{'), b = code.lastIndexOf('}');
          if (a > -1 && b > a) { try { blobs.push({ kind: 'state', data: JSON.parse(code.slice(a, b + 1)) }); } catch { /* ignore */ } }
        }
      }
    }
    return blobs;
  }

  function featureFromMain(mainFeatures) {
    const f = {};
    if (!mainFeatures) return f;
    const list = Array.isArray(mainFeatures) ? mainFeatures : Object.values(mainFeatures);
    for (const it of list) {
      if (!it) continue;
      const label = clean(it.label || it.name || '').toLowerCase();
      const v = parseNumber(it.value);
      if (v == null) continue;
      if (/total/.test(label) && /(m²|m2|superficie|área|area)/.test(label + ' ' + (it.measure || ''))) f.areaTotal = v;
      else if (/(cubierta|techada|construida|útil)/.test(label)) f.areaBuilt = v;
      else if (/(superficie|área|area)/.test(label)) f.areaTotal = f.areaTotal ?? v;
      else if (/dormitor|habitac|recámara/.test(label)) f.bedrooms = v;
      else if (/medio/.test(label) && /baño/.test(label)) f.halfBathrooms = v;
      else if (/baño/.test(label)) f.bathrooms = v;
      else if (/estacion|cochera|parqueo/.test(label)) f.parking = v;
      else if (/antig/.test(label)) f.ageYears = v;
      else if (/ambiente/.test(label)) f.rooms = v;
    }
    return f;
  }

  function fromPostingJSON(p) {
    const id = String(p.postingId || p.posting_id || p.id || '');
    if (!id) return null;
    const pot = (p.priceOperationTypes || [])[0] || {};
    const pr = (pot.prices || [])[0] || {};
    const loc = p.postingLocation || {};
    const geo = (loc.postingGeolocation && loc.postingGeolocation.geolocation) || p.geolocation || {};
    const location = loc.location || {};
    const pics = (p.visiblePictures && p.visiblePictures.pictures) || p.pictures || [];
    const url = p.url ? abs(p.url) : null;
    const feats = featureFromMain(p.mainFeatures);
    const curRaw = String(pr.currency || pr.currencyId || '');
    const currency = /USD|U\$S|\$/.test(curRaw) && !/S\//.test(curRaw) ? 'USD' : (curRaw ? 'PEN' : null);
    const title = clean(p.title || p.generatedTitle || '');
    return {
      id,
      url,
      title,
      operation: inferOperation(pot.operationType && pot.operationType.name, url, location.href),
      propertyType: (p.realEstateType && p.realEstateType.name && p.realEstateType.name.toLowerCase()) || inferType(title, url),
      price: pr.amount != null ? +pr.amount : null,
      currency,
      maintenance: p.expenses && p.expenses.amount != null ? +p.expenses.amount : null,
      maintenanceCurrency: p.expenses && p.expenses.currency ? (/USD|\$/.test(p.expenses.currency) && !/S\//.test(p.expenses.currency) ? 'USD' : 'PEN') : null,
      ...feats,
      district: clean(location.name || ''),
      city: clean((location.parent && location.parent.name) || ''),
      address: clean((loc.address && loc.address.name) || ''),
      lat: geo.latitude != null ? +geo.latitude : null,
      lng: geo.longitude != null ? +geo.longitude : null,
      publisher: clean((p.publisher && (p.publisher.name || p.publisher.publisherName)) || ''),
      publisherType: clean((p.publisher && p.publisher.premiumName) || ''),
      description: clean(p.descriptionNormalized || p.description || '').slice(0, 1500),
      images: pics.slice(0, 8).map((x) => x.url730x532 || x.url360x266 || x.resizeUrl1200x1200 || x.url).filter(Boolean),
      imageCount: pics.length || null,
      isDevelopment: !!(p.development || /DEVELOPMENT|PROYECTO/i.test(p.postingType || '')),
      highlight: clean(p.highlightLevel || p.premiumType || ''),
      _src: 'json',
    };
  }

  /* =========================================================================
   * 3. EXTRACCIÓN DESDE EL DOM (tarjetas de resultados)
   * ========================================================================= */
  const CARD_SELECTORS = [
    '[data-qa^="posting PROPERTY"]',
    '[data-qa^="posting DEVELOPMENT"]',
    '[data-qa^="posting"]',
    '[data-id][data-to-posting]',
    '[data-posting-id]',
    'div[class*="postingCard"]',
    'div[class*="PostingCard"]',
    'article[class*="posting"]',
    'article[class*="card"]',
  ];
  const LISTING_LINK = 'a[href*="/clasificado/"], a[href*="/proyecto/"], a[href*="/inmueble/"], a[href*="/propiedades/"], [data-to-posting]';
  const PRICE_RE = /(US\$|USD|S\/\.?)\s*[\d]/i;

  function findCards(doc) {
    for (const sel of CARD_SELECTORS) {
      const els = $$(doc, sel).filter((el) => PRICE_RE.test(el.textContent || '') || /consultar/i.test(el.textContent || ''));
      // evita contenedores anidados: quédate con los más internos
      const inner = els.filter((el) => !els.some((o) => o !== el && el.contains(o)));
      if (inner.length >= 1) return { cards: inner, strategy: sel };
    }
    // Fallback genérico: sube desde los enlaces de avisos hasta un contenedor con precio
    const cards = new Set();
    for (const a of $$(doc, LISTING_LINK)) {
      const href = a.getAttribute('href') || a.getAttribute('data-to-posting');
      const id = idFromUrl(href);
      if (!id) continue;
      let el = a, best = null;
      for (let i = 0; i < 10 && el && el !== doc.body; i++, el = el.parentElement) {
        if (PRICE_RE.test(el.textContent || '')) {
          const ids = new Set($$(el, LISTING_LINK).map((x) => idFromUrl(x.getAttribute('href') || x.getAttribute('data-to-posting'))).filter(Boolean));
          if (ids.size <= 1) best = el; else break;
        }
      }
      if (best) cards.add(best);
    }
    return { cards: Array.from(cards), strategy: 'heuristic' };
  }

  function byQA(card, ...names) {
    for (const n of names) {
      const el = $(card, `[data-qa="${n}"]`) || $(card, `[data-qa*="${n}"]`);
      if (el) return el;
    }
    return null;
  }
  function byClass(card, ...frags) {
    for (const f of frags) {
      const el = $(card, `[class*="${f}"]`);
      if (el) return el;
    }
    return null;
  }

  function parseCard(card, ctx) {
    const linkEl = $(card, LISTING_LINK);
    let href = card.getAttribute('data-to-posting') || (linkEl && (linkEl.getAttribute('href') || linkEl.getAttribute('data-to-posting')));
    const url = href ? abs(href) : null;
    const id = card.getAttribute('data-id') || card.getAttribute('data-posting-id') || idFromUrl(url);
    if (!id) return null;

    const fullText = clean(card.innerText || card.textContent);

    // Precio
    const priceEl = byQA(card, 'POSTING_CARD_PRICE') || byClass(card, 'price', 'Price', 'precio');
    let price = parsePrice(txt(priceEl)) || parsePrice((fullText.match(/(US\$|USD|S\/\.?)\s*[\d][\d.,]*/i) || [''])[0]);

    // Mantenimiento / expensas
    const expEl = byQA(card, 'expensas', 'POSTING_CARD_EXPENSES') || byClass(card, 'expens', 'Expens', 'mantenim');
    let maintenance = null, maintenanceCurrency = null;
    const expText = txt(expEl) || (fullText.match(/(mantenimiento|mant\.|expensas?)[^\d]{0,15}((US\$|USD|S\/\.?)?\s*[\d][\d.,]*)/i) || [])[0] || '';
    if (expText) {
      const ep = parsePrice(expText) || { amount: parseNumber(expText), currency: detectCurrency(expText) };
      if (ep && ep.amount) { maintenance = ep.amount; maintenanceCurrency = ep.currency || 'PEN'; }
    }

    // Ubicación
    const locEl = byQA(card, 'POSTING_CARD_LOCATION') || byClass(card, 'location-location', 'LocationLocation', 'postingLocation', 'location');
    const addrEl = byClass(card, 'location-address', 'LocationAddress', 'postingAddress', 'address');
    const locText = txt(locEl);
    const parts = locText.split(',').map(clean).filter(Boolean);
    const district = parts[0] || '';
    const city = parts.length > 1 ? parts[parts.length - 1] : '';

    // Características
    const featEl = byQA(card, 'POSTING_CARD_FEATURES') || byClass(card, 'main-features', 'MainFeatures', 'postingMainFeatures', 'features', 'Features');
    const featItems = featEl ? $$(featEl, 'span, li').map(txt).filter(Boolean) : [];
    const feats = parseFeatures(featItems.length ? featItems : fullText);

    const titleEl = byQA(card, 'POSTING_CARD_TITLE') || $(card, '[class*="itle"]:not([data-qa])') || $(card, 'h2:not([data-qa]), h3:not([data-qa])');
    const descEl = byQA(card, 'POSTING_CARD_DESCRIPTION') || byClass(card, 'description', 'Description');
    const pubEl = byQA(card, 'POSTING_CARD_PUBLISHER') || byClass(card, 'publisher', 'Publisher', 'logo');
    const pubImg = pubEl ? ($(pubEl, 'img') || pubEl) : $(card, 'img[alt*="logo" i], img[src*="logo"]');
    const dateEl = byQA(card, 'POSTING_CARD_DATE') || byClass(card, 'publication', 'Publication', 'date');
    const imgs = $$(card, 'img').map((i) => i.getAttribute('src') || i.getAttribute('data-src') || i.getAttribute('data-flickity-lazyload')).filter((s) => s && /^https?:/.test(s) && !/logo/i.test(s));
    const highlight = card.getAttribute('data-qa') && /SUPER|DESTACADO|PREMIUM|HIGH/i.test(card.className + ' ' + fullText.slice(0, 80)) ? 'destacado' : '';

    const descr = txt(descEl);
    // prioridad: título y URL del aviso; después la descripción y, al final, la búsqueda
    const pType = inferType(txt(titleEl), url) || inferType(descr.slice(0, 120)) || inferType(ctx.searchUrl);
    const title = clean(txt(titleEl)) ||
      [pType ? pType[0].toUpperCase() + pType.slice(1) : 'Inmueble', feats.bedrooms != null ? `${feats.bedrooms} dorm.` : '', district ? `en ${district}` : ''].filter(Boolean).join(' ');

    return {
      id: String(id),
      url,
      title,
      operation: inferOperation(url, ctx.searchUrl, fullText.slice(0, 200)),
      propertyType: pType,
      price: price ? price.amount : null,
      currency: price ? (price.currency || 'PEN') : null,
      maintenance, maintenanceCurrency,
      ...feats,
      district, city, locationText: locText,
      address: txt(addrEl),
      publisher: clean((pubImg && (pubImg.getAttribute && (pubImg.getAttribute('alt') || pubImg.getAttribute('title')))) || ''),
      description: descr.slice(0, 1500),
      images: Array.from(new Set(imgs)).slice(0, 8),
      imageCount: imgs.length || null,
      postedDays: parsePostedDays(txt(dateEl) || (fullText.match(/publicad[oa][^.|]{0,30}/i) || [''])[0]),
      isDevelopment: /DEVELOPMENT|proyecto/i.test((card.getAttribute('data-qa') || '') + ' ' + (url || '')),
      highlight,
      _src: 'dom',
    };
  }

  function mergeListing(a, b) {
    if (!a) return b; if (!b) return a;
    const out = { ...a };
    for (const k of Object.keys(b)) {
      const v = b[k];
      const empty = out[k] == null || out[k] === '' || (Array.isArray(out[k]) && !out[k].length);
      if (empty && v != null && v !== '') out[k] = v;
    }
    return out;
  }

  /** Extrae todos los avisos de un documento (página viva o HTML descargado). */
  function scrapeDocument(doc, pageUrl, hint) {
    const ctx = { searchUrl: pageUrl || location.href, hint };
    const map = new Map();
    // 1) JSON embebido
    let jsonCount = 0;
    for (const blob of extractJsonBlobs(doc)) {
      for (const p of collectPostingObjects(blob.data)) {
        const l = fromPostingJSON(p);
        if (l) { map.set(l.id, mergeListing(map.get(l.id), l)); jsonCount++; }
      }
    }
    // 2) DOM
    const { cards, strategy } = findCards(doc);
    for (const c of cards) {
      try {
        const l = parseCard(c, ctx);
        if (l) map.set(l.id, mergeListing(map.get(l.id), l));
      } catch (e) { console.warn('[UI] tarjeta no parseada', e); }
    }
    const now = nowISO();
    const searchOp = inferOperation(ctx.searchUrl);
    const searchType = inferType(ctx.searchUrl);
    const listings = Array.from(map.values()).map((l) => {
      const parts = String(l.locationText || [l.district, l.city].filter(Boolean).join(', ')).split(',').map(clean).filter(Boolean);
      const loc = resolveLocation(parts, hint) || (hint && hint.name && !l.district ? { district: pretty(hint.name), province: pretty(hint.prov), department: pretty(hint.dep) } : null);
      return {
      ...l,
      ...(loc ? { district: loc.district, province: loc.province, department: loc.department, neighborhood: loc.neighborhood || l.neighborhood || null } : {}),
      operation: l.operation || searchOp,
      propertyType: l.propertyType || searchType,
      searchUrl: ctx.searchUrl,
      scrapedAt: now,
      source: 'urbania.pe',
    }; });
    return { listings, meta: { strategy, jsonCount, domCount: cards.length, total: readTotal(doc) } };
  }

  function readTotal(doc) {
    const h = $(doc, 'h1') || byQA(doc, 'result-total');
    const m = txt(h).match(/([\d.,]+)\s+(inmuebles|propiedades|departamentos|casas|terrenos|oficinas|locales|resultados|avisos)/i);
    return m ? parseNumber(m[1]) : null;
  }

  /* =========================================================================
   * 4. FICHA DE DETALLE (coordenadas, antigüedad, descripción completa)
   * ========================================================================= */
  function scrapeDetail(doc, html) {
    const out = {};
    const pick = (re) => { const m = html.match(re); return m ? +m[1] : null; };
    out.lat = pick(/"latitude"\s*:\s*"?(-?\d{1,2}\.\d+)/) ?? pick(/mapLatOf\s*=\s*["']?(-?\d{1,2}\.\d+)/) ?? pick(/data-lat(?:itude)?=["'](-?\d{1,2}\.\d+)/) ?? pick(/center=(-?\d{1,2}\.\d+)%2C/) ?? pick(/[?&]q=(-?\d{1,2}\.\d+),/);
    out.lng = pick(/"longitude"\s*:\s*"?(-?\d{1,3}\.\d+)/) ?? pick(/mapLngOf\s*=\s*["']?(-?\d{1,3}\.\d+)/) ?? pick(/data-l(?:ng|on|ongitude)=["'](-?\d{1,3}\.\d+)/) ?? pick(/center=-?\d{1,2}\.\d+%2C(-?\d{1,3}\.\d+)/) ?? pick(/[?&]q=-?\d{1,2}\.\d+,(-?\d{1,3}\.\d+)/);
    // Sanidad para Perú
    if (!(out.lat < 1 && out.lat > -19 && out.lng < -68 && out.lng > -82)) { delete out.lat; delete out.lng; }

    const featBox = $(doc, '#section-icon-features-property') || $(doc, '[class*="icon-features"]') || $(doc, '[class*="section-main-features"]') || $(doc, '[class*="features"]');
    const featItems = featBox ? $$(featBox, 'li, span').map(txt) : [];
    Object.assign(out, parseFeatures(featItems.length ? featItems : txt($(doc, 'main') || doc.body).slice(0, 4000)));

    const desc = $(doc, '#longDescription') || $(doc, '[class*="description"]') || $(doc, '[data-qa*="DESCRIPTION"]');
    if (desc) out.description = txt(desc).slice(0, 3000);
    const pub = $(doc, '[class*="publisher"] h3, [data-qa*="PUBLISHER"] h3, [class*="publisher-name"]');
    if (pub) out.publisher = txt(pub);
    const date = txt($(doc, '[class*="antiquity"], [class*="userViews"], [class*="publication"]')) || (html.match(/Publicado\s+hace[^<"]{0,30}/i) || [''])[0];
    const d = parsePostedDays(date); if (d != null) out.postedDays = d;
    const views = html.match(/(\d[\d.,]*)\s+visualizaciones/i); if (views) out.views = parseNumber(views[1]);
    const amen = $$(doc, '[class*="amenit"] li, [class*="general-section"] li, #reactGeneralFeatures li').map(txt).filter(Boolean);
    if (amen.length) out.amenities = Array.from(new Set(amen)).slice(0, 40);

    for (const blob of extractJsonBlobs(doc)) {
      const arr = [].concat(blob.data);
      for (const j of arr) {
        if (!j || typeof j !== 'object') continue;
        const geo = j.geo || (j.address && j.address.geo);
        if (geo && geo.latitude && out.lat == null) { out.lat = +geo.latitude; out.lng = +geo.longitude; }
        if (j.floorSize && j.floorSize.value && out.areaTotal == null) out.areaTotal = parseNumber(j.floorSize.value);
        if (j.numberOfRooms && out.bedrooms == null) out.bedrooms = parseNumber(j.numberOfRooms);
      }
    }
    out.detailScrapedAt = nowISO();
    return out;
  }

  /* =========================================================================
   * 5. BASE DE DATOS LOCAL (GM storage) + historial de precios
   * ========================================================================= */
  // Base en memoria: con decenas de miles de avisos, reescribirla en cada página sería lento.
  let dbCache = null, dbDirty = false, dbTimer = null;
  function loadDB() { if (!dbCache) dbCache = GM_getValue(DB_KEY, { listings: {}, runs: [] }); return dbCache; }
  function saveDB(db) { dbCache = db; dbDirty = true; if (!dbTimer) dbTimer = setTimeout(flushDB, busy ? 15000 : 3000); }
  function flushDB() { clearTimeout(dbTimer); dbTimer = null; if (dbDirty) { GM_setValue(DB_KEY, dbCache); dbDirty = false; } }
  window.addEventListener('pagehide', flushDB);
  window.addEventListener('beforeunload', flushDB);

  function upsert(listings) {
    const db = loadDB();
    let added = 0, updated = 0, priceChanges = 0;
    for (const l of listings) {
      const prev = db.listings[l.id];
      if (!prev) {
        db.listings[l.id] = { ...l, firstSeen: l.scrapedAt, lastSeen: l.scrapedAt, history: l.price ? [{ t: l.scrapedAt, price: l.price, currency: l.currency }] : [] };
        added++;
      } else {
        const merged = mergeListing({ ...l, firstSeen: prev.firstSeen, history: prev.history || [] }, prev);
        // los valores nuevos tienen prioridad en campos volátiles
        for (const k of ['price', 'currency', 'maintenance', 'title', 'highlight', 'postedDays', 'images']) if (l[k] != null && l[k] !== '') merged[k] = l[k];
        merged.lastSeen = l.scrapedAt;
        const last = merged.history[merged.history.length - 1];
        if (l.price && (!last || last.price !== l.price || last.currency !== l.currency)) {
          merged.history.push({ t: l.scrapedAt, price: l.price, currency: l.currency });
          if (last) priceChanges++;
        }
        db.listings[l.id] = merged;
        updated++;
      }
    }
    saveDB(db);
    return { added, updated, priceChanges, total: Object.keys(db.listings).length };
  }

  function patchListing(id, patch) {
    const db = loadDB();
    if (db.listings[id]) { db.listings[id] = { ...db.listings[id], ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v != null && v !== '')) }; saveDB(db); }
  }

  function logRun(run) {
    const db = loadDB();
    db.runs = (db.runs || []).concat([{ ...run, at: nowISO() }]).slice(-100);
    saveDB(db);
  }

  /* =========================================================================
   * 6. PAGINACIÓN
   * ========================================================================= */
  function nextPageUrl(doc, currentUrl, nextNum) {
    const cand = $(doc, '[data-qa="PAGING_NEXT"]') || $(doc, 'a[rel="next"]') || $(doc, 'link[rel="next"]') ||
      $$(doc, 'a').find((a) => /^(siguiente|›|»|>)$/i.test(txt(a)) || /next|siguiente/i.test(a.getAttribute('aria-label') || ''));
    const href = cand && (cand.getAttribute('href') || cand.getAttribute('data-to'));
    if (href && href !== '#') return abs(href);
    const numbered = $(doc, `[data-qa="PAGING_${nextNum}"]`) || $$(doc, 'a').find((a) => txt(a) === String(nextNum) && /pagina|page/i.test(a.getAttribute('href') || ''));
    if (numbered && numbered.getAttribute('href')) return abs(numbered.getAttribute('href'));
    // construcción manual
    const u = new URL(currentUrl);
    if (/-pagina-\d+/.test(u.pathname)) u.pathname = u.pathname.replace(/-pagina-\d+/, `-pagina-${nextNum}`);
    else if (/\.html$/.test(u.pathname)) u.pathname = u.pathname.replace(/\.html$/, `-pagina-${nextNum}.html`);
    else u.searchParams.set('page', nextNum);
    return u.href;
  }

  /* ---- Motor de descarga en paralelo -------------------------------------
   * Varias páginas a la vez con un límite de solicitudes simultáneas que se ajusta
   * solo: sube mientras el sitio responde bien y baja a la mitad (con una pausa)
   * en cuanto aparece un 429/403/503 o la verificación de Cloudflare. */
  const SPEEDS = { maxima: { start: 10, max: 16, gap: 10 }, rapida: { start: 6, max: 10, gap: 40 }, normal: { start: 3, max: 4, gap: 150 }, prudente: { start: 1, max: 1, gap: 1200 } };
  const NET = { conc: 6, max: 10, gap: 60, active: 0, lastStart: 0, ok: 0, coolUntil: 0, pages: 0, throttled: 0, lastToast: 0 };
  function netReset() {
    const sp = SPEEDS[cfg.speed] || SPEEDS.rapida;
    Object.assign(NET, { conc: sp.start, max: sp.max, gap: sp.gap, minGap: sp.gap, active: 0, ok: 0, coolUntil: 0, pages: 0, throttled: 0, streak: 0, blocked: false });
  }
  netReset();
  async function netAcquire() {
    for (;;) {
      if (abortFlag) throw Object.assign(new Error('detenido'), { aborted: true });
      const now = Date.now();
      if (now < NET.coolUntil) { await sleep(Math.min(500, NET.coolUntil - now)); continue; }
      if (NET.active < NET.conc && now - NET.lastStart >= NET.gap) { NET.active++; NET.lastStart = now; return; }
      await sleep(Math.max(10, Math.min(200, NET.gap - (now - NET.lastStart))));
    }
  }
  function netRelease(outcome) {
    NET.active = Math.max(0, NET.active - 1);
    if (outcome === 'throttled') {
      NET.throttled++; NET.ok = 0;
      // Muchos rechazos seguidos sin ninguna respuesta buena: la descarga en segundo plano está bloqueada.
      if (++NET.streak >= 6) NET.blocked = true;
      // Disminución multiplicativa + pausa breve (una sola vez por ráfaga de rechazos).
      if (Date.now() > NET.coolUntil) {
        NET.conc = Math.max(1, Math.floor(NET.conc / 2));
        NET.gap = Math.min(3000, NET.gap * 2 + 150);
        NET.coolUntil = Date.now() + 3000 + Math.random() * 2000;
        if (Date.now() - NET.lastToast > 15000) { NET.lastToast = Date.now(); ui.toast(`urbania pidió ir más despacio: bajando a ${NET.conc} ${NET.conc === 1 ? 'solicitud' : 'solicitudes'} a la vez.`, 'warn'); }
      }
    } else if (outcome === 'ok') {
      NET.streak = 0;
      // Aumento aditivo tras una racha de respuestas correctas.
      if (++NET.ok >= 12) { NET.ok = 0; if (NET.conc < NET.max) NET.conc++; NET.gap = Math.max(NET.minGap, Math.round(NET.gap * 0.8)); }
    }
  }
  /** Descarga una página con reintentos; los rechazos por exceso de velocidad no gastan intentos rápidamente. */
  async function fetchDoc(url, tries = 4) {
    for (let i = 1; ; i++) {
      if (NET.blocked) throw Object.assign(new Error('descarga bloqueada por urbania'), { blocked: true });
      await netAcquire();
      let outcome = 'error';
      try {
        const res = await fetch(url, { credentials: 'include', headers: { 'Accept': 'text/html' } });
        if (res.status === 404) { outcome = 'ok'; throw Object.assign(new Error('HTTP 404'), { fatal: true }); }
        if (res.status === 429 || res.status === 403 || res.status === 503) { outcome = 'throttled'; throw new Error(`HTTP ${res.status}`); }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const html = await res.text();
        if (/<title>\s*(Just a moment|Attention Required)/i.test(html)) { outcome = 'throttled'; throw new Error('verificación de Cloudflare'); }
        outcome = 'ok'; NET.pages++;
        return { doc: new DOMParser().parseFromString(html, 'text/html'), html, finalUrl: res.url };
      } catch (e) {
        if (e.fatal || e.aborted || abortFlag) throw e;
        if (i >= tries + (outcome === 'throttled' ? 2 : 0)) throw e;
        if (outcome !== 'throttled') await sleep(800 * i);
      } finally { netRelease(outcome); }
    }
  }
  /** Ejecuta tareas con un máximo de N en curso (el motor de red limita además las solicitudes). */
  async function pool(items, n, fn) {
    let i = 0;
    const worker = async () => { while (i < items.length && !abortFlag) { const it = items[i++]; await fn(it); } };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, worker));
  }
  const throttle = (fn, ms) => { let t = 0; return (...a) => { const now = Date.now(); if (now - t >= ms) { t = now; fn(...a); } }; };
  const refreshSoon = throttle(() => ui.refresh(), 1500);

  let abortFlag = false;
  let busy = false;
  const RESUME_KEY = 'ui_resume_v1';
  const QUEUE_KEY = 'ui_queue_v1';
  const pageLimit = () => (cfg.maxPages > 0 ? cfg.maxPages : Infinity);
  const fmtDur = (ms) => { const m = Math.round(ms / 60000); return m < 1 ? 'menos de 1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

  /* ---- URLs de paginación ------------------------------------------------
   * Las páginas se generan con una plantilla "{n}" aprendida de los enlaces del
   * paginador del propio sitio, con alternativas construidas si no los hay. Así se
   * puede ir directamente a la página N sin depender del botón «siguiente». */
  const PAGE_RE = /(-pagina-|[?&](?:page|pagina)=)(\d+)/i;
  function firstPageUrl(url) {
    const u = new URL(url, location.href);
    u.pathname = u.pathname.replace(/-pagina-\d+/i, '');
    u.searchParams.delete('page'); u.searchParams.delete('pagina');
    u.hash = '';
    return u.href;
  }
  const pageUrl = (tpl, n) => (n <= 1 ? null : tpl.replace('{n}', n));
  function pageTemplates(doc, base) {
    const out = [];
    const add = (t) => { if (t && t.includes('{n}') && !out.includes(t)) out.push(t); };
    const baseKey = searchKey(base);
    for (const a of $$(doc, 'a[href]')) {
      const href = abs(a.getAttribute('href'));
      const m = PAGE_RE.exec(href);
      if (!m || +m[2] < 2 || searchKey(href.replace(PAGE_RE, '')) !== baseKey) continue;
      add(href.replace(PAGE_RE, `$1{n}`));
    }
    const u = new URL(base);
    if (/\.html$/.test(u.pathname)) { const v = new URL(u); v.pathname = v.pathname.replace(/\.html$/, '-pagina-{n}.html'); add(decodeURI(v.href)); }
    else { const v = new URL(u); v.pathname = v.pathname.replace(/\/$/, '') + '-pagina-{n}'; add(decodeURI(v.href)); }
    const w = new URL(u); w.searchParams.set('page', '__N__'); add(w.href.replace('__N__', '{n}'));
    return out;
  }

  /**
   * Recorre TODAS las páginas de una búsqueda, siempre desde la página 1, sin
   * importar en qué página esté abierta. Reintenta las páginas que fallan y, si el
   * sitio bloquea la descarga en segundo plano, devuelve dónde quedó para seguir
   * por navegación en la propia pestaña.
   */
  async function captureSearch(startUrl, opts = {}) {
    abortFlag = false;
    const t0 = Date.now();
    const base = firstPageUrl(startUrl);
    const seen = new Set();
    let added = 0;
    const isHere = firstPageUrl(location.href) === base && !PAGE_RE.test(location.href);
    if (!opts.quiet) ui.progress(`${opts.label ? opts.label + ' · ' : ''}Leyendo la página 1…`, 0);
    // Lo que ya está a la vista también cuenta (por si la página 1 tarda o falla).
    if (!opts.hint && firstPageUrl(location.href) === base) { const here = scrapeDocument(document, location.href).listings; here.forEach((l) => seen.add(l.id)); added += upsert(here).added; }
    if (!opts.keepNet) netReset();
    let doc1 = isHere ? document : null;
    if (!doc1) {
      try { doc1 = (await fetchDoc(base, 5)).doc; }
      catch (e) { if (firstPageUrl(location.href) === base) doc1 = document; else throw e; }
    }
    const hint = opts.hint || null;
    const first = scrapeDocument(doc1, base, hint).listings;
    const total = readTotal(doc1) || (isHere ? readTotal(document) : null);
    // Búsqueda sin resultados, o redirigida a otra zona: no se recorre.
    const offZone = hint && first.length >= 5 && first.filter((l) => norm(l.district) === norm(hint.name)).length / first.length < 0.3;
    if (!first.length || total === 0 || offZone) {
      if (!offZone) upsert(first);
      return { pages: 1, lastPage: 1, found: offZone ? 0 : first.length, added: 0, total: offZone ? 0 : total, aborted: false, dynamic: false, blocked: false, pending: [], template: null, base, empty: true };
    }
    first.forEach((l) => seen.add(l.id));
    added += upsert(first).added;
    const perPage = Math.max(1, findCards(doc1).cards.length || first.length || 20);
    const estPages = total ? Math.ceil(total / perPage) : null;
    const lastPage = Math.min(pageLimit(), estPages ? estPages : Infinity);
    const templates = pageTemplates(doc1, base).concat(isHere ? [] : pageTemplates(document, base)).filter((t, i, arr) => arr.indexOf(t) === i);
    let tpl = opts.template || templates[0];
    const label = opts.label ? `${opts.label} · ` : '';
    let done = 1;
    const failed = [];
    const report = throttle(() => {
      if (opts.quiet) return;
      const avg = (Date.now() - t0) / Math.max(1, done);
      const eta = Number.isFinite(lastPage) && done > 2 ? ` · tiempo restante: ${fmtDur(avg * (lastPage - done))}` : '';
      refreshSoon();
      ui.progress(`${label}${done}${Number.isFinite(lastPage) ? ' de ' + lastPage : ''} páginas · ${fmt(seen.size)}${total ? ' de ' + fmt(total) : ''} avisos · ${NET.conc} a la vez${eta}`, Number.isFinite(lastPage) ? done / lastPage : 0.5);
    }, 400);
    report();

    const grab = async (n, tries) => {
      const url = pageUrl(tpl, n);
      const res = await fetchDoc(url, tries);
      return { url, listings: scrapeDocument(res.doc, url, hint).listings };
    };
    const take = (listings) => {
      let fresh = 0;
      for (const l of listings) if (!seen.has(l.id)) { seen.add(l.id); fresh++; }
      added += upsert(listings).added; done++;
      if (opts.onPage) opts.onPage();
      report();
      return fresh;
    };
    let blocked = false, cut = Infinity;
    // Página 2 primero: confirma la plantilla de paginación antes de pedir el resto en paralelo.
    if (lastPage >= 2 && !abortFlag) {
      let r2 = null;
      for (const cand of [tpl, ...templates.filter((t) => t !== tpl)]) {
        tpl = cand;
        try {
          const r = await grab(2, 3);
          if (!r.listings.length) continue;
          if (r.listings.some((l) => !seen.has(l.id))) { r2 = r; break; }
        } catch (e) { if (e.aborted) break; if (!e.fatal && cand === templates[templates.length - 1]) failed.push(2); }
      }
      if (r2) take(r2.listings); else if (!failed.length) cut = 2;
    }
    if (Number.isFinite(lastPage)) {
      // Total conocido: todas las páginas restantes en paralelo.
      const pages = []; for (let n = 3; n <= lastPage && n < cut; n++) pages.push(n);
      await pool(pages, Math.max(4, NET.max), async (n) => {
        if (n >= cut || abortFlag) return;
        try {
          const r = await grab(n, 3);
          if (!r.listings.length) { failed.push(n); return; }
          take(r.listings);
        } catch (e) {
          if (e.fatal) { cut = Math.min(cut, n); return; } // 404: el sitio no muestra más páginas
          if (!e.aborted) failed.push(n);
        }
      });
    } else if (cut > 2) {
      // Sin total: por tandas hasta una tanda sin avisos nuevos.
      for (let n = 3; n <= pageLimit() && !abortFlag;) {
        const batch = []; for (let k = 0; k < Math.max(2, NET.conc); k++, n++) batch.push(n);
        let fresh = 0, end = false;
        await Promise.all(batch.map(async (m) => {
          try { const r = await grab(m, 3); if (r.listings.length) fresh += take(r.listings); else end = true; }
          catch (e) { if (e.fatal) end = true; else if (!e.aborted) failed.push(m); }
        }));
        if (end || !fresh) break;
      }
    }
    // Segunda pasada a las páginas que fallaron.
    const retry = failed.splice(0).filter((n) => n < cut).sort((x, y) => x - y);
    if (NET.blocked) failed.push(...retry);
    else if (retry.length && !abortFlag) {
      if (!opts.quiet) ui.progress(`${label}Reintentando ${retry.length} ${retry.length === 1 ? 'página' : 'páginas'}…`, 0.97);
      await sleep(2000);
      await pool(retry, 3, async (n) => {
        try { const r = await grab(n, 5); if (r.listings.length) take(r.listings); else failed.push(n); }
        catch (e) { if (!e.fatal && !e.aborted) failed.push(n); }
      });
    }
    if (NET.blocked || (Number.isFinite(lastPage) && failed.length >= Math.max(3, (lastPage - 1) * 0.5))) blocked = true;
    GM_deleteValue(RESUME_KEY);
    const dynamic = !blocked && done === 1 && Number.isFinite(lastPage) && lastPage > 1 && cut > 2;
    const pending = [];
    if (dynamic) { for (let n = 2; n <= lastPage; n++) pending.push(n); } else pending.push(...failed.sort((x, y) => x - y));
    logRun({ type: 'fetch-all', pages: done, found: seen.size, added, url: base, total });
    return { pages: done, lastPage: Number.isFinite(lastPage) ? lastPage : done, found: seen.size, added, total, aborted: abortFlag, dynamic, blocked, pending, template: tpl, base };
  }

  async function runExclusive(fn) {
    if (busy) { ui.toast('Ya hay una captura en curso.', 'warn'); return null; }
    busy = true;
    ui.setBusy(true);
    try { return await fn(); } finally { busy = false; ui.setBusy(false); ui.progress(null); injectBadges(true); ui.refresh(); }
  }

  /** Captura la búsqueda actual completa (todas sus páginas, desde la 1) o la cola pendiente. */
  async function captureAll() {
    const queue = GM_getValue(QUEUE_KEY, []).filter((x) => !x.done);
    if (queue.length) return captureQueue();
    GM_deleteValue(RESUME_KEY);
    const r = await captureSearch(location.href);
    if (r.aborted) return r;
    if (r.pending.length) return { ...r, needsCrawl: true };
    ui.toast(`Listo: ${fmt(r.found)} avisos de ${r.pages} página${r.pages === 1 ? '' : 's'}${r.total ? ` (el sitio anuncia ${fmt(r.total)})` : ''}, ${fmt(r.added)} nuevos.`, 'ok');
    return r;
  }

  /** Recorre la cola con varias búsquedas a la vez; todas comparten el motor de red. */
  async function captureQueue() {
    const q = GM_getValue(QUEUE_KEY, []);
    let found = 0, added = 0, withData = 0;
    const t0 = Date.now();
    netReset();
    const startCount = allListings().length;
    const show = throttle(() => {
      const doneN = q.filter((x) => x.done).length;
      const el = (Date.now() - t0) / 1000;
      const rate = el > 2 ? NET.pages / el : 0;
      const leftItems = q.length - doneN;
      const eta = doneN > 3 ? ` · restan ~${fmtDur(((Date.now() - t0) / doneN) * leftItems)}` : '';
      refreshSoon();
      ui.progress(`Búsquedas ${doneN} de ${q.length} · ${fmt(allListings().length - startCount)} avisos nuevos · ${rate ? rate.toFixed(1) + ' páginas/s · ' : ''}${NET.conc} a la vez${eta}`, q.length ? doneN / q.length : 0);
    }, 500);
    const PARALLEL_SEARCHES = cfg.speed === 'prudente' ? 1 : cfg.speed === 'normal' ? 2 : 4;
    for (let pass = 1; pass <= 2 && !abortFlag; pass++) {
      if (pass === 2) {
        if (!q.some((x) => !x.done)) break;
        ui.progress('Reintentando las búsquedas incompletas en 10 s…', 0.99);
        await sleep(10000);
      }
      let next = 0;
      const worker = async () => {
        for (;;) {
          if (abortFlag) return;
          while (next < q.length && (q[next].done || q[next].taken === pass)) next++;
          if (next >= q.length) return;
          const item = q[next++]; item.taken = pass;
          try {
            if (NET.blocked) return;
            const r = await captureSearch(item.url, { startKey: item.url, hint: item.hint, quiet: true, keepNet: true, onPage: show });
            found += r.found; added += r.added; if (r.found) withData++;
            item.found = r.found; item.total = r.total; item.at = nowISO();
            // Búsqueda incompleta y divisible: se reparte por tipo de inmueble (los nuevos ítems entran a la misma cola).
            if (item.split && item.types && r.total && r.found < r.total * 0.9) {
              for (const t of item.types) q.push({ ...item, url: item.make.replace('{type}', t), title: `${item.title} · ${t.replace(/-/g, ' ')}`, split: false, types: null, done: false, taken: 0 });
            }
            if (!r.aborted && (!r.pending.length || pass === 2)) item.done = true;
          } catch (e) {
            if (e.fatal) { item.done = true; item.found = 0; }
            else if (pass === 2) { item.done = true; item.error = e.message; }
          }
          show();
          GM_setValue(QUEUE_KEY, q);
        }
      };
      await Promise.all(Array.from({ length: PARALLEL_SEARCHES }, worker));
      flushDB();
      if (NET.blocked && !abortFlag) {
        ui.progress('urbania está limitando las descargas: pausa de 30 s y se continúa con 1 solicitud a la vez…', 0.99);
        await sleep(30000);
        Object.assign(NET, { blocked: false, streak: 0, conc: 1, gap: 1500, coolUntil: 0 });
      }
    }
    q.forEach((x) => delete x.taken);
    GM_setValue(QUEUE_KEY, q);
    const errs = q.filter((x) => x.error).length;
    const secs = Math.round((Date.now() - t0) / 1000);
    ui.toast(`Recorrido completo en ${secs < 90 ? secs + ' s' : fmtDur(secs * 1000)}: ${fmt(allListings().length)} avisos guardados (${fmt(added)} nuevos) en ${withData} búsquedas con resultados${errs ? `; ${errs} no se pudieron leer` : ''}.`, errs ? 'warn' : 'ok');
    return { found, added, aborted: abortFlag };
  }

  /* =========================================================================
   * 7b. PROVINCIA COMPLETA
   * Se descubre el formato de las URLs de búsqueda de urbania a partir de enlaces
   * reales (página actual, búsquedas ya capturadas) y se valida con una búsqueda de
   * prueba. Luego se genera una búsqueda por distrito × operación y se recorre todo.
   * ========================================================================= */
  const GENERIC_TYPES = ['propiedades', 'inmuebles'];
  const SPLIT_TYPES = ['departamentos', 'casas', 'terrenos', 'oficinas', 'locales-comerciales', 'casas-de-playa', 'locales-industriales', 'habitaciones', 'edificios', 'cocheras', 'otros'];
  const TYPE_WORDS = [...GENERIC_TYPES, ...SPLIT_TYPES].sort((a, b) => b.length - a.length);
  const FORMAT_KEY = 'ui_format_v1';
  const DEFAULT_FORMATS = [
    '/buscar/{op}-de-{type}-en-{loc}--{prov}--{dep}',
    '/buscar/{op}-de-{type}-en-{loc}',
    '/{type}-en-{op}-en-{loc}.html',
  ];
  function learnFormats(urls) {
    const count = new Map();
    const distSlugs = [...DIST_INDEX.values()].flat().map((c) => ({ ...c, slug: slugify(c.name) })).sort((a, b) => b.slug.length - a.slug.length);
    for (const raw of urls) {
      let path;
      try { const u = new URL(raw, location.href); if (!/urbania\.pe$/.test(u.hostname)) continue; path = u.pathname.replace(/-pagina-\d+/, '').replace(/\/$/, ''); } catch { continue; }
      if (!/(^|[/-])(venta|alquiler)([/.-]|$)/.test(path)) continue;
      let t = path.replace(/(^|[/-])(venta|alquiler)(?=[/.-]|$)/, '$1{op}');
      const tw = TYPE_WORDS.find((w) => new RegExp(`(^|[/-])${w}(?=[/.-]|$)`).test(t));
      if (!tw) continue;
      t = t.replace(new RegExp(`(^|[/-])${tw}(?=[/.-]|$)`), '$1{type}');
      const d = distSlugs.find((c) => new RegExp(`(-en-|/)${c.slug}(?=--|[/.]|$)`).test(t));
      if (!d) continue;
      t = t.replace(new RegExp(`(-en-|/)${d.slug}(?=--|[/.]|$)`), '$1{loc}');
      const [head, tail] = t.split('{loc}');
      let rest = tail;
      const ps = slugify(d.prov), ds = slugify(d.dep);
      rest = rest.replace(new RegExp(`--${ps}(?=--|[/.]|$)`), '--{prov}');
      rest = rest.replace(new RegExp(`--${ds}(?=--|[/.]|$)`), '--{dep}');
      if (/--(?!\{)/.test(rest)) continue; // sufijos no reconocidos
      const tpl = head + '{loc}' + rest;
      count.set(tpl, (count.get(tpl) || 0) + 1);
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  }
  function buildSearch(tpl, { op, type, dep, prov, name }) {
    return location.origin + tpl.replace('{op}', op).replace('{type}', type).replace('{loc}', slugify(name)).replace('{prov}', slugify(prov)).replace('{dep}', slugify(dep));
  }
  async function resolveFormat(dep, prov) {
    const cached = GM_getValue(FORMAT_KEY, null);
    const urls = [...$$(document, 'a[href]').map((a) => a.href), location.href, ...new Set(allListings().map((l) => l.searchUrl).filter(Boolean))];
    const learned = learnFormats(urls);
    const tpls = [...new Set([...(cached ? [cached.template] : []), ...learned, ...DEFAULT_FORMATS])];
    const ds = UBIGEO[dep][prov];
    const probeName = (dep === 'LIMA' && prov === 'LIMA') ? 'MIRAFLORES' : (ds.includes(prov) ? prov : ds[0]);
    const probe = { dep, prov, name: probeName };
    const tried = [];
    for (const template of tpls) {
      for (const type of [...GENERIC_TYPES, 'departamentos', 'casas']) {
        const url = buildSearch(template, { ...probe, op: 'venta', type });
        tried.push(url);
        ui.progress(`Reconociendo el formato de búsqueda de urbania (${tried.length})…`, 0);
        try {
          const res = await fetchDoc(url, 1);
          const ls = scrapeDocument(res.doc, url, probe).listings;
          const total = readTotal(res.doc);
          const inZone = ls.filter((l) => norm(l.district) === norm(probeName)).length;
          if (ls.length && inZone / ls.length >= 0.5) {
            const f = { template, generic: GENERIC_TYPES.includes(type) ? type : null, at: nowISO() };
            GM_setValue(FORMAT_KEY, f);
            return f;
          }
          if (total === 0) continue;
        } catch { /* siguiente candidato */ }
        await sleep(400);
      }
    }
    console.warn('[UI] formatos probados', tried);
    return null;
  }

  // Zonas predefinidas: varias provincias en una sola captura.
  const PRESETS = { '*LIMA_CALLAO': { label: 'Lima Metropolitana y Callao', areas: [['LIMA', 'LIMA'], ['CALLAO', 'CALLAO']] } };
  function provinceSelection() {
    const dep = cfg.provDep || '*LIMA_CALLAO', prov = cfg.provName || 'LIMA';
    const ops = cfg.provOps || ['venta', 'alquiler'];
    const preset = PRESETS[dep];
    const areas = preset ? preset.areas : (UBIGEO[dep] && UBIGEO[dep][prov] ? [[dep, prov]] : [['LIMA', 'LIMA']]);
    const all = areas.flatMap(([d, p]) => UBIGEO[d][p].map((name) => ({ dep: d, prov: p, name })));
    // Distritos elegidos (null = todos). Solo cuentan los que pertenecen a la zona actual.
    const picked = Array.isArray(cfg.provDistricts) ? new Set(cfg.provDistricts) : null;
    const targets = picked ? all.filter((t) => picked.has(distKey(t))) : all;
    const isAll = targets.length === all.length;
    const label = isAll ? (preset ? preset.label : pretty(prov)) : targets.length === 1 ? pretty(targets[0].name) : `${targets.length} distritos de ${preset ? 'Lima y Callao' : pretty(prov)}`;
    const short = isAll ? (preset ? 'Lima y Callao' : pretty(prov)) : targets.length === 1 ? pretty(targets[0].name) : `${targets.length} distritos`;
    return { dep, prov, ops, areas, label, short, districts: targets.length, total: all.length, all, targets, isAll };
  }
  const distKey = (t) => `${t.dep}|${t.prov}|${t.name}`;
  const inTargets = (hint, targets) => hint && targets.some((t) => t.dep === hint.dep && t.prov === hint.prov && t.name === hint.name);
  function captureProvince() {
    const { ops, areas, label, short, targets } = provinceSelection();
    if (!ops.length) return ui.toast('Elige al menos una operación (venta o alquiler).', 'warn');
    if (!targets.length) return ui.toast('Elige al menos un distrito.', 'warn');
    const pending = GM_getValue(QUEUE_KEY, []).filter((x) => !x.done);
    const resumeSame = pending.length && pending.every((x) => inTargets(x.hint, targets));
    if (resumeSame) { const win = openDashWindow(); return runExclusive(async () => { await captureQueue(); if (!abortFlag) { if (cfg.autoEnrich) await enrichLoop(); flushDB(); if (!abortFlag) await sendToDashboard(win); } }); }
    if (pending.length && !confirm(`Hay ${pending.length} búsquedas pendientes en la cola. ¿Reemplazarlas por ${label}?`)) return;
    const win = openDashWindow();
    runExclusive(async () => {
      abortFlag = false;
      const f = await resolveFormat(targets[0].dep, targets[0].prov);
      if (!f) {
        dashMessage('No se pudo reconocer el formato de búsqueda de urbania.');
        ui.toast('No pude reconocer el formato de las búsquedas de urbania. Abre la búsqueda de cualquier distrito (venta de departamentos, por ejemplo) y vuelve a pulsar «Capturar provincia»: el capturador aprende el formato de esa página.', 'warn');
        return;
      }
      const items = [];
      for (const { dep, prov, name } of targets) for (const op of ops) {
        const hint = { dep, prov, name };
        const title = `${pretty(name)}${areas.length > 1 ? ` (${pretty(prov)})` : ''} · ${op}`;
        if (f.generic) {
          const make = buildSearch(f.template, { ...hint, op, type: '{type}' });
          items.push({ url: buildSearch(f.template, { ...hint, op, type: f.generic }), title, hint, make, split: true, types: SPLIT_TYPES, done: false });
        } else {
          for (const t of SPLIT_TYPES) items.push({ url: buildSearch(f.template, { ...hint, op, type: t }), title: `${title} · ${t.replace(/-/g, ' ')}`, hint, done: false });
        }
      }
      GM_setValue(QUEUE_KEY, items);
      ui.refresh();
      await captureQueue();
      if (abortFlag) { dashMessage('Captura detenida. Pulsa de nuevo «Capturar provincia» para continuar donde quedó.'); return; }
      if (cfg.autoEnrich) await enrichLoop();
      if (abortFlag) return;
      flushDB();
      await sendToDashboard(win);
    });
  }

  /** Flujo principal: capturar todo → (fichas) → enviar al tablero clasificado. */
  function captureAndSend() {
    const win = openDashWindow();
    runExclusive(async () => {
      const r = await captureAll();
      if (r && r.needsCrawl) {
        dashMessage(`Faltan ${r.pending.length} páginas: se leerán abriéndolas en la pestaña de urbania.pe. No la cierres; el envío es automático al terminar.`);
        return startCrawl({ sendAfter: true, from: r });
      }
      if (abortFlag) { dashMessage('Captura detenida. Puedes enviar lo capturado desde el panel.'); return; }
      if (cfg.autoEnrich) await enrichLoop();
      if (abortFlag) { dashMessage('Captura detenida. Puedes enviar lo capturado desde el panel.'); return; }
      await sendToDashboard(win);
    });
  }
  function captureOnly() {
    runExclusive(async () => {
      const r = await captureAll();
      if (r && r.needsCrawl) return startCrawl({ sendAfter: false, from: r });
      if (!abortFlag && cfg.autoEnrich) await enrichLoop();
    });
  }

  /* Cola de búsquedas: para cubrir el 100 % cuando el sitio limita la paginación. */
  function queueAdd() {
    const q = GM_getValue(QUEUE_KEY, []);
    if (q.some((x) => x.url === location.href && !x.done)) return ui.toast('Esta búsqueda ya está en la cola.', 'warn');
    q.push({ url: location.href, title: clean(document.title).slice(0, 80), total: readTotal(document), done: false });
    GM_setValue(QUEUE_KEY, q);
    ui.toast(`Búsqueda añadida a la cola (${q.filter((x) => !x.done).length} pendientes).`, 'ok');
    ui.refresh();
  }
  function queueClear() { GM_setValue(QUEUE_KEY, []); ui.refresh(); }

  /* Recorrido por navegación (respaldo cuando las páginas se generan en el navegador). */
  /* Lee por navegación (abriendo cada página en esta pestaña) las páginas que no
   * se pudieron descargar en segundo plano. El estado sobrevive a cada recarga. */
  function startCrawl(opts = {}) {
    const r = opts.from || {};
    const base = r.base || firstPageUrl(location.href);
    const template = r.template || pageTemplates(document, base)[0];
    const pending = r.pending && r.pending.length ? r.pending.slice() : [];
    const st = { active: true, base, template, pending, done: 0, total: pending.length, found: r.found || 0, added: r.added || 0, sendAfter: !!opts.sendAfter, follow: !pending.length, page: 1 };
    if (st.follow) { st.page = 1; GM_setValue(CRAWL_KEY, st); return crawlStep(); }
    GM_setValue(CRAWL_KEY, st);
    flushDB();
    location.href = pageUrl(template, pending[0]);
  }
  function stopCrawl(msg, noSend) {
    const st = GM_getValue(CRAWL_KEY, null);
    GM_deleteValue(CRAWL_KEY);
    if (st) logRun({ type: 'crawl', pages: st.done, found: st.found, added: st.added, url: st.base });
    ui.progress(null);
    ui.setBusy(false);
    if (msg) ui.toast(msg, 'ok');
    ui.refresh();
    if (st && st.sendAfter && !noSend) runExclusive(() => sendToDashboard(null));
  }
  async function crawlStep() {
    const st = GM_getValue(CRAWL_KEY, null);
    if (!st || !st.active) return;
    ui.setBusy(true);
    await waitForCards(10000);
    await autoScroll();
    const { listings } = scrapeDocument(document, location.href);
    const r = upsert(listings);
    st.found += r.added; st.added += r.added; st.done++;
    const end = () => { GM_setValue(CRAWL_KEY, st); stopCrawl(`Recorrido completo: ${fmt(allListings().length)} avisos guardados (${fmt(st.added)} nuevos).`); };
    if (st.follow) {
      // Sin plantilla conocida: seguir el enlace «siguiente» hasta el final.
      ui.progress(`Recorriendo páginas · página ${st.page} · ${fmt(st.found)} avisos`, 0.5);
      const lim = pageLimit();
      if (!listings.length || st.page >= lim) return end();
      const nxt = nextPageUrl(document, location.href, st.page + 1);
      if (!nxt || nxt === location.href) return end();
      st.page++; GM_setValue(CRAWL_KEY, st);
      await sleep(jitter(Math.max(300, cfg.delayMs)));
      flushDB();
    if (GM_getValue(CRAWL_KEY, null)) location.href = nxt;
      return;
    }
    st.pending.shift();
    ui.progress(`Leyendo páginas restantes · ${st.done} de ${st.total} · ${fmt(allListings().length)} avisos guardados`, st.done / st.total);
    if (!st.pending.length) return end();
    GM_setValue(CRAWL_KEY, st);
    await sleep(jitter(Math.max(300, cfg.delayMs)));
    flushDB();
    if (GM_getValue(CRAWL_KEY, null)) location.href = pageUrl(st.template, st.pending[0]);
  }

  function waitForCards(timeout) {
    return new Promise((resolve) => {
      if (findCards(document).cards.length) return resolve(true);
      const obs = new MutationObserver(() => { if (findCards(document).cards.length) { obs.disconnect(); resolve(true); } });
      obs.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => { obs.disconnect(); resolve(false); }, timeout);
    });
  }
  async function autoScroll() {
    const h = () => document.documentElement.scrollHeight;
    for (let y = 0; y < h(); y += 900) { window.scrollTo(0, y); await sleep(120); }
    window.scrollTo(0, 0);
  }

  /** Abre la ficha de cada aviso pendiente (todas si detailLimit = 0). Guarda por lotes y reintenta errores. */
  async function enrichLoop() {
    abortFlag = false;
    const db = loadDB();
    let todo = Object.values(db.listings).filter((l) => l.url && (!l.detailScrapedAt || (l.detailError && (l.detailTries || 0) < 3)));
    if (cfg.detailLimit > 0) todo = todo.slice(0, cfg.detailLimit);
    if (!todo.length) return;
    const t0 = Date.now();
    let i = 0, geo = 0, errors = 0;
    const pending = {};
    const flush = () => {
      const fresh = loadDB();
      for (const [id, patch] of Object.entries(pending)) if (fresh.listings[id]) fresh.listings[id] = { ...fresh.listings[id], ...patch };
      saveDB(fresh);
      for (const k of Object.keys(pending)) delete pending[k];
    };
    netReset();
    const show = throttle(() => ui.progress(`Fichas ${fmt(i)} de ${fmt(todo.length)} · ${fmt(geo)} con coordenadas · ${NET.conc} a la vez · tiempo restante: ${fmtDur(((Date.now() - t0) / Math.max(1, i)) * (todo.length - i))}`, i / todo.length), 400);
    await pool(todo, Math.max(4, NET.max), async (l) => {
      try {
        const { doc, html } = await fetchDoc(l.url, 3);
        const d = scrapeDetail(doc, html);
        if (d.lat) geo++;
        pending[l.id] = { ...Object.fromEntries(Object.entries(d).filter(([, v]) => v != null && v !== '')), detailError: null };
      } catch (e) {
        if (e.aborted) return;
        errors++;
        pending[l.id] = { detailScrapedAt: nowISO(), detailError: e.message, detailTries: (l.detailTries || 0) + 1 };
      }
      i++;
      if (i % 25 === 0) { flush(); refreshSoon(); }
      show();
    });
    flush();
    ui.toast(`${fmt(i)} fichas procesadas · ${fmt(geo)} con coordenadas${errors ? ` · ${errors} con error (se reintentarán)` : ''}.`, 'ok');
  }

  /* =========================================================================
   * 7. ENVÍO AL TABLERO
   * ========================================================================= */
  const fmt = (n) => (n == null ? '–' : Number(n).toLocaleString('es-PE'));
  function allListings() { return Object.values(loadDB().listings); }

  function download(name, content, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  function exportPayload() {
    const db = loadDB();
    return { kind: 'URBANIA_EXPORT', version: VERSION, exportedAt: nowISO(), batchId: Math.random().toString(36).slice(2), listings: Object.values(db.listings), runs: db.runs || [] };
  }

  /* Ventana del tablero: se abre en el clic (evita el bloqueo de ventanas emergentes) y muestra el progreso. */
  let dashWin = null;
  const LOADING_HTML = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Urbania Intelligence · Preparando datos</title>
<style>body{margin:0;font:14px/1.5 Inter,system-ui,sans-serif;background:#f5f6f8;color:#101828;display:grid;place-items:center;height:100vh}
.c{width:min(440px,90vw);background:#fff;border:1px solid #e4e7ec;border-radius:12px;padding:28px;box-shadow:0 8px 24px rgba(16,24,40,.08)}
h1{font-size:16px;margin:0 0 4px}p{margin:0;color:#5d6b82;font-size:13px}.b{height:6px;background:#eceef2;border-radius:3px;margin:18px 0 10px;overflow:hidden}
.b i{display:block;height:100%;width:2%;background:#101828;transition:width .3s}</style></head>
<body><div class="c"><h1>Preparando datos para el tablero</h1><p id="m">Iniciando la captura en urbania.pe…</p><div class="b"><i id="b"></i></div><p>No cierres esta ventana: los avisos se cargarán aquí automáticamente al terminar.</p></div></body></html>`;
  function openDashWindow() {
    let w = null;
    try { w = window.open('', 'urbania-dashboard'); } catch { /* bloqueada */ }
    if (!w) { ui.toast('El navegador bloqueó la ventana del tablero. Permite ventanas emergentes para urbania.pe.', 'warn'); return null; }
    try { if (w.location.href === 'about:blank') { w.document.open(); w.document.write(LOADING_HTML); w.document.close(); } } catch { /* ya muestra el tablero */ }
    dashWin = w;
    try { window.focus(); } catch { /* sin efecto */ }
    return w;
  }
  function dashProgress(msg, frac) {
    if (!dashWin || dashWin.closed) return;
    try { dashWin.document.getElementById('m').textContent = msg; if (frac != null) dashWin.document.getElementById('b').style.width = Math.max(2, Math.min(100, frac * 100)) + '%'; } catch { /* otro origen */ }
  }
  const dashMessage = (msg) => dashProgress(msg, null);

  /** Comprueba que la URL configurada responde con el tablero (detecta 404 de Vercel). */
  function checkDashboard(url) {
    return new Promise((resolve) => {
      if (typeof GM_xmlhttpRequest !== 'function') return resolve({ ok: true, unknown: true });
      GM_xmlhttpRequest({
        method: 'GET', url, timeout: 12000,
        onload: (r) => {
          const vercelErr = /x-vercel-error:\s*(\S+)/i.exec(r.responseHeaders || '');
          if (r.status === 404 || vercelErr) return resolve({ ok: false, reason: `la dirección no tiene un despliegue activo (${vercelErr ? vercelErr[1] : 'HTTP ' + r.status})` });
          if (r.status >= 400) return resolve({ ok: false, reason: `el servidor respondió HTTP ${r.status}` });
          if (!/Urbania Intelligence/.test(r.responseText || '')) return resolve({ ok: false, reason: 'la dirección responde, pero no es el tablero de Urbania Intelligence' });
          resolve({ ok: true });
        },
        onerror: () => resolve({ ok: false, reason: 'no se pudo conectar con la dirección' }),
        ontimeout: () => resolve({ ok: true, unknown: true }),
      });
    });
  }

  /** Navega la ventana al tablero y transfiere los datos por postMessage (con acuse de recibo). */
  async function sendToDashboard(win) {
    const payload = exportPayload();
    if (!payload.listings.length) { dashMessage('No hay avisos capturados.'); return ui.toast('Aún no hay avisos capturados.', 'warn'); }
    let target;
    try { target = new URL(cfg.dashboardUrl); } catch { ui.openSettings('La URL del tablero no es válida.'); return; }
    ui.progress('Verificando el tablero…', 0.98);
    dashProgress('Verificando el tablero…', 0.98);
    const chk = await checkDashboard(target.origin + '/');
    if (!chk.ok) {
      dashMessage(`No se pudo abrir el tablero: ${chk.reason}. Revisa la URL en los ajustes del capturador.`);
      ui.openSettings(`No se pudo abrir ${target.origin}: ${chk.reason}. Copia la URL exacta desde Vercel (Project → Domains).`);
      return;
    }
    win = win && !win.closed ? win : dashWin && !dashWin.closed ? dashWin : null;
    if (!win) { try { win = window.open('', 'urbania-dashboard'); } catch { /* bloqueada */ } }
    if (!win) { ui.highlightSend(); return ui.toast('Pulsa «Enviar al tablero» para abrir la ventana.', 'warn'); }
    target.hash = 'import';
    win.location.href = target.href;
    ui.progress(`Enviando ${fmt(payload.listings.length)} avisos al tablero…`, 1);
    await new Promise((resolve) => {
      let tries = 0;
      const onMsg = (ev) => {
        if (ev.origin !== target.origin || !ev.data || ev.data.kind !== 'URBANIA_ACK' || ev.data.batchId !== payload.batchId) return;
        cleanup(); ui.toast(`${fmt(ev.data.count)} avisos entregados y clasificados en el tablero.`, 'ok'); resolve();
      };
      const iv = setInterval(() => {
        if (++tries > 80 || win.closed) { cleanup(); ui.toast('El tablero no confirmó la recepción. Comprueba la URL en los ajustes o usa «Respaldo JSON» e impórtalo.', 'warn'); return resolve(); }
        try { win.postMessage(payload, target.origin); } catch { /* cargando */ }
      }, 500);
      function cleanup() { clearInterval(iv); window.removeEventListener('message', onMsg); }
      window.addEventListener('message', onMsg);
    });
  }
  function sendNow() {
    const win = openDashWindow();
    runExclusive(() => sendToDashboard(win));
  }

  function diagnostics() {
    const { cards, strategy } = findCards(document);
    const blobs = extractJsonBlobs(document);
    const report = {
      version: VERSION, url: location.href, at: nowISO(), strategy, cards: cards.length, total: readTotal(document),
      nextPage: nextPageUrl(document, location.href, 2),
      jsonBlobs: blobs.map((b) => ({ kind: b.kind, name: b.name, postings: collectPostingObjects(b.data).length })),
      parsed: scrapeDocument(document, location.href).listings.slice(0, 3),
      dataQa: Array.from(new Set($$(document, '[data-qa]').map((e) => e.getAttribute('data-qa')))).slice(0, 150),
      sampleCardsHtml: cards.slice(0, 2).map((c) => c.outerHTML.slice(0, 8000)),
    };
    download(`urbania-diagnostico-${stamp()}.json`, JSON.stringify(report, null, 2), 'application/json');
  }

  /* =========================================================================
   * 8. INDICADORES SOBRE CADA AVISO
   * ========================================================================= */
  const median = (arr) => { const a = arr.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); if (!a.length) return null; const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
  const areaOf = (l) => l.areaBuilt || l.areaTotal || null;
  const ppm2 = (l) => { const a = areaOf(l); return l.price && a ? l.price / a : null; };

  function injectBadges(force = false) {
    if (force) $$(document, '.ui-badge').forEach((b) => b.remove());
    if (!cfg.showBadges) return;
    const db = loadDB();
    const groups = {};
    for (const l of Object.values(db.listings)) {
      const v = ppm2(l); if (!v) continue;
      const k = `${l.district}|${l.operation}|${l.propertyType}|${l.currency}`;
      (groups[k] = groups[k] || []).push(v);
    }
    for (const card of findCards(document).cards) {
      if (card.querySelector('.ui-badge')) continue;
      const parsed = parseCard(card, { searchUrl: location.href });
      if (!parsed) continue;
      const l = db.listings[parsed.id] || parsed;
      const v = ppm2(l); if (!v) continue;
      const g = groups[`${l.district}|${l.operation}|${l.propertyType}|${l.currency}`] || [];
      const med = g.length >= 5 ? median(g) : null;
      const diff = med ? (v - med) / med : null;
      const hist = l.history && l.history.length > 1 ? l.history : null;
      const drop = hist ? (hist[hist.length - 1].price - hist[0].price) / hist[0].price : 0;
      const b = document.createElement('div');
      b.className = 'ui-badge';
      b.style.cssText = 'position:absolute;top:8px;left:8px;z-index:20;display:flex;align-items:center;gap:8px;padding:5px 9px;border-radius:6px;background:rgba(16,24,40,.9);color:#fff;font:500 12px/1.2 Inter,system-ui,sans-serif;pointer-events:none;box-shadow:0 2px 8px rgba(0,0,0,.2)';
      const color = diff == null ? '#c2c7d0' : diff <= -0.1 ? '#6ee787' : diff >= 0.1 ? '#ff9b9b' : '#c2c7d0';
      b.innerHTML = `<span>${l.currency === 'USD' ? 'US$' : 'S/'} ${Math.round(v).toLocaleString('es-PE')} /m²</span>` +
        (diff != null ? `<span style="color:${color};font-weight:600">${diff > 0 ? '+' : ''}${(diff * 100).toFixed(0)} % vs. distrito</span>` : '') +
        (drop < -0.005 ? `<span style="color:#6ee787;font-weight:600">Precio ${(drop * 100).toFixed(1)} %</span>` : '');
      if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
      card.appendChild(b);
    }
  }

  /* =========================================================================
   * 9. PANEL
   * ========================================================================= */
  const ICON = {
    logo: '<path d="M4 20V10l5-3v13M9 20V4l6 3v13M15 20v-8l5 2v6M2 20h20"/>',
    send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z"/>',
    down: '<path d="M12 3v12M7 10l5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
    min: '<path d="M5 12h14"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  };
  const svg = (name, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;
  const searchKey = (u) => { try { const x = new URL(u); return x.origin + x.pathname.replace(/-pagina-\d+/, '').replace(/\.html$/, ''); } catch { return u; } };

  const ui = (() => {
    const host = document.createElement('div');
    host.id = 'urbania-intelligence';
    host.style.cssText = 'position:fixed;z-index:2147483646;right:20px;bottom:20px;';
    document.documentElement.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
<style>
  :host{all:initial}
  *{box-sizing:border-box;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
  .fab{position:relative;display:flex;align-items:center;gap:8px;height:44px;padding:0 14px 0 12px;border-radius:10px;border:1px solid #2b3442;background:#101828;color:#fff;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 8px 24px rgba(16,24,40,.25)}
  .fab:hover{background:#1d2939}
  .fab .cnt{font-weight:500;color:#98a2b3;font-variant-numeric:tabular-nums}
  .panel{width:360px;max-height:84vh;overflow:auto;background:#fff;color:#101828;border:1px solid #e4e7ec;border-radius:12px;box-shadow:0 16px 48px rgba(16,24,40,.18);display:none}
  .open .panel{display:block}.open .fab{display:none}
  .fab.has-upd::after{content:"";position:absolute;top:-4px;right:-4px;width:10px;height:10px;border-radius:50%;background:#2e90fa;border:2px solid #fff}
  header{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid #eaecf0}
  .logo{width:30px;height:30px;border-radius:8px;background:#101828;color:#fff;display:grid;place-items:center}
  header b{display:block;font-size:14px}header small{display:block;font-size:12px;color:#667085}
  .icon-btn{margin-left:auto;width:30px;height:30px;border:0;border-radius:7px;background:none;color:#667085;cursor:pointer;display:grid;place-items:center}
  .icon-btn:hover{background:#f2f4f7;color:#101828}
  .body{padding:14px 16px 16px}
  .ctx{font-size:12.5px;color:#475467;margin-bottom:12px;line-height:1.45}
  .ctx b{color:#101828;font-weight:600}
  .stats{display:grid;grid-template-columns:repeat(3,1fr);border:1px solid #eaecf0;border-radius:10px;margin-bottom:14px}
  .stat{padding:10px 12px;border-left:1px solid #eaecf0}.stat:first-child{border-left:0}
  .stat b{display:block;font-size:17px;font-weight:650;font-variant-numeric:tabular-nums}
  .stat span{font-size:11.5px;color:#667085}
  .primary{width:100%;height:42px;border:0;border-radius:9px;background:#101828;color:#fff;font-size:13.5px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:8px;cursor:pointer}
  .primary:hover{background:#1d2939}
  .primary:disabled,.btn:disabled{opacity:.45;cursor:not-allowed}
  .row{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}
  .btn{height:36px;border:1px solid #d0d5dd;border-radius:8px;background:#fff;color:#344054;font-size:12.5px;font-weight:500;display:flex;align-items:center;justify-content:center;gap:6px;cursor:pointer}
  .btn:hover{background:#f9fafb}
  .btn.pulse{border-color:#101828;box-shadow:0 0 0 3px rgba(16,24,40,.12)}
  .sec{display:flex;align-items:center;justify-content:space-between;margin:16px 0 8px;font-size:12px;font-weight:600;color:#344054}
  .sec span{font-weight:500;color:#667085}
  .provbox{border:1px solid #eaecf0;border-radius:10px;padding:12px;margin-bottom:14px}
  .provbox .sec{margin-top:0}
  .provbox select[hidden]{display:none}
  .provbox select{width:100%;height:34px;padding:0 8px;border:1px solid #d0d5dd;border-radius:8px;font-size:12.5px;color:#101828;background:#fff}
  .provbox .sel{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  .provbox .ops{display:flex;gap:16px;margin:10px 0 4px;font-size:12.5px;color:#344054}
  .provbox .ops label{display:flex;gap:6px;align-items:center;cursor:pointer}
  .provbox .dsel{margin-top:8px}
  .provbox .dbtn{width:100%;height:34px;padding:0 30px 0 10px;border:1px solid #d0d5dd;border-radius:8px;font-size:12.5px;color:#101828;background:#fff;text-align:left;cursor:pointer;position:relative;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .provbox .dbtn::after{content:"";position:absolute;right:12px;top:13px;width:6px;height:6px;border-right:1.5px solid #667085;border-bottom:1.5px solid #667085;transform:rotate(45deg)}
  .provbox .dlist{display:none;margin-top:6px;border:1px solid #eaecf0;border-radius:8px;padding:8px}
  .provbox .dlist.on{display:block}
  .provbox .dlist input[type=search]{width:100%;height:30px;padding:0 8px;border:1px solid #d0d5dd;border-radius:6px;font-size:12.5px;margin-bottom:6px}
  .provbox .dacts{display:flex;gap:12px;font-size:12px;margin-bottom:4px}
  .provbox .dacts button{border:0;background:none;padding:0;color:#175cd3;cursor:pointer;font-size:12px}
  .provbox .ditems{max-height:190px;overflow:auto}
  .provbox .ditems label{display:flex;gap:8px;align-items:center;padding:4px 2px;font-size:12.5px;color:#344054;cursor:pointer}
  .provbox .ditems .grp{font-size:11px;font-weight:600;color:#667085;text-transform:uppercase;letter-spacing:.04em;margin:6px 2px 2px}
  .provbox .hint{font-size:11.5px;color:#667085;margin:4px 0 10px;line-height:1.4}
  .cur.off{display:none}
  .prog{display:none;margin-top:14px;padding:12px;border:1px solid #eaecf0;border-radius:10px;background:#f9fafb}
  .prog.on{display:block}
  .prog p{margin:0 0 8px;font-size:12.5px;color:#344054;line-height:1.4}
  .bar{height:6px;border-radius:3px;background:#eaecf0;overflow:hidden}
  .bar i{display:block;height:100%;width:0;background:#101828;transition:width .3s}
  .prog .stop{margin-top:10px;height:30px;width:100%}
  .upd{display:none;align-items:center;gap:10px;margin-bottom:12px;padding:9px 10px 9px 12px;border-radius:8px;background:#eff8ff;border:1px solid #b2ddff;font-size:12.5px;color:#194185;line-height:1.35}
  .upd.on{display:flex}.upd span{flex:1}
  .upd button{height:28px;padding:0 10px;border-radius:6px;border:0;background:#175cd3;color:#fff;font-size:12px;font-weight:600;cursor:pointer}
  .links{display:flex;gap:14px;flex-wrap:wrap;margin-top:16px;padding-top:12px;border-top:1px solid #eaecf0}
  .links button{border:0;background:none;padding:0;font-size:12.5px;color:#475467;cursor:pointer}
  .links button:hover{color:#101828;text-decoration:underline}
  .links .danger{color:#b42318;margin-left:auto}
  .cfg{display:none;margin-top:14px;padding:12px;border:1px solid #eaecf0;border-radius:10px}
  .cfg.on{display:block}
  .cfg .err{display:none;margin-bottom:10px;padding:8px 10px;border-radius:8px;background:#fef3f2;color:#b42318;font-size:12px;line-height:1.4}
  .cfg .err.on{display:block}
  .cfg label{display:block;font-size:12px;color:#475467;font-weight:500;margin:8px 0 4px}
  .cfg select,.cfg input[type=text],.cfg input[type=number]{width:100%;height:34px;padding:0 10px;border:1px solid #d0d5dd;border-radius:8px;font-size:12.5px;color:#101828}
  .cfg .url{display:flex;gap:6px}.cfg .url input{flex:1}.cfg .url .btn{height:34px;padding:0 10px}
  .cfg .grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  .cfg .chk{display:flex;gap:8px;align-items:flex-start;font-size:12.5px;color:#344054;font-weight:400;margin-top:10px;line-height:1.35}
  .cfg .hint{font-size:11.5px;color:#667085;margin-top:4px}
  .cfg .ok{color:#067647}.cfg .bad{color:#b42318}
  .toast{position:fixed;right:20px;top:20px;max-width:360px;background:#101828;color:#fff;padding:12px 14px;border-radius:10px;font-size:13px;line-height:1.45;box-shadow:0 12px 32px rgba(16,24,40,.3);border-left:3px solid #98a2b3;opacity:0;transform:translateY(-8px);transition:all .2s;pointer-events:none}
  .toast.on{opacity:1;transform:none}.toast.ok{border-left-color:#32d583}.toast.warn{border-left-color:#fdb022}
</style>
<div class="wrap">
  <button class="fab" title="Urbania Intelligence">${svg('logo', 18)}<span>Capturador</span><span class="cnt" data-k="fab">0</span></button>
  <div class="panel" role="dialog" aria-label="Capturador Urbania Intelligence">
    <header><div class="logo">${svg('logo', 18)}</div><div><b>Urbania Intelligence</b><small>Capturador de avisos · v${VERSION}</small></div><button class="icon-btn" data-a="min" title="Minimizar">${svg('min')}</button></header>
    <div class="body">
      <div class="upd" data-k="upd"><span data-k="updMsg"></span><button data-a="update">Actualizar</button></div>
      <div class="ctx" data-k="ctx"></div>
      <div class="stats">
        <div class="stat"><b data-k="total">0</b><span>Guardados</span></div>
        <div class="stat"><b data-k="search">0</b><span>Esta búsqueda</span></div>
        <div class="stat"><b data-k="detail">0</b><span>Con ficha</span></div>
      </div>
      <div class="provbox">
        <div class="sec">Captura por zona <span data-k="provCount"></span></div>
        <div class="sel"><select data-k="dep" aria-label="Departamento"></select><select data-k="prov" aria-label="Provincia"></select></div>
        <div class="dsel">
          <button class="dbtn" data-a="dtoggle" data-k="dbtn" aria-expanded="false">Todos los distritos</button>
          <div class="dlist" data-k="dlist">
            <input type="search" data-k="dq" placeholder="Buscar distrito">
            <div class="dacts"><button data-a="dall">Todos</button><button data-a="dnone">Ninguno</button></div>
            <div class="ditems" data-k="ditems"></div>
          </div>
        </div>
        <div class="ops"><label><input type="checkbox" data-op="venta">Venta</label><label><input type="checkbox" data-op="alquiler">Alquiler</label></div>
        <div class="hint" data-k="provHint"></div>
        <button class="primary" data-a="prov">${svg('send')}<span data-k="provLabel">Capturar provincia y enviar</span></button>
      </div>
      <div class="cur" data-k="cur">
      <div class="sec" style="margin-top:0">Búsqueda abierta</div>
      <button class="primary" data-a="go">${svg('send')}<span data-k="goLabel">Capturar todo y enviar</span></button>
      <div class="row">
        <button class="btn" data-a="capture">${svg('down')}Solo capturar</button>
        <button class="btn" data-a="send">${svg('send')}Enviar al tablero</button>
      </div>
      </div>
      <div class="sec">Cola de búsquedas <span data-k="queue">vacía</span></div>
      <div class="row" style="margin-top:0">
        <button class="btn" data-a="qadd">${svg('plus')}Añadir búsqueda</button>
        <button class="btn" data-a="qclear">Vaciar cola</button>
      </div>
      <div class="prog"><p class="msg"></p><div class="bar"><i></i></div><button class="btn stop" data-a="stop">${svg('stop', 14)}Detener</button></div>
      <div class="cfg">
        <div class="err"></div>
        <label>URL del tablero</label>
        <div class="url"><input type="text" data-c="dashboardUrl" placeholder="https://tu-proyecto.vercel.app"><button class="btn" data-a="test">Probar</button></div>
        <div class="hint" data-k="testResult">Vercel → tu proyecto → Domains.</div>
        <div class="grid2">
          <div><label>Velocidad</label><select data-c="speed"><option value="maxima">Máxima (hasta 16 a la vez)</option><option value="rapida">Rápida (hasta 10)</option><option value="normal">Normal (hasta 4)</option><option value="prudente">Prudente (1 por vez)</option></select></div>
          <div><label>Máx. páginas (0 = todas)</label><input type="number" data-c="maxPages" min="0"></div>
        </div>
        <label class="chk"><input type="checkbox" data-c="autoEnrich"><span>Incluir ficha completa de cada aviso (coordenadas, antigüedad, amenities). Más lento.</span></label>
        <label class="chk"><input type="checkbox" data-c="showBadges"><span>Mostrar precio/m² y comparación con el distrito sobre cada aviso</span></label>
        <div class="row"><button class="btn" data-a="cfgClose">Cancelar</button><button class="primary" style="height:36px" data-a="save">Guardar</button></div>
      </div>
      <div class="links">
        <button data-a="cfg">Ajustes</button>
        <button data-a="backup">Respaldo JSON</button>
        <button data-a="diag">Diagnóstico</button>
        <button data-a="checkUpd">Buscar actualización</button>
        <button class="danger" data-a="clear">Borrar datos</button>
      </div>
    </div>
  </div>
  <div class="toast" role="status"></div>
</div>`;
    const wrap = root.querySelector('.wrap');
    const q = (s) => root.querySelector(s);
    const set = (k, v) => { const el = root.querySelector(`[data-k="${k}"]`); if (el) el.textContent = v; };

    function fillCfg() {
      for (const inp of root.querySelectorAll('[data-c]')) {
        const k = inp.getAttribute('data-c');
        if (inp.type === 'checkbox') inp.checked = !!cfg[k]; else inp.value = cfg[k];
      }
    }
    function readCfg() {
      for (const inp of root.querySelectorAll('[data-c]')) {
        const k = inp.getAttribute('data-c');
        cfg[k] = inp.type === 'checkbox' ? inp.checked : inp.type === 'number' ? Math.max(0, +inp.value || 0) : inp.tagName === 'SELECT' ? inp.value : inp.value.trim().replace(/\/+$/, '');
      }
      cfg.delayMs = DEFAULT_CFG.delayMs;
    }
    function openSettings(error) {
      wrap.classList.add('open');
      fillCfg();
      q('.cfg').classList.add('on');
      const e = q('.cfg .err');
      e.textContent = error || ''; e.classList.toggle('on', !!error);
    }

    const actions = {
      update: () => installUpdate(),
      prov: () => captureProvince(),
      dtoggle: () => { const l = q('[data-k="dlist"]'); const on = l.classList.toggle('on'); q('[data-k="dbtn"]').setAttribute('aria-expanded', String(on)); if (on) { drawDistricts(); q('[data-k="dq"]').focus(); } },
      dall: () => { cfg.provDistricts = null; saveCfg(); drawDistricts(); refresh(); },
      dnone: () => { cfg.provDistricts = []; saveCfg(); drawDistricts(); refresh(); },
      checkUpd: () => checkUpdate(true).then((v) => { if (!v) toast('No se pudo consultar GitHub. Revisa tu conexión.', 'warn'); else if (cmpVer(v, VERSION) <= 0) toast(`Tienes la última versión (v${VERSION}).`); }),
      go: () => captureAndSend(),
      capture: () => captureOnly(),
      send: () => { q('[data-a="send"]').classList.remove('pulse'); sendNow(); },
      qadd: () => queueAdd(),
      qclear: () => { if (confirm('¿Vaciar la cola de búsquedas?')) queueClear(); },
      stop: () => { abortFlag = true; if (GM_getValue(CRAWL_KEY, null)) stopCrawl('Recorrido detenido. Lo capturado queda guardado.', true); else toast('Deteniendo… El progreso queda guardado para reanudar.', 'ok'); },
      min: () => wrap.classList.remove('open'),
      cfg: () => (q('.cfg').classList.contains('on') ? q('.cfg').classList.remove('on') : openSettings()),
      cfgClose: () => q('.cfg').classList.remove('on'),
      save: () => {
        readCfg();
        try { new URL(cfg.dashboardUrl); } catch { return openSettings('La URL del tablero no es válida.'); }
        saveCfg(); q('.cfg').classList.remove('on'); toast('Ajustes guardados.', 'ok'); injectBadges(true);
      },
      test: async () => {
        readCfg();
        const el = q('[data-k="testResult"]');
        let u; try { u = new URL(cfg.dashboardUrl); } catch { el.className = 'hint bad'; el.textContent = 'URL no válida.'; return; }
        el.className = 'hint'; el.textContent = 'Comprobando…';
        const r = await checkDashboard(u.origin + '/');
        el.className = 'hint ' + (r.ok ? 'ok' : 'bad');
        el.textContent = r.ok ? (r.unknown ? 'No se pudo verificar, pero la URL parece accesible.' : 'Conexión correcta con el tablero.') : `Error: ${r.reason}.`;
      },
      backup: () => download(`urbania-respaldo-${stamp()}.json`, JSON.stringify(exportPayload()), 'application/json'),
      diag: () => { diagnostics(); toast('Diagnóstico descargado.', 'ok'); },
      clear: () => { if (confirm('¿Eliminar todos los avisos guardados en el capturador? El tablero conserva sus propios datos.')) { saveDB({ listings: {}, runs: [] }); GM_deleteValue(RESUME_KEY); injectBadges(true); refresh(); toast('Datos eliminados.', 'ok'); } },
    };
    q('.fab').onclick = () => { wrap.classList.add('open'); refresh(); };
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      e.preventDefault();
      const fn = actions[b.getAttribute('data-a')];
      if (fn) Promise.resolve(fn()).catch((err) => { console.error(err); toast('Error: ' + err.message, 'warn'); progress(null); });
    });

    let tt;
    function toast(msg, kind) {
      const t = q('.toast'); t.textContent = msg; t.className = `toast on ${kind || ''}`;
      clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), kind === 'warn' ? 9000 : 5000);
    }
    function progress(msg, frac) {
      const p = q('.prog');
      if (msg == null) { p.classList.remove('on'); return; }
      wrap.classList.add('open');
      p.classList.add('on'); q('.prog .msg').textContent = msg; q('.bar i').style.width = Math.min(100, Math.round((frac || 0) * 100)) + '%';
      dashProgress(msg, frac);
    }
    function setBusy(on) {
      for (const a of ['go', 'prov', 'capture', 'send', 'qadd', 'qclear', 'clear']) { const b = q(`[data-a="${a}"]`); if (b) b.disabled = on; }
    }
    function highlightSend() { wrap.classList.add('open'); q('[data-a="send"]').classList.add('pulse'); }
    let refresh = function () {
      const all = allListings();
      const key = searchKey(location.href);
      const total = readTotal(document);
      const inSearch = all.filter((l) => l.searchUrl && searchKey(l.searchUrl) === key).length;
      const queue = GM_getValue(QUEUE_KEY, []);
      const qp = queue.filter((x) => !x.done).length;
      set('total', fmt(all.length));
      set('search', fmt(inSearch));
      set('detail', fmt(all.filter((l) => l.detailScrapedAt && !l.detailError).length));
      set('fab', fmt(all.length));
      set('queue', queue.length ? `${qp} pendiente${qp === 1 ? '' : 's'} de ${queue.length}` : 'vacía');
      set('goLabel', qp ? `Capturar cola (${qp}) y enviar` : 'Capturar todo y enviar');
      const cards = findCards(document).cards.length;
      q('[data-k="ctx"]').innerHTML = cards
        ? `Búsqueda actual: <b>${total ? fmt(total) + ' resultados' : cards + ' avisos en esta página'}</b>. Se recorrerán todas las páginas${cfg.autoEnrich ? ' y sus fichas' : ''}.`
        : 'Elige la zona y los distritos que quieras capturar. No hace falta abrir una búsqueda.';
    }
    function showUpdate(latest) {
      const box = q('[data-k="upd"]'); if (!box) return;
      box.classList.toggle('on', !!latest);
      if (latest) set('updMsg', `Nueva versión v${latest} publicada en GitHub (tienes v${VERSION}).`);
      q('.fab').classList.toggle('has-upd', !!latest);
    }
    // Selector de provincia
    const depSel = q('[data-k="dep"]'), provSel = q('[data-k="prov"]');
    depSel.innerHTML = Object.entries(PRESETS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('') +
      '<optgroup label="Departamento">' + Object.keys(UBIGEO).sort().map((d) => `<option value="${d}">${pretty(d)}</option>`).join('') + '</optgroup>';
    const fillProv = () => {
      const preset = PRESETS[depSel.value];
      provSel.hidden = !!preset; q('.provbox .sel').style.gridTemplateColumns = preset ? '1fr' : '1fr 1fr';
      if (preset) { provSel.innerHTML = ''; return; }
      const provs = Object.keys(UBIGEO[depSel.value]).sort();
      provSel.innerHTML = provs.map((p) => `<option value="${p}">${pretty(p)}</option>`).join('');
      if (provs.includes(cfg.provName)) provSel.value = cfg.provName; else provSel.value = provs.includes(depSel.value) ? depSel.value : provs[0];
    };
    depSel.value = provinceSelection().dep; fillProv();
    const opsSel = () => [...root.querySelectorAll('[data-op]')].filter((x) => x.checked).map((x) => x.getAttribute('data-op'));
    root.querySelectorAll('[data-op]').forEach((x) => { x.checked = provinceSelection().ops.includes(x.getAttribute('data-op')); });
    const saveProv = () => { cfg.provDep = depSel.value; cfg.provName = provSel.value || cfg.provName; cfg.provOps = opsSel(); saveCfg(); refresh(); };
    // Al cambiar de zona se vuelve a «todos los distritos».
    const zoneChanged = () => { cfg.provDistricts = null; saveProv(); drawDistricts(); };
    depSel.addEventListener('change', () => { fillProv(); zoneChanged(); });
    provSel.addEventListener('change', zoneChanged);
    function drawDistricts() {
      const { all, targets, isAll, areas } = provinceSelection();
      const chosen = Array.isArray(cfg.provDistricts) ? new Set(cfg.provDistricts) : null;
      const qv = norm(q('[data-k="dq"]').value);
      let html = '', lastProv = '';
      for (const t of all) {
        if (qv && !norm(t.name).includes(qv)) continue;
        if (areas.length > 1 && t.prov !== lastProv) { html += `<div class="grp">${pretty(t.prov)}</div>`; lastProv = t.prov; }
        const k = distKey(t);
        html += `<label><input type="checkbox" value="${k}" ${!chosen || chosen.has(k) ? 'checked' : ''}>${pretty(t.name)}</label>`;
      }
      q('[data-k="ditems"]').innerHTML = html || '<div class="grp">Sin coincidencias</div>';
    }
    q('[data-k="dq"]').addEventListener('input', drawDistricts);
    q('[data-k="ditems"]').addEventListener('change', (e) => {
      const { all } = provinceSelection();
      const cur = Array.isArray(cfg.provDistricts) ? new Set(cfg.provDistricts) : new Set(all.map(distKey));
      e.target.checked ? cur.add(e.target.value) : cur.delete(e.target.value);
      cfg.provDistricts = cur.size === all.length ? null : [...cur];
      saveCfg(); refresh();
    });
    root.querySelectorAll('[data-op]').forEach((x) => x.addEventListener('change', saveProv));
    const baseRefresh = refresh;
    refresh = function () {
      baseRefresh();
      const { ops, label, short, districts, total, targets, isAll } = provinceSelection();
      const none = Array.isArray(cfg.provDistricts) && !cfg.provDistricts.length;
      set('provCount', isAll ? `${total} distritos` : `${districts} de ${total} distritos`);
      set('dbtn', none ? 'Ningún distrito seleccionado' : isAll ? `Todos los distritos (${total})` : districts <= 3 ? targets.map((t) => pretty(t.name)).join(', ') : `${districts} distritos seleccionados`);
      const searches = districts * Math.max(1, ops.length);
      q('[data-a="prov"]').disabled = none || busy;
      set('provHint', `${isAll ? `Recorre los ${total} distritos de ${label}` : `Recorre ${districts === 1 ? label : label}`}${ops.length ? ` (${ops.join(' y ')})` : ''}: ${searches} ${searches === 1 ? 'búsqueda' : 'búsquedas'}, todas sus páginas, y envía todo al tablero.${isAll && total > 10 ? ' Para ir más rápido, elige solo los distritos que necesites.' : ''}`);
      const queue = GM_getValue(QUEUE_KEY, []);
      const left = queue.filter((x) => !x.done && inTargets(x.hint, targets)).length;
      set('provLabel', left ? `Continuar ${short} (${left} búsquedas pendientes)` : `Capturar ${short} y enviar`);
      q('[data-k="cur"]').classList.toggle('off', !findCards(document).cards.length);
    };
    return { toast, progress, refresh: () => refresh(), setBusy, highlightSend, openSettings, showUpdate };
  })();

  /* =========================================================================
   * 9b. ACTUALIZACIÓN AUTOMÁTICA DESDE GITHUB
   * Tampermonkey instala solo las versiones nuevas (@updateURL) según su intervalo
   * de revisión. Además, el capturador consulta GitHub al cargar y avisa en el
   * panel apenas hay una versión publicada, con un botón para instalarla ya.
   * ========================================================================= */
  function cmpVer(a, b) {
    const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
    return 0;
  }
  function checkUpdate(force) {
    const st = GM_getValue(UPDATE_KEY, {});
    if (!force && st.checkedAt && Date.now() - st.checkedAt < UPDATE_EVERY_MS) {
      ui.showUpdate(st.latest && cmpVer(st.latest, VERSION) > 0 ? st.latest : null);
      return Promise.resolve(st.latest || null);
    }
    return new Promise((resolve) => {
      GM_xmlhttpRequest({
        method: 'GET', url: `${UPDATE_URL}?t=${Date.now()}`, timeout: 15000,
        headers: { 'Cache-Control': 'no-cache' },
        onload: (r) => {
          const m = r.status === 200 && /^\/\/\s*@version\s+([\d.]+)/m.exec(r.responseText || '');
          if (!m) return resolve(null);
          GM_setValue(UPDATE_KEY, { checkedAt: Date.now(), latest: m[1] });
          ui.showUpdate(cmpVer(m[1], VERSION) > 0 ? m[1] : null);
          resolve(m[1]);
        },
        onerror: () => resolve(null), ontimeout: () => resolve(null),
      });
    });
  }
  function installUpdate() {
    // Tampermonkey intercepta la URL .user.js y muestra su pantalla de actualización (un clic).
    window.open(UPDATE_URL, '_blank');
    GM_deleteValue(UPDATE_KEY);
    ui.toast('Confirma la actualización en la pestaña de Tampermonkey y luego recarga esta página.');
  }

  /* =========================================================================
   * 10. ARRANQUE
   * ========================================================================= */
  GM_registerMenuCommand('Abrir capturador', () => ui.refresh() || document.getElementById('urbania-intelligence').shadowRoot.querySelector('.fab').click());
  GM_registerMenuCommand('Configurar URL del tablero', () => ui.openSettings());
  GM_registerMenuCommand('Buscar actualización', () => checkUpdate(true).then((v) => v && cmpVer(v, VERSION) > 0 ? installUpdate() : ui.toast(v ? `Tienes la última versión (v${VERSION}).` : 'No se pudo consultar GitHub.', v ? '' : 'warn')));
  checkUpdate(false);

  ui.refresh();
  if (GM_getValue(CRAWL_KEY, null)) crawlStep();
  else waitForCards(6000).then(() => { injectBadges(); ui.refresh(); });

  let mo;
  new MutationObserver((muts) => {
    if (muts.every((m) => [...m.addedNodes].every((n) => n.nodeType === 1 && n.classList && n.classList.contains('ui-badge')))) return;
    clearTimeout(mo); mo = setTimeout(() => { injectBadges(); ui.refresh(); }, 800);
  }).observe(document.body, { childList: true, subtree: true });
})();

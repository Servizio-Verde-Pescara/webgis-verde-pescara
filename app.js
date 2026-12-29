/* WebGIS del Verde pubblico – Comune di Pescara */
(function () {
  'use strict';

  /* ---------- 1. CONFIGURAZIONE (modificare qui se cambiano file o campi) ---------- */
  const CONFIG = {
    fileAlberi: 'data/alberi.geojson',
    fileParchi: 'data/parchi_giardini_aree_verdi.geojson',
    // GitHub Pages distingue maiuscole e minuscole: i nomi vengono provati in ordine
    fileLimite: ['data/limite_amministrativo.geojson', 'data/Limite_amministrativo.geojson'],
    colori: {
      albero: '#22C55E', alberoBordo: '#16A34A',
      ceppaia: '#EA580C', ceppaiaBordo: '#DC2626',
      parco: '#4ADE80', parcoBordo: '#15803D',
      area: '#A3E635', areaBordo: '#65A30D',
      evidenza: '#F59E0B', limite: '#B91C1C'
    },
    centro: [42.4618, 14.2161],
    zoom: 13,
    alberi: { id: 'IDobj', cartellino: 'cartellino', specie: 'specie', altezza: 'altezza', via: 'via', ceppaia: 'condizione' },
    parchi: { id: 'fid', nome: 'name', superficie: 'superficie' },
    servizi: [
      { campo: 'area_cani',         nome: 'Area cani',            icona: 'fa-dog' },
      { campo: 'area_giochi',       nome: 'Area giochi',          icona: 'fa-child-reaching' },
      { campo: 'chioschi_stutture', nome: 'Chioschi / strutture', icona: 'fa-store' },
      { campo: 'panchine',          nome: 'Panchine',             icona: 'fa-chair' },
      { campo: 'tavoli_pic_nic',    nome: 'Tavoli pic-nic',       icona: 'fa-utensils' }
    ]
  };

  /* ---------- 2. UTILITÀ ---------- */
  const $ = (s) => document.querySelector(s);
  const pulisci = (v) => String(v ?? '').replace(/\uFFFD/g, '').replace(/\s+/g, ' ').trim();
  const norma = (v) => pulisci(v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n).toLocaleString('it-IT');
  const siNo = (v) => ['si', 'sì'].includes(pulisci(v).toLowerCase());
  const mobile = () => window.matchMedia('(max-width:720px)').matches;

  /* ---------- 3. MAPPA E BASI ---------- */
  const map = L.map('mappa', { preferCanvas: true, zoomControl: false, maxZoom: 20 }).setView(CONFIG.centro, CONFIG.zoom);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

  const basi = {
    osm: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxNativeZoom: 19, maxZoom: 20 }),
    satellite: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { attribution: 'Tiles &copy; Esri, Maxar, Earthstar Geographics', maxNativeZoom: 19, maxZoom: 20 })
  };
  let baseAttiva = basi.osm.addTo(map);
  // Il filtro "chiaro" (vedi style.css) vale solo con OpenStreetMap: il satellite resta a colori
  map.getContainer().classList.add('base-chiara');

  const cluster = L.markerClusterGroup({
    maxClusterRadius: 60,
    disableClusteringAtZoom: 18,
    showCoverageOnHover: false,
    iconCreateFunction: (c) => {
      const n = c.getChildCount();
      const classe = n < 20 ? 'piccolo' : n < 100 ? 'medio' : n <= 500 ? 'grande' : 'enorme';
      const d = { piccolo: 30, medio: 36, grande: 42, enorme: 48 }[classe];
      return L.divIcon({ html: num(n), className: `grappolo-icona ${classe}`, iconSize: [d, d] });
    }
  });
  const gruppoParchi = L.featureGroup().addTo(map);
  const evidenza = L.layerGroup().addTo(map);

  /* ---------- 4. STATO ---------- */
  let alberi = [];   // { p: proprietà, ll: L.LatLng | null, m: marker }
  let parchi = [];   // { p, nome, tipo, layer, vie }
  let visibili = [];
  let areeVisibili = [];
  const filtri = { condizione: '', specie: '', via: '', servizi: new Set() };
  let selezione = null;
  let limite = null;
  let parcoSelezionato = null;

  /* ---------- 5. CARICAMENTO DATI ---------- */
  async function leggi(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: errore ${r.status}`);
    return r.json();
  }

  function preparaAlberi(gj) {
    const F = CONFIG.alberi;
    alberi = gj.features.map((f) => {
      const x = f.properties;
      const cart = pulisci(x[F.cartellino]);
      const p = {
        id: pulisci(x[F.id]),
        // "--", "-", "sc" = senza cartellino
        cartellino: /^(-+|sc)?$/i.test(cart) ? '' : cart,
        specie: pulisci(x[F.specie]),
        altezza: x[F.altezza],
        via: pulisci(x[F.via]),
        ceppaia: siNo(x[F.ceppaia])
      };
      const c = f.geometry && f.geometry.coordinates;
      const a = { p, ll: c ? L.latLng(c[1], c[0]) : null, m: null };
      if (a.ll) {
        a.m = L.circleMarker(a.ll, {
          radius: 6, weight: 1.5, fillOpacity: 0.95,
          color: p.ceppaia ? CONFIG.colori.ceppaiaBordo : CONFIG.colori.alberoBordo,
          fillColor: p.ceppaia ? CONFIG.colori.ceppaia : CONFIG.colori.albero
        });
        a.m.on('click', (e) => schedaAlbero(a, e.originalEvent));
      }
      return a;
    });
  }

  function preparaParchi(gj) {
    const F = CONFIG.parchi;
    parchi = gj.features.filter((f) => f.geometry).map((f) => {
      const p = f.properties;
      const nome = pulisci(p[F.nome]).replace(/"/g, '') || 'Area senza nome';
      // Se in futuro esiste il campo "tipologia" viene usato; altrimenti si deduce dal nome
      const tipo = pulisci(p.tipologia) || (/^verde pubblico/i.test(nome) ? 'Area verde' : 'Parco / giardino');
      const isArea = /area/i.test(tipo);
      const stile = {
        color: isArea ? CONFIG.colori.areaBordo : CONFIG.colori.parcoBordo, weight: 2, opacity: 1,
        fillColor: isArea ? CONFIG.colori.area : CONFIG.colori.parco, fillOpacity: 0.35
      };
      const layer = L.geoJSON(f, { style: stile });
      const o = { p, nome, tipo, isArea, layer, stile, vie: [] };
      layer.on('click', (e) => schedaParco(o, e.originalEvent));
      return o;
    });
  }

  function collegaParchiEVie() {
    parchi.forEach((o) => {
      const b = o.layer.getBounds().pad(0.05); // piccolo margine per includere alberi sul bordo
      const vieSet = new Set();
      alberi.forEach((a) => {
        if (a.ll && a.p.via && b.contains(a.ll)) vieSet.add(a.p.via);
      });
      o.vie = [...vieSet];
    });
  }

  // Pane dedicato: sopra parchi e alberi singoli (400), sotto cluster (600) e popup (700)
  map.createPane('limite');
  map.getPane('limite').style.zIndex = 450;
  map.getPane('limite').style.pointerEvents = 'none';
  const rendererLimite = L.svg({ pane: 'limite', padding: 0.5 });

  async function caricaLimite() {
    for (const url of CONFIG.fileLimite) {
      try {
        const gj = await leggi(url);
        controllaCRS(gj, url);
        const geometrie = geometrieLimite(gj);
        if (!geometrie.length) throw new Error(`${url}: nessun poligono o linea da disegnare (controllare il tipo di geometria in QGIS)`);

        const vertice = primoVertice(geometrie[0].coordinates);
        console.log(`Limite amministrativo caricato da ${url} | feature: ${gj.features ? gj.features.length : 1}` +
          ` | geometrie: ${geometrie.map((g) => g.type).join(', ')} | primo vertice [lon, lat, z]: ${JSON.stringify(vertice)}`);

        // L.geoJSON legge [lon, lat] e anche [lon, lat, z]
        limite = L.geoJSON({ type: 'GeometryCollection', geometries: geometrie }, {
          pane: 'limite',
          renderer: rendererLimite,
          interactive: false,
          style: { pane: 'limite', renderer: rendererLimite, color: CONFIG.colori.limite, weight: 3, opacity: 1, dashArray: '8 6', fill: false }
        });
        $('#liv-limite').disabled = false;
        $('#liv-limite').checked = true;
        aggiornaLimite();
        return;
      } catch (err) {
        limite = null;
        console.error('Limite amministrativo:', err.message);
      }
    }
    $('#liv-limite').checked = false;
    $('#liv-limite').disabled = true;
  }

  // Primo vertice a qualsiasi livello di annidamento
  const primoVertice = (c) => (typeof c[0] === 'number' ? c : primoVertice(c[0]));

  // Estrae poligoni (ed eventuali linee) da FeatureCollection, Feature, GeometryCollection o geometria semplice
  function geometrieLimite(g) {
    if (!g) return [];
    if (g.type === 'FeatureCollection') return g.features.flatMap(geometrieLimite);
    if (g.type === 'Feature') return geometrieLimite(g.geometry);
    if (g.type === 'GeometryCollection') return g.geometries.flatMap(geometrieLimite);
    return /^(Multi)?(Polygon|LineString)$/.test(g.type) && g.coordinates.length ? [g] : [];
  }

  // Leaflet richiede gradi WGS84 (EPSG:4326 / CRS84)
  function controllaCRS(gj, url) {
    const crs = gj.crs && gj.crs.properties && gj.crs.properties.name;
    if (crs && !/CRS84|4326/.test(crs)) throw new Error(`${url}: CRS "${crs}" non supportato, esportare in EPSG:4326`);
    const geometrie = geometrieLimite(gj);
    const g = geometrie[0];
    if (!g) return;
    const [x, y] = primoVertice(g.coordinates);
    if (Math.abs(x) > 180 || Math.abs(y) > 90) throw new Error(`${url}: coordinate non in gradi (${x}, ${y}), esportare in EPSG:4326`);
  }

  function aggiornaLimite() {
    if (!limite) return;
    if ($('#liv-limite').checked) limite.addTo(map);
    else map.removeLayer(limite);
  }

  /* ---------- 6. FILTRI E RIDISEGNO ---------- */
  function aggiornaAlberi() {
    visibili = alberi.filter(({ p }) =>
      (!filtri.condizione || p.ceppaia === (filtri.condizione === 'si')) &&
      (!filtri.specie || p.specie === filtri.specie) &&
      (!filtri.via || p.via === filtri.via));
    cluster.clearLayers();
    if ($('#liv-alberi').checked) {
      cluster.addLayers(visibili.filter((a) => a.m).map((a) => a.m));
      if (!map.hasLayer(cluster)) map.addLayer(cluster);
    } else {
      map.removeLayer(cluster);
    }
    aggiornaUI();
  }

  function aggiornaParchi() {
    gruppoParchi.clearLayers();
    areeVisibili = parchi.filter((o) => [...filtri.servizi].every((c) => siNo(o.p[c])));
    areeVisibili
      .filter((o) => $(o.isArea ? '#liv-aree' : '#liv-parchi').checked)
      .forEach((o) => { gruppoParchi.addLayer(o.layer); o.layer.bringToBack(); });
    if (parcoSelezionato) evidenziaParco(parcoSelezionato);
    aggiornaUI();
  }

  // Numero con separatore delle migliaia anche a quattro cifre (es. 1.240)
  const migliaia = (n) => n.toLocaleString('it-IT', { useGrouping: 'always' });

  // Elementi in mappa dopo filtri e interruttori dei livelli; restituisce i due conteggi
  function aggiornaConteggi() {
    const nAlberi = $('#liv-alberi').checked ? visibili.length : 0;
    const nParchi = areeVisibili.filter((o) => $(o.isArea ? '#liv-aree' : '#liv-parchi').checked).length;
    $('#n-alberi').textContent = migliaia(nAlberi);
    $('#n-parchi').textContent = migliaia(nParchi);
    $('#riepilogo').textContent = `Risultati attuali: ${migliaia(nAlberi)} ${nAlberi === 1 ? 'albero' : 'alberi'} · ` +
      `${migliaia(nParchi)} ${nParchi === 1 ? 'parco / area verde' : 'parchi / aree verdi'}`;
    return { nAlberi, nParchi };
  }

  function aggiornaUI() {
    const { nAlberi, nParchi } = aggiornaConteggi();
    const perAlberi = [];
    if (filtri.condizione) perAlberi.push(filtri.condizione === 'si' ? 'Ceppaie / assenti' : 'Alberi presenti');
    if (filtri.specie) perAlberi.push(filtri.specie);
    if (filtri.via) perAlberi.push(filtri.via);
    const perParchi = CONFIG.servizi.filter((s) => filtri.servizi.has(s.campo)).map((s) => s.nome);
    const testi = [];
    if (perAlberi.length) testi.push(`${perAlberi.join(' · ')} (${migliaia(nAlberi)})`);
    if (perParchi.length) testi.push(`${perParchi.join(' · ')} (${migliaia(nParchi)})`);
    $('#filtro-attivo').hidden = !testi.length;
    $('#filtro-attivo span').textContent = testi.join(' · ');
    aggiornaStatistiche();
  }

  function aggiornaStatistiche() {
    const b = map.getBounds();
    const parchiOk = areeVisibili.filter((o) => !o.isArea);
    const areeOk = areeVisibili.filter((o) => o.isArea);
    const sup = areeVisibili.reduce((t, o) => t + (Number(o.p[CONFIG.parchi.superficie]) || 0), 0);
    const voci = [
      [visibili.length, 'alberi censiti (filtro attivo)'],
      [visibili.filter((a) => a.ll && b.contains(a.ll)).length, 'nell\'area inquadrata'],
      [visibili.filter((a) => a.p.ceppaia).length, 'ceppaie o assenti'],
      [new Set(visibili.map((a) => a.p.specie).filter(Boolean)).size, 'specie o generi'],
      [parchiOk.length, 'poligoni di parchi e giardini'],
      [areeOk.length, 'aree di verde pubblico'],
      [sup / 10000, 'ettari complessivi', 1]
    ];
    $('#contatori').innerHTML = voci.map(([v, t, dec]) =>
      `<div><b>${v.toLocaleString('it-IT', { maximumFractionDigits: dec || 0 })}</b><span>${t}</span></div>`).join('');

    const top = conta(visibili, 'specie').slice(0, 8);
    const max = top.length ? top[0][1] : 1;
    $('#top-specie').innerHTML = top.map(([s, n]) =>
      `<li><div><i>${esc(s)}</i><span>${num(n)}</span></div><span class="b" style="width:${(n / max) * 100}%"></span></li>`).join('');
  }

  function conta(lista, campo) {
    const m = new Map();
    lista.forEach((a) => { const v = a.p[campo]; if (v) m.set(v, (m.get(v) || 0) + 1); });
    return [...m].sort((x, y) => y[1] - x[1]);
  }

  function popolaControlli() {
    [['#f-specie', 'specie'], ['#f-via', 'via']].forEach(([sel, campo]) => {
      conta(alberi, campo)
        .sort((a, b) => a[0].localeCompare(b[0], 'it'))
        .forEach(([v, n]) => $(sel).add(new Option(`${v} (${num(n)})`, v)));
    });
    $('#f-servizi').innerHTML = CONFIG.servizi.map((s) =>
      `<label><input type="checkbox" value="${s.campo}"><span><i class="fa-solid ${s.icona}"></i>${s.nome}</span></label>`).join('');
    $('#legenda-servizi').innerHTML = CONFIG.servizi.map((s) =>
      `<li><i class="fa-solid ${s.icona}"></i> ${s.nome}</li>`).join('');
  }

  function azzeraFiltri() {
    Object.assign(filtri, { condizione: '', specie: '', via: '' });
    filtri.servizi.clear();
    ['#f-condizione', '#f-specie', '#f-via'].forEach((s) => { $(s).value = ''; });
    document.querySelectorAll('#f-servizi input').forEach((i) => { i.checked = false; });
    aggiornaParchi();
    aggiornaAlberi();
  }

  /* ---------- 7. SCHEDA INFORMATIVA ---------- */
  function evidenziaParco(o) {
    parcoSelezionato = o;
    o.layer.setStyle({ color: CONFIG.colori.evidenza, weight: 4, opacity: 1, fillOpacity: 0.45 });
    if (!gruppoParchi.hasLayer(o.layer)) return;
    o.layer.bringToFront();
    // Gli alberi dentro l'area tornano sopra il poligono, così restano visibili e cliccabili
    const riquadro = o.layer.getBounds();
    visibili.forEach((a) => { if (a.m && map.hasLayer(a.m) && riquadro.contains(a.ll)) a.m.bringToFront(); });
  }

  function deselezionaParco() {
    if (!parcoSelezionato) return;
    const { layer, stile } = parcoSelezionato;
    layer.setStyle(stile);
    if (gruppoParchi.hasLayer(layer)) layer.bringToBack();
    parcoSelezionato = null;
  }

  // Apre un riquadro "a molla" a partire dal punto (x, y) dello schermo; se già aperto ripete l'effetto
  function animaApertura(el, x, y) {
    el.style.transition = 'none';
    el.classList.remove('aperto');
    el.style.transformOrigin = x === undefined ? 'top right' : `${x - el.offsetLeft}px ${y - el.offsetTop}px`;
    void el.offsetWidth;
    el.style.transition = '';
    el.classList.add('aperto');
  }

  function apriScheda(titolo, righe, zoom, evento) {
    $('#scheda-titolo').textContent = titolo;
    $('#scheda-righe').innerHTML = righe.map(([k, v]) => `<tr><th scope="row">${k}</th><td>${v}</td></tr>`).join('');
    selezione = zoom;
    if (mobile()) { chiudiDrawer(); chiudiChat(); }
    $('.scheda-corpo').scrollTop = 0;
    animaApertura($('#scheda'), evento && evento.clientX, evento && evento.clientY);
  }

  const testo = (v) => (v === null || v === undefined || v === '' ? '<span class="nota">n.d.</span>' : esc(v));

  function schedaAlbero(a, evento) {
    const p = a.p;
    deselezionaParco();
    evidenzia(a);
    apriScheda(p.specie || 'Albero', [
      ['ID', testo(p.id)],
      ['N. cartellino', testo(p.cartellino)],
      ['Specie', p.specie ? `<i>${esc(p.specie)}</i>` : testo('')],
      ['Altezza', p.altezza ? `${num(p.altezza)} m` : testo('')],
      ['Via / località', testo(p.via)],
      ['Ceppaia o assente', p.ceppaia
        ? '<span class="tag ceppaia"><i class="fa-solid fa-triangle-exclamation"></i>Sì</span>'
        : '<span class="tag no">No</span>']
    ], () => a.ll && map.setView(a.ll, 19), evento);
  }

  function schedaParco(o, evento) {
    deselezionaParco();
    evidenza.clearLayers();
    evidenziaParco(o);
    const sup = Number(o.p[CONFIG.parchi.superficie]);
    const righe = [
      ['ID', testo(o.p[CONFIG.parchi.id])],
      ['Nome', testo(o.nome)],
      ['Tipologia', testo(o.tipo)],
      ['Superficie', sup ? `${num(sup)} m²` : testo('')]
    ].concat(CONFIG.servizi.map((s) => [
      `<i class="fa-solid ${s.icona}"></i> ${s.nome}`,
      siNo(o.p[s.campo])
        ? '<span class="tag si"><i class="fa-solid fa-check"></i>Sì</span>'
        : '<span class="tag no"><i class="fa-solid fa-minus"></i>No</span>'
    ]));
    apriScheda(o.nome, righe, () => map.fitBounds(o.layer.getBounds(), { maxZoom: 18, padding: [40, 40] }), evento);
  }

  function evidenzia(a) {
    evidenza.clearLayers();
    if (a.ll) L.circleMarker(a.ll, { radius: 12, color: CONFIG.colori.evidenza, weight: 3, fill: false, interactive: false }).addTo(evidenza);
  }

  function chiudiScheda() {
    $('#scheda').classList.remove('aperto');
    deselezionaParco();
    evidenza.clearLayers();
  }

  /* ---------- 8. RICERCA ---------- */
  function cerca(q) {
    const t = norma(q);
    const gruppi = [];
    if (t.length < 1) return gruppi;
    const cifre = /^\d+$/.test(t);

    if (/\d/.test(t)) {
      const trovati = alberi
        .filter((a) => norma(a.p.cartellino).startsWith(t) || norma(a.p.id) === t)
        .sort((a, b) => (norma(b.p.cartellino) === t) - (norma(a.p.cartellino) === t))
        .slice(0, 8);
      gruppi.push(['Cartellino / ID', trovati.map((a) => ({
        titolo: a.p.cartellino ? `Cartellino ${a.p.cartellino}` : `ID ${a.p.id}`,
        info: [a.p.specie, a.p.via].filter(Boolean).join(' · '),
        vai: () => vaiAlbero(a)
      }))]);
    }
    if (t.length < 2 || cifre) return gruppi.filter((g) => g[1].length);

    gruppi.push(['Parchi e aree verdi', parchi.filter((o) => norma(o.nome).includes(t)).slice(0, 7).map((o) => ({
      titolo: o.nome,
      info: `${num(o.p[CONFIG.parchi.superficie] || 0)} m²`,
      vai: () => vaiParco(o)
    }))]);

    [['Vie e località', 'via'], ['Specie arboree', 'specie']].forEach(([nome, campo]) => {
      gruppi.push([nome, conta(alberi, campo).filter(([v]) => norma(v).includes(t)).slice(0, 7).map(([v, n]) => ({
        titolo: v,
        info: `${num(n)} alberi`,
        vai: () => vaiFiltro(campo, v)
      }))]);
    });
    return gruppi.filter((g) => g[1].length);
  }

  function accendi(id) { $(id).checked = true; }

  function vaiAlbero(a) {
    accendi('#liv-alberi');
    azzeraFiltri();
    if (a.ll) map.setView(a.ll, 19);
    schedaAlbero(a);
  }

  function vaiParco(o) {
    accendi(o.isArea ? '#liv-aree' : '#liv-parchi');
    azzeraFiltri();
    schedaParco(o);
    selezione();
  }

  function vaiFiltro(campo, valore) {
    accendi('#liv-alberi');
    azzeraFiltri();
    chiudiScheda();
    filtri[campo] = valore;
    $(campo === 'via' ? '#f-via' : '#f-specie').value = valore;
    aggiornaAlberi();
    const punti = visibili.filter((a) => a.ll).map((a) => a.ll);
    if (punti.length) map.fitBounds(L.latLngBounds(punti), { maxZoom: 19, padding: [40, 40] });
  }

  function applicaServizi(campiServizi) {
    accendi('#liv-parchi');
    accendi('#liv-aree');
    azzeraFiltri();
    chiudiScheda();
    campiServizi.forEach((c) => {
      filtri.servizi.add(c);
      const inp = document.querySelector(`#f-servizi input[value="${c}"]`);
      if (inp) inp.checked = true;
    });
    aggiornaParchi();
    if (areeVisibili.length) {
      const b = L.latLngBounds(areeVisibili.map((o) => o.layer.getBounds()));
      if (b.isValid()) map.fitBounds(b, { maxZoom: 16, padding: [40, 40] });
    }
  }

  let attesa;
  let azioni = [];
  function mostraRisultati() {
    const q = $('#cerca').value;
    const ul = $('#risultati');
    azioni = [];
    const html = cerca(q).map(([g, voci]) => `<li class="gruppo">${g}</li>` + voci.map((v) => {
      azioni.push(v.vai);
      return `<li><button data-i="${azioni.length - 1}"><span>${esc(v.titolo)}</span><small>${esc(v.info)}</small></button></li>`;
    }).join('')).join('');
    ul.innerHTML = html || '<li class="vuoto">Nessun risultato</li>';
    ul.hidden = q.trim() === '';
  }

  function scegli(i) {
    if (!azioni[i]) return;
    $('#risultati').hidden = true;
    $('#cerca').blur();
    chiudiDrawer();
    azioni[i]();
  }

  /* ---------- 9. MINI-CHATBOT LOCALE "ASSISTENTE DEL VERDE" + VOCE ---------- */
  function aggiungiMessaggio(testoHtml, chi, pulsanti = []) {
    const box = $('#chat-messaggi');
    const div = document.createElement('div');
    div.className = `msg ${chi}`;
    div.innerHTML = testoHtml;
    if (pulsanti.length) {
      const az = document.createElement('div');
      az.className = 'chat-azioni';
      pulsanti.forEach(({ etichetta, azione }) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = etichetta;
        b.addEventListener('click', () => {
          if (mobile()) chiudiChat();
          azione();
        });
        az.appendChild(b);
      });
      div.appendChild(az);
    }
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  function chiudiChat() {
    $('#chat-pannello').classList.remove('aperto');
    $('#chat-btn').classList.remove('attivo');
    $('#chat-btn').setAttribute('aria-expanded', 'false');
    if (riconoscimento && inAscolto) riconoscimento.stop();
  }

  function apriChat() {
    const p = $('#chat-pannello');
    const b = $('#chat-btn');
    if (p.classList.contains('aperto')) return chiudiChat();
    if (mobile()) { chiudiDrawer(); chiudiScheda(); }
    b.classList.add('attivo');
    b.setAttribute('aria-expanded', 'true');
    const r = b.getBoundingClientRect();
    animaApertura(p, r.left + r.width / 2, r.top + r.height / 2);
    if (!$('#chat-messaggi').children.length) {
      aggiungiMessaggio(
        'Ciao! Sono l\'<b>Assistente del Verde</b> di Pescara. Interrogo direttamente i dati della mappa: chiedimi un parco, una specie, una via o una dotazione (es. <i>area cani</i>, <i>giochi</i>, <i>chioschi</i>, <i>pic-nic</i>).',
        'bot'
      );
    }
  }

  function rispondiChat(domanda) {
    const q = norma(domanda);
    if (!q) return;
    aggiungiMessaggio(esc(domanda), 'utente');

    // 1. Aiuto / come funziona
    if (/aiuto|help|come funziona|usare|filtr|comandi/.test(q)) {
      return aggiungiMessaggio(
        'Puoi esplorare la mappa usando i 5 pulsanti a sinistra (<b>Vista iniziale, Livelli, Filtri, Statistiche, Legenda</b>), la barra di ricerca in alto oppure scrivendomi qui parole chiave come:<br>• <i>area cani</i>, <i>giochi</i>, <i>chioschi</i>, <i>panchine</i>, <i>pic-nic</i><br>• <i>ceppaia</i> o <i>quanti alberi</i><br>• il nome di un parco, di una via (es. <i>parchi su viale marconi</i>) o di una specie.',
        'bot'
      );
    }

    // 2. Dotazioni dei parchi
    const paroleServizi = [
      { campo: 'area_cani', test: /can[ei]|dog/ },
      { campo: 'area_giochi', test: /gioch|bambin|scivol|altalen/ },
      { campo: 'chioschi_stutture', test: /chiosc|bar|struttur/ },
      { campo: 'panchine', test: /panchin|seder|sedut/ },
      { campo: 'tavoli_pic_nic', test: /pic[\s-]?nic|tavol|mangi/ }
    ];
    const trovatiServizi = paroleServizi.filter((s) => s.test.test(q)).map((s) => s.campo);
    if (trovatiServizi.length) {
      const matching = parchi.filter((o) => trovatiServizi.every((c) => siNo(o.p[c])));
      const nomiServizi = trovatiServizi.map((c) => CONFIG.servizi.find((s) => s.campo === c).nome).join(' + ');
      const azioniChat = [];
      if (matching.length) {
        azioniChat.push({ etichetta: `Filtra in mappa (${migliaia(matching.length)})`, azione: () => applicaServizi(trovatiServizi) });
        matching.slice(0, 3).forEach((o) => azioniChat.push({ etichetta: `Zoom: ${o.nome}`, azione: () => vaiParco(o) }));
      }
      return aggiungiMessaggio(
        matching.length
          ? `Ho trovato <b>${migliaia(matching.length)}</b> ${matching.length === 1 ? 'area' : 'aree'} con <b>${esc(nomiServizi)}</b>.`
          : `Nessun parco risulta avere contemporaneamente <b>${esc(nomiServizi)}</b>.`,
        'bot',
        azioniChat
      );
    }

    // 3. Ceppaie / alberi assenti
    if (/ceppai|assent|abbattut|mancant/.test(q)) {
      const nCeppaie = alberi.filter((a) => a.p.ceppaia).length;
      return aggiungiMessaggio(
        `Sono presenti <b>${migliaia(nCeppaie)}</b> ceppaie o alberi assenti censiti.`,
        'bot',
        [{
          etichetta: `Mostra ceppaie (${migliaia(nCeppaie)})`,
          azione: () => {
            accendi('#liv-alberi');
            azzeraFiltri();
            filtri.condizione = 'si';
            $('#f-condizione').value = 'si';
            aggiornaAlberi();
          }
        }]
      );
    }

    // 4. Ricerca per parole chiave su VIE, PARCHI e SPECIE
    const stop = new Set(['quanti', 'quante', 'quanto', 'sono', 'ci', 'su', 'in', 'a', 'di', 'del', 'della', 'dei', 'degli', 'il', 'la', 'le', 'lo', 'gli', 'un', 'una', 'parchi', 'parco', 'giardini', 'giardino', 'aree', 'area', 'verde', 'verdi', 'alberi', 'albero', 'via', 'viale', 'corso', 'piazza', 'strada', 'lungomare', 'che', 'con', 'hanno', 'dove', 'trovo', 'cerca', 'mostra']);
    const paroleUtili = q.replace(/[?.,!;:]/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !stop.has(w));
    const termine = paroleUtili.join(' ') || q;

    const parchiPerNome = parchi.filter((o) => norma(o.nome).includes(termine));
    const parchiPerVia = termine.length >= 3
      ? parchi.filter((o) => (o.vie || []).some((v) => paroleUtili.every((pw) => norma(v).includes(pw))))
      : [];
    const vieMatch = termine.length >= 3
      ? conta(alberi, 'via').filter(([v]) => paroleUtili.every((pw) => norma(v).includes(pw)))
      : [];
    const specieMatch = termine.length >= 3
      ? conta(alberi, 'specie').filter(([v]) => norma(v).includes(termine))
      : [];

    const bottoni = [];
    const parti = [];
    if (parchiPerVia.length) {
      parti.push(`<b>${migliaia(parchiPerVia.length)}</b> ${parchiPerVia.length === 1 ? 'parco/area' : 'parchi/aree'} lungo la via trovata`);
      parchiPerVia.slice(0, 4).forEach((o) => bottoni.push({ etichetta: `Zoom: ${o.nome}`, azione: () => vaiParco(o) }));
    } else if (parchiPerNome.length) {
      parti.push(`<b>${migliaia(parchiPerNome.length)}</b> ${parchiPerNome.length === 1 ? 'parco/area' : 'parchi/aree'}`);
      parchiPerNome.slice(0, 3).forEach((o) => bottoni.push({ etichetta: `Zoom: ${o.nome}`, azione: () => vaiParco(o) }));
    }
    if (vieMatch.length) {
      const [via, n] = vieMatch[0];
      parti.push(`<b>${migliaia(n)}</b> alberi in <i>${esc(via)}</i>`);
      bottoni.push({ etichetta: `Filtra alberi via (${migliaia(n)})`, azione: () => vaiFiltro('via', via) });
    }
    if (specieMatch.length) {
      const [specie, n] = specieMatch[0];
      parti.push(`<b>${migliaia(n)}</b> alberi di <i>${esc(specie)}</i>`);
      bottoni.push({ etichetta: `Filtra specie (${migliaia(n)})`, azione: () => vaiFiltro('specie', specie) });
    }

    if (parti.length) {
      return aggiungiMessaggio(`Ecco cosa ho trovato per "<b>${esc(domanda)}</b>": ${parti.join(' · ')}.`, 'bot', bottoni);
    }

    // 5. Statistiche generali (solo se la domanda non conteneva vie/parchi/specie specifici)
    if (/quanti|totale|statist|riepilogo|numeri/.test(q) && /alber|parch|are|verde/.test(q)) {
      const nCeppaie = alberi.filter((a) => a.p.ceppaia).length;
      const nParchi = parchi.filter((o) => !o.isArea).length;
      const nAree = parchi.filter((o) => o.isArea).length;
      return aggiungiMessaggio(
        `In mappa ci sono attualmente <b>${migliaia(alberi.length)} alberi</b> (di cui ${migliaia(nCeppaie)} ceppaie/assenti), <b>${migliaia(nParchi)} parchi/giardini</b> e <b>${migliaia(nAree)} aree verdi</b>.`,
        'bot',
        [
          { etichetta: 'Apri Statistiche', azione: () => apriDrawer('statistiche') },
          { etichetta: 'Vista iniziale', azione: () => map.setView(CONFIG.centro, CONFIG.zoom) }
        ]
      );
    }

    aggiungiMessaggio(
      `Non ho trovato risultati per "<b>${esc(domanda)}</b>". Prova con parole come <i>area cani</i>, <i>giochi</i>, <i>chioschi</i>, <i>panchine</i>, <i>pic-nic</i>, <i>ceppaia</i>, il nome di un parco, una via o una specie arborea.`,
      'bot'
    );
  }

  /* Comando vocale nativo del browser (Web Speech API, zero server) */
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let riconoscimento = null;
  let inAscolto = false;

  function configuraVoce() {
    const btnMic = $('#chat-mic');
    if (!btnMic) return;
    if (!SpeechRecognition) {
      btnMic.hidden = true;
      return;
    }

    riconoscimento = new SpeechRecognition();
    riconoscimento.lang = 'it-IT';
    riconoscimento.interimResults = false;
    riconoscimento.maxAlternatives = 1;

    const impostaStato = (attivo) => {
      inAscolto = attivo;
      btnMic.classList.toggle('in-ascolto', attivo);
      btnMic.setAttribute('aria-label', attivo ? 'Interrompi ascolto' : 'Parla con l\'Assistente del Verde');
      btnMic.title = attivo ? 'In ascolto… parla ora' : 'Comando vocale';
      $('#chat-input').placeholder = attivo ? 'In ascolto… parla ora' : 'Scrivi parco, specie, via o dotazione…';
    };

    btnMic.addEventListener('click', () => {
      if (inAscolto) {
        riconoscimento.stop();
      } else {
        try {
          riconoscimento.start();
        } catch (err) {
          console.warn('Microfono già attivo:', err.message);
        }
      }
    });

    riconoscimento.addEventListener('start', () => impostaStato(true));
    riconoscimento.addEventListener('end', () => impostaStato(false));
    riconoscimento.addEventListener('error', (e) => {
      impostaStato(false);
      if (e.error === 'not-allowed') {
        aggiungiMessaggio('Per usare la voce consenti l\'accesso al <b>microfono</b> nelle impostazioni del browser.', 'bot');
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        aggiungiMessaggio('Non sono riuscito a sentire bene. Riprova a toccare il microfono.', 'bot');
      }
    });
    riconoscimento.addEventListener('result', (e) => {
      const testoDettato = e.results[0][0].transcript.trim();
      if (testoDettato) {
        $('#chat-input').value = '';
        rispondiChat(testoDettato);
      }
    });
  }

  /* ---------- 10. INTERFACCIA ---------- */
  function chiudiDrawer() {
    $('#drawer').classList.remove('aperto');
    document.querySelectorAll('[data-pannello]').forEach((b) => b.classList.remove('attivo'));
  }

  function apriDrawer(nome) {
    const bottone = document.querySelector(`[data-pannello="${nome}"]`);
    if (bottone.classList.contains('attivo')) return chiudiDrawer();
    chiudiDrawer();
    bottone.classList.add('attivo');
    document.querySelectorAll('[data-sezione]').forEach((s) => { s.hidden = s.dataset.sezione !== nome; });
    $('#drawer-titolo').textContent = document.querySelector(`[data-sezione="${nome}"]`).dataset.titolo;
    const r = bottone.getBoundingClientRect();
    animaApertura($('#drawer'), r.left + r.width / 2, r.top + r.height / 2);
    if (mobile()) { chiudiScheda(); chiudiChat(); }
  }

  function collegaEventi() {
    document.querySelectorAll('[data-pannello]').forEach((b) => b.addEventListener('click', () => apriDrawer(b.dataset.pannello)));
    $('#drawer-chiudi').addEventListener('click', chiudiDrawer);
    $('#scheda-chiudi').addEventListener('click', chiudiScheda);
    $('#scheda-zoom').addEventListener('click', () => selezione && selezione());
    $('#btn-home').addEventListener('click', () => map.setView(CONFIG.centro, CONFIG.zoom));

    $('#chat-btn').addEventListener('click', apriChat);
    $('#chat-chiudi').addEventListener('click', chiudiChat);
    $('#chat-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = $('#chat-input');
      const val = inp.value.trim();
      if (!val) return;
      inp.value = '';
      rispondiChat(val);
    });
    document.querySelectorAll('#chat-rapide button').forEach((b) =>
      b.addEventListener('click', () => rispondiChat(b.dataset.domanda)));

    $('#liv-alberi').addEventListener('change', aggiornaAlberi);
    $('#liv-parchi').addEventListener('change', aggiornaParchi);
    $('#liv-aree').addEventListener('change', aggiornaParchi);
    $('#liv-limite').addEventListener('change', aggiornaLimite);
    document.querySelectorAll('input[name="base"]').forEach((r) => r.addEventListener('change', () => {
      map.removeLayer(baseAttiva);
      baseAttiva = basi[r.value].addTo(map);
      map.getContainer().classList.toggle('base-chiara', r.value === 'osm');
    }));

    ['condizione', 'specie', 'via'].forEach((k) => $('#f-' + k).addEventListener('change', (e) => {
      filtri[k] = e.target.value;
      aggiornaAlberi();
    }));
    $('#f-servizi').addEventListener('change', (e) => {
      filtri.servizi[e.target.checked ? 'add' : 'delete'](e.target.value);
      aggiornaParchi();
    });
    $('#azzera').addEventListener('click', azzeraFiltri);
    $('#filtro-attivo button').addEventListener('click', azzeraFiltri);

    $('#cerca').addEventListener('input', () => { clearTimeout(attesa); attesa = setTimeout(mostraRisultati, 200); });
    $('#cerca').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { clearTimeout(attesa); mostraRisultati(); scegli(0); }
      if (e.key === 'Escape') $('#risultati').hidden = true;
    });
    $('#risultati').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) scegli(Number(b.dataset.i));
    });
    document.addEventListener('click', (e) => { if (!e.target.closest('.ricerca')) $('#risultati').hidden = true; });

    map.on('moveend', aggiornaStatistiche);
    configuraVoce();
  }

  /* Logo mancante: si nasconde invece di mostrare l'icona di immagine rotta */
  const logo = $('#logo');
  const nascondiLogo = () => { logo.hidden = true; };
  logo.addEventListener('error', nascondiLogo);
  if (logo.complete && !logo.naturalWidth) nascondiLogo();

  /* Altezze di testata e disclaimer variano con lo schermo: la mappa si adatta */
  const misure = new ResizeObserver(() => {
    const radice = document.documentElement.style;
    radice.setProperty('--h-testata', `${$('.testata').offsetHeight}px`);
    radice.setProperty('--h-piede', `${$('#piede').offsetHeight + 10}px`);
    map.invalidateSize();
  });
  misure.observe($('.testata'));
  misure.observe($('#piede'));

  /* ---------- 11. AVVIO ---------- */
  (async function avvia() {
    try {
      const [gjAlberi, gjParchi] = await Promise.all([leggi(CONFIG.fileAlberi), leggi(CONFIG.fileParchi)]);
      preparaParchi(gjParchi);
      preparaAlberi(gjAlberi);
      collegaParchiEVie();
      popolaControlli();
      collegaEventi();
      aggiornaParchi();
      aggiornaAlberi();
      $('#avviso').hidden = true;
      // Caricato a parte: se manca, il resto della mappa funziona comunque
      caricaLimite();
    } catch (err) {
      console.error(err);
      $('#avviso').textContent = location.protocol === 'file:'
        ? 'La pagina è aperta come file locale: avviare un server (es. "python -m http.server") e aprire http://localhost:8000'
        : `Impossibile caricare i dati. ${err.message}`;
    }
  })();
})();
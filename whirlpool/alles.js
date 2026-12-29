/* Rekenmodel van de whirlpool. Geen schermcode, dus los te testen met test.html.
   Eenheden: tijd in minuten, concentraties in mmol/l (mM), TA in mg/l (= ppm), volume in m³. */
(function () {
  'use strict';

  // ---------- Waarden van deze klant: hier aanpassen ----------
  const KLANT = {
    volume: 1.5,        // m³
    kraanTA: 120,       // mg/l, verschilt per regio
    redoxSet: 570,      // mV, uit Vistapool op 28 december 2026
    phSet: 7.4,         // uit Vistapool
    wielCl: true, wielZuur: false,   // heeft de pomp een handmatig snelheidswieltje? Zonder wieltje draait hij altijd op vol vermogen
    wiel: 5, wielStandZuur: 10,      // stand van het wieltje, 1 t/m 10
    maatCl: 2, maatZuur: 2,          // dikte van de wringslang: 0 dun, 1 middel, 2 dik
    filterUren: 24,     // 24 = continu
    snelheid: 2, rpm: [1400, 2100, 2900], // filterpomp: gekozen snelheid (1, 2 of 3) en de toerentallen. Aangenomen, nog niet van de pomp afgelezen
    tempSet: 39,        // °C, watertemperatuur uit Vistapool
    startT: null,       // °C, watertemperatuur bij het begin; null = gelijk aan tempSet
    vatDatum: '2026-06', // productiemaand van het chloorvat, null = vers
    vatTemp: 20,        // °C waarbij het vat staat
    wisselaar: true,
    // kranen: 1 open, 0.5 half, 0 dicht. Zoals in het 3D-beeld, dus nog niet bij de klant bekeken
    kr: { zuig1: 1, zuig2: 1, zIn: 1, zUit: 1, zBy: 0.5, wIn: 1, wUit: 1, wBy: 0.5, pers: 1 },
    slangCl: 0, slangZuur: 0, // wringslang: 0 goed, 1 versleten, 2 plat
    injCl: 0, injZuur: 0,     // injectieventiel: 0 schoon, 1 begint te verkalken, 2 verstopt
    startCl: 0.11,      // mg/l, teruggerekend uit redox 486 en pH 7,7; niet gemeten
    startPh: 7.7,       // uit Vistapool
    startTA: 35,        // mg/l, schatting: niet gemeten
    startRedox: null    // null = berekend uit chloor en pH
  };

  // ---------- Aannames: geen meetwaarden van deze installatie ----------
  const A = {
    maat: [6.32, 21.04, 105.14], // ml/min op vol vermogen: Stenner 45-serie bij 50 Hz met slang #1, #2 en #5
    chloorGL: 150,      // gram chloor per liter in een vers vat
    vatHalf: 180,       // dagen tot een vers vat bij 25 °C half zo sterk is
    vatPer10: 3.64,     // zoveel sneller gaat dat per 10 °C warmer (220 dagen bij 25 °C, 800 bij 15 °C)
    zuurMeq: 3.4,       // meq per ml, ongeveer 15% zwavelzuur
    slang: [1, 0.5, 0.02], // deel van de dosis dat er nog doorkomt, per staat
    inj: [1, 0.45, 0.01],
    cyclus: 10,         // minuten tussen twee doseerpulsen
    pulsCl: 0.2,        // langste chloorpuls in minuten
    pulsZuur: 0.2,      // zuurpuls in minuten bij een afwijking van bandPh
    pulsZuurMax: 2.5,   // bij een grotere afwijking hooguit zoveel keer langer
    bandRedox: 80,      // mV onder de instelling waarbij de puls het langst is
    bandPh: 0.3,
    flowMin: 0.3,       // deel van de gewone stroming langs de elektroden waaronder de kast FL1 geeft (aangenomen)
    rpmBasis: 2100,     // toerental waarbij de mengtijden hieronder gelden
    meng: 9,            // minuten voordat een dosis door het water verdeeld is
    mengTA: 20,         // idem voor alkaliteitsverhoger, die is zwaarder en gaat er in één keer in
    taBijSensor: 6,     // zoveel sterker is de nog niet verdeelde TA+ bij de elektrode
    taCarbonaat: 0.12,  // deel carbonaat in het middel: geeft een hogere pH dan zuiver bicarbonaat
    sensor: 4,          // minuten vertraging van de meting
    co2Rust: 0.04,     // deel van het koolzuur dat per uur ontsnapt in rust
    co2Bubbels: 2.7,     // idem met baders en bubbels
    kraanPh: 7.8, kraanT: 12,
    vulLMin: 8,         // liter per minuut via de EELS 2006
    spoelMin: 3, spoelDeel: 0.12,
    baderCl: 1.0,       // gram chloor die één bader per half uur verbruikt
    baderMin: 30
  };

  const DT = 1 / 6; // rekenstap: 10 seconden
  const K1 = Math.pow(10, -6.3), K2 = Math.pow(10, -10.2), KW = Math.pow(10, -13.7), KCL = Math.pow(10, -7.45);
  const CO2EV = 0.012; // mM koolzuur in evenwicht met de lucht
  const CLMM = 70.9;   // mg/l chloor per mM
  const klem = (x, a, b) => Math.min(b, Math.max(a, x));

  // Alkaliteit die bij een pH hoort, gegeven koolzuur (dic) en chloor
  function alkBij(ph, dic, clmM) {
    const h = Math.pow(10, -ph), n = h * h + K1 * h + K1 * K2;
    return dic * (K1 * h + 2 * K1 * K2) / n + clmM * KCL / (KCL + h) + (KW / h - h) * 1000;
  }
  function dicBij(ph, alk, clmM) {
    const h = Math.pow(10, -ph), n = h * h + K1 * h + K1 * K2;
    return Math.max(0, (alk - clmM * KCL / (KCL + h) - (KW / h - h) * 1000) * n / (K1 * h + 2 * K1 * K2));
  }
  function phVan(alk, dic, clmM) {
    let a = 3, b = 11;
    for (let i = 0; i < 26; i++) { const m = (a + b) / 2; if (alkBij(m, dic, clmM) < alk) a = m; else b = m; }
    return (a + b) / 2;
  }
  // Redox uit vrij chloor en pH. IJkpunt: 1 mg/l bij pH 7,2 geeft 730 mV; bij pH 8 blijft hij onder de 700.
  function redoxVan(cl, ph) {
    const c = Math.max(cl, 0.005), v = c / (1 + c / 6) / (6 / 7);
    return klem(730 + 70 * Math.log10(v) - 112 * (ph - 7.2) - 260 * Math.exp(-c / 0.15), 200, 900);
  }

  // Vloeibaar chloor wordt vanzelf zwakker: snel als het sterk en warm is, daarna steeds langzamer
  const krachtNa = (dagen, temp) => 1 / (1 + Math.max(0, dagen) / (A.vatHalf * Math.pow(A.vatPer10, (25 - temp) / 10)));
  function vatDagen(maand, nu) {
    if (!maand) return null;
    const [j, m] = maand.split('-').map(Number); // de dag is niet bekend: reken vanaf het midden van de maand
    return Math.max(0, Math.round(((nu || new Date()) - new Date(j, m - 1, 15)) / 864e5));
  }
  const kracht = w => w.s.vatDagen == null ? 1 : krachtNa(w.s.vatDagen + w.t / 1440, w.s.vatTemp);

  function nieuw(inst) {
    const s = Object.assign({}, KLANT, inst || {}); s.vatDagen = vatDagen(s.vatDatum); s.rpm = s.rpm.slice(); s.kr = Object.assign({}, KLANT.kr, s.kr);
    const w = { s, t: 8 * 60, zaad: 7 };
    zetStart(w);
    return w;
  }

  // Zet het water terug op de startwaarden; de instellingen in w.s blijven staan
  function zetStart(w) {
    const s = w.s;
    w.t = 8 * 60; w.zaad = 7;
    w.cl = s.startCl; w.ph = s.startPh;
    w.alk = s.startTA / 50; w.dic = dicBij(w.ph, w.alk, w.cl / CLMM);
    w.T = s.startT ?? s.tempSet; w.niveau = 100;
    w.wachtCl = 0; w.wachtZuur = 0; w.wachtTA = 0; // onderweg, nog niet verdeeld
    w.afwijking = s.startRedox == null ? 0 : s.startRedox - redoxVan(w.cl, w.ph);
    w.ruisPh = 0; w.ruisMv = 0;
    w.mPh = w.ph; w.mRedox = redoxVan(w.cl, w.ph) + w.afwijking;
    w.heat = false; w.klok = 0; w.pulsCl = 0; w.pulsZuur = 0;
    w.vuil = 0; w.baders = 0; w.badMin = 0;
    w.spoel = 0; w.vult = false; w.slang = 0;
    w.clAan = false; w.zuurAan = false;
    w.clMl = 0; w.zuurMl = 0; w.vulL = 0;
    w.log = []; w.logT = -1e9; w.logCl = 0; w.logZuur = 0;
    bewaar(w);
  }

  function rnd(w) { w.zaad = (w.zaad * 16807) % 2147483647; return w.zaad / 2147483647; }
  // Gewone waarden voor een whirlpool, volgens de installateur. Hierop oordeelt de pagina; de kast zelf doseert op zijn instelling.
  const GEWOON = { ph: [7.2, 7.5], rx: [690, 750], rxVeilig: 650 }; // onder rxVeilig: eerst meten, niet baden
  const oordeel = (v, [lo, hi], m, r) => v > hi + m ? (v > hi + r ? 'Te hoog' : 'Iets te hoog') : v < lo - m ? (v < lo - r ? 'Te laag' : 'Iets te laag') : 'Goed';
  const ta = w => w.alk * 50;
  // In warm water slaat kalk eerder neer. De pH waarbij dat begint is pK2 - pKs + een deel dat niet van de temperatuur afhangt.
  // pK2 en pKs (calciet) volgens Plummer en Busenberg, 1982. Uitkomst: de pH die bij T even kalkgevoelig is als ph bij 25 °C.
  const pHs = T => { const K = T + 273.15, L = Math.log10(K); return (107.8871 + 0.03252849 * K - 5151.79 / K - 38.92561 * L + 563713.9 / (K * K)) - (171.9065 + 0.077993 * K - 2839.319 / K - 71.595 * L); };
  const phDoelBij = (ph, T) => ph + pHs(T) - pHs(25);
  function filterAan(w) {
    if (w.spoel > 0) return false;
    const u = (w.t / 60) % 24, uur = w.s.filterUren;
    return uur >= 24 || (u - 8 + 24) % 24 < uur || w.heat;
  }
  const mlCl = s => A.maat[s.maatCl] * (s.wielCl ? s.wiel / 10 : 1), mlZuur = s => A.maat[s.maatZuur] * (s.wielZuur ? s.wielStandZuur / 10 : 1); // ml per minuut
  const clPerMin = w => mlCl(w.s) * A.chloorGL * kracht(w) / 1000 / w.s.volume; // mg/l per minuut
  const zuurPerMin = w => mlZuur(w.s) * A.zuurMeq / 1000 / w.s.volume;                // meq/l per minuut

  const doorCl = w => A.slang[w.s.slangCl] * A.inj[w.s.injCl], doorZuur = w => A.slang[w.s.slangZuur] * A.inj[w.s.injZuur];

  // Een pomp die half zo snel draait, verplaatst ongeveer half zoveel water. Mengen en meten duurt dan langer.
  const toeren = s => s.rpm[s.snelheid - 1], rond = w => klem(toeren(w.s) / A.rpmBasis * stroming(w.s).f, 0, 1.7);
  // Doorlaat van een kraan: half open laat veel minder dan de helft door
  const laat = v => v >= 1 ? 1 : v > 0 ? 0.35 : 0;
  function deel(a, b, by) { const tak = a && b ? 0.6 / Math.sqrt((1 / laat(a) ** 2 + 1 / laat(b) ** 2) / 2) : 0, om = laat(by); return { g: tak + om, tak: tak + om ? tak / (tak + om) : 0 }; }
  function weerstand(kr) {
    const z = deel(kr.zIn, kr.zUit, kr.zBy), v = deel(kr.wIn, kr.wUit, kr.wBy), g = [(laat(kr.zuig1) + laat(kr.zuig2)) / 2, z.g, v.g, laat(kr.pers)];
    return { r: g.some(x => !x) ? Infinity : 2 + g.reduce((s, x) => s + 1 / (x * x), 0), z: z.tak, v: v.tak };
  }
  const NORM = weerstand(KLANT.kr);
  // f = doorstroming, z en v = water door Zeliapod en wisselaar, alles ten opzichte van de gewone stand
  // De pomp levert minder druk naarmate er meer water door gaat: druk = POMP0 * n^2 - POMPA * debiet^2.
  // Aangenomen: 1,7 bar zonder doorstroming op 2900 rpm, en 8 m3/u op 2100 rpm in de gewone stand. Hoogteverschil telt niet mee.
  const POMP0 = 1.7, Q0 = 8, n0 = 2100 / 2900, POMPA = 0.0045, KLEID = (POMP0 * n0 * n0 / (Q0 * Q0) - POMPA) / NORM.r;
  function stroming(s) { const x = weerstand(s.kr), f = x.r === Infinity ? 0 : Math.sqrt((POMPA + KLEID * NORM.r) / (POMPA + KLEID * x.r)); return { f, z: f * x.z / NORM.z, v: f * x.v / NORM.v }; }
  // Geschatte druk per stuk leiding in bar, en het debiet in m3 per uur
  function drukken(s, draait) {
    const kr = s.kr, x = weerstand(kr), n = toeren(s) / 2900, P0 = POMP0 * n * n, a1 = laat(kr.zuig1), a2 = laat(kr.zuig2), sq = v => v ? 1 / (v * v) : Infinity;
    const uit = { m3: 0, deelZ: x.z, deelV: x.v, deel1: a1 + a2 ? a1 / (a1 + a2) : 0, druk: { zuig: 0, pomp: 0, filter: 0, zelia: 0, wissel: 0, pers: 0 } }, d = uit.druk;
    if (!draait) return uit;
    const rz = 0.4 + sq((a1 + a2) / 2), rij = [['filter', 1], ['zelia', sq(deel(kr.zIn, kr.zUit, kr.zBy).g)], ['wissel', sq(deel(kr.wIn, kr.wUit, kr.wBy).g)], ['pers', sq(laat(kr.pers))]];
    if (x.r === Infinity) { // dichte leiding: volle pompdruk tot aan de dichte kraan, of onderdruk als de zuigkant dicht zit
      if (rz === Infinity) { d.zuig = -Math.min(0.8, P0); return uit; }
      let p = P0; d.pomp = p; for (const [k, r] of rij) { if (r === Infinity) p = 0; d[k] = p; } return uit;
    }
    const q = Math.sqrt(P0 / (POMPA + KLEID * x.r)); uit.m3 = q; d.zuig = -KLEID * rz * q * q;
    let p = d.pomp = d.zuig + P0 - POMPA * q * q; for (const [k, r] of rij) { p -= KLEID * r * q * q; d[k] = p; } return uit;
  }
  // Vrij chloor dat bij een gemeten redox en pH hoort
  function chloorUit(mv, ph) { let a = 0.005, b = 10; for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (redoxVan(m, ph) < mv) a = m; else b = m; } return (a + b) / 2; }

  // Meng een deel kraanwater door het bad
  function kraan(w, deel) {
    const f = deel / (1 + deel), al = w.s.kraanTA / 50, di = dicBij(A.kraanPh, al, 0);
    w.alk += (al - w.alk) * f; w.dic += (di - w.dic) * f;
    w.cl *= 1 - f; w.vuil *= 1 - f; w.T += (A.kraanT - w.T) * f;
  }

  function stap(w) {
    const s = w.s, dt = DT, uur = dt / 60;
    w.t += dt;
    if (w.spoel > 0) {
      const d = Math.min(dt, w.spoel); w.spoel -= d;
      w.niveau -= 100 * A.spoelDeel * d / A.spoelMin;
      if (w.spoel < 1e-6) w.spoel = 0;
    }
    // De flowschakelaar zit bij de elektroden: komt daar te weinig water langs, dan geeft de kast FL1 en doseert hij niet
    const st = stroming(s), meet = filterAan(w) && st.z * toeren(s) / A.rpmBasis >= A.flowMin, flow = filterAan(w) && st.f > 0, bubbels = w.badMin > 0, warmt = s.wisselaar && st.v > 0;

    // Aqua Easy: elke cyclus een nieuwe pulsduur, op basis van de meting
    w.klok -= dt;
    if (w.klok <= 0) {
      w.klok += A.cyclus;
      w.pulsCl = meet ? klem((s.redoxSet - w.mRedox) / A.bandRedox, 0, 1) * A.pulsCl : 0;
      w.pulsZuur = meet ? klem((w.mPh - s.phSet) / A.bandPh, 0, A.pulsZuurMax) * A.pulsZuur : 0;
      if (w.pulsCl < 0.008) w.pulsCl = 0;
      if (w.pulsZuur < 0.008) w.pulsZuur = 0;
    }
    w.clAan = false; w.zuurAan = false;
    if (meet && w.pulsCl > 0) {
      const d = Math.min(dt, w.pulsCl); w.pulsCl = Math.max(0, w.pulsCl - d); w.clAan = true;
      w.wachtCl += clPerMin(w) * doorCl(w) * d; w.clMl += mlCl(s) * doorCl(w) * d; w.logCl += d;
    }
    if (meet && w.pulsZuur > 0) {
      const d = Math.min(dt, w.pulsZuur); w.pulsZuur = Math.max(0, w.pulsZuur - d); w.zuurAan = true;
      w.wachtZuur += zuurPerMin(w) * doorZuur(w) * d; w.zuurMl += mlZuur(s) * doorZuur(w) * d; w.logZuur += d;
    }

    // Doses verdelen zich door het water
    const traag = bubbels ? 1 : flow ? 1 / Math.max(0.15, rond(w)) : 8, m = 1 - Math.exp(-dt / (A.meng * traag));
    const mt = 1 - Math.exp(-dt / (A.mengTA * traag));
    const dc = w.wachtCl * m, dz = w.wachtZuur * m, dta = w.wachtTA * mt;
    w.wachtCl -= dc; w.wachtZuur -= dz; w.wachtTA -= dta;
    w.cl += dc; w.alk += dc / CLMM * 1.1 - dz + dta; w.dic += dta * (1 - A.taCarbonaat / 2); // chloor is basisch, TA+ is bicarbonaat

    // Chloorverbruik door warmte en door vuil van baders
    const k = 0.1 * Math.pow(1.08, w.T - 36);
    let op = w.cl * k * uur;
    const vuilOp = Math.min(w.vuil, w.vuil * w.cl / (w.cl + 0.3) * 2.2 * uur, Math.max(0, w.cl - op));
    w.vuil -= vuilOp; op += vuilOp;
    w.cl = Math.max(0, w.cl - op); w.alk -= op / CLMM; // verbruikt chloor laat zuur achter

    // Koolzuur ontsnapt, sneller met bubbels: daardoor stijgt de pH
    const h = Math.pow(10, -w.ph), co2 = w.dic * h * h / (h * h + K1 * h + K1 * K2);
    w.dic = Math.max(0, w.dic - (co2 - CO2EV) * (bubbels ? A.co2Bubbels : A.co2Rust) * uur);

    if (bubbels) {
      w.badMin = Math.max(0, w.badMin - dt);
      w.vuil += w.baders * A.baderCl / s.volume * dt / A.baderMin;
      w.niveau -= w.baders * 0.25 * dt / A.baderMin;
      if (!w.badMin) w.baders = 0;
    }

    // Temperatuur. Stand HEAT: het filter loopt door na zijn tijd zolang het water nog niet warm is
    w.heat = !!(warmt && flow && w.T < s.tempSet - 0.1);
    if (warmt && flow && w.T < s.tempSet) w.T = Math.min(s.tempSet, w.T + 3 * klem(st.v * toeren(s) / A.rpmBasis, 0.1, 1.4) * uur);
    else w.T += (18 - w.T) * 0.02 * uur;

    // Niveau: verdamping, slang en de EELS 2006
    w.niveau -= (0.03 + (bubbels ? 0.25 : 0)) * uur;
    const vol = s.volume * 1000;
    if (w.slang > 0) {
      const l = Math.min(w.slang, 12 * dt); w.slang -= l; w.niveau += l / vol * 100; kraan(w, l / vol);
      if (w.slang < 1e-6) w.slang = 0;
    }
    if (!w.vult && w.spoel <= 0 && w.niveau < 97) w.vult = true;
    if (w.vult && w.niveau >= 100) w.vult = false;
    if (w.vult) { const l = A.vulLMin * dt; w.vulL += l; w.niveau += l / vol * 100; kraan(w, l / vol); }
    if (w.niveau > 100 && !w.slang) w.niveau = Math.max(100, w.niveau - 0.25 * dt); // loopt weg via de overloop
    w.niveau = klem(w.niveau, 0, 110);

    w.ph = phVan(w.alk, w.dic, w.cl / CLMM);

    // Elektroden: traag, en onrustiger naarmate er minder alkaliteit is. Zonder stroming staat de meting stil.
    if (flow && st.z > 0) {
      const onrust = klem((90 - ta(w)) / 60, 0, 1.3), r = Math.exp(-dt / 25), q = Math.sqrt(1 - r * r) * 3.46;
      w.ruisPh = w.ruisPh * r + (rnd(w) - 0.5) * q; w.ruisMv = w.ruisMv * r + (rnd(w) - 0.5) * q;
      const g = 1 - Math.exp(-dt / (A.sensor / klem(st.z * toeren(s) / A.rpmBasis, 0.1, 1.7))), x = w.wachtTA * A.taBijSensor;
      // Onvermengde TA+ stroomt langs de elektrode: die ziet een veel hogere pH dan er gemiddeld in het water is
      const langs = x > 0.02 ? phVan(w.alk + x, w.dic + x * (1 - A.taCarbonaat / 2), w.cl / CLMM) : w.ph;
      const doelPh = langs + w.ruisPh * (0.006 + 0.075 * onrust);
      w.mPh += (doelPh - w.mPh) * g;
      w.mRedox += (redoxVan(w.cl, doelPh) + w.afwijking + w.ruisMv * (1.5 + 5 * onrust) - w.mRedox) * g;
    }
    if (w.t - w.logT >= 5) bewaar(w);
  }

  function bewaar(w) {
    w.logT = w.t;
    w.log.push({ t: w.t, ph: w.mPh, mv: w.mRedox, wph: w.ph, cl: w.cl, ta: ta(w), dCl: w.logCl, dZ: w.logZuur });
    w.logCl = 0; w.logZuur = 0;
    if (w.log.length > 600) w.log.shift();
  }

  function vooruit(w, minuten) { const n = Math.round(minuten / DT); for (let i = 0; i < n; i++) stap(w); }

  // ---------- Handelingen ----------
  const taGram = w => Math.round(30 * w.s.volume / 5) * 5; // hooguit 30 gram per m³ per keer
  const acties = {
    ta(w) { const g = taGram(w), mg = g / w.s.volume / 1.5; w.wachtTA += mg / 50; return { g, mg }; },
    spoel(w) { if (w.spoel > 0 || w.niveau < 90) return null; w.spoel = A.spoelMin; return { l: Math.round(w.s.volume * 1000 * A.spoelDeel) }; },
    kraan(w) { if (w.slang > 0) return null; const l = Math.round(w.s.volume * 100); w.slang = l; return { l }; },
    baders(w) { w.baders = Math.min(6, w.baders + 2); w.badMin = A.baderMin; return { n: w.baders }; }
  };

  // Samenvatting voor scherm en uitleg
  function kijk(w) {
    const nu = w.log.filter(p => p.t > w.t - 180), rij = k => nu.map(p => p[k]);
    const breed = k => nu.length > 3 ? Math.max(...rij(k)) - Math.min(...rij(k)) : 0;
    const recent = w.log.filter(p => p.t > w.t - 15);
    const sr = stroming(w.s), draait = filterAan(w), loopt = draait && sr.f > 0;
    return {
      stroom: sr, dicht: draait && !sr.f, fl1: draait && sr.z * toeren(w.s) / A.rpmBasis < A.flowMin, debiet: rond(w),
      ta: ta(w), ph: w.ph, cl: w.cl, mPh: w.mPh, mRedox: w.mRedox, T: w.T, niveau: w.niveau,
      afwijking: w.afwijking, hoort: redoxVan(w.cl, Math.min(w.s.phSet, 7.4)) + w.afwijking, refPh: Math.min(w.s.phSet, 7.4), kracht: kracht(w), // redox die bij dit chloor hoort als de pH goed is
      doorCl: doorCl(w), doorZuur: doorZuur(w), mengt: w.wachtTA * 50 > 1.5, piek: w.mPh - w.ph, phPauze: w.s.phSet >= 7.9,
      flow: loopt, spoelt: w.spoel > 0, vult: w.vult, slang: w.slang > 0,
      baders: w.baders, bubbels: w.badMin > 0, vuil: w.vuil,
      warmt: w.s.wisselaar && loopt && sr.v > 0 && w.T < w.s.tempSet - 0.05,
      clPomp: loopt && sr.z * toeren(w.s) / A.rpmBasis >= A.flowMin && (w.clAan || w.logCl > 0 || recent.some(p => p.dCl > 0)),
      zuurPomp: loopt && sr.z * toeren(w.s) / A.rpmBasis >= A.flowMin && (w.zuurAan || w.logZuur > 0 || recent.some(p => p.dZ > 0)),
      phBreed: breed('ph'), mvBreed: breed('mv'),
      eels: w.niveau > 102 ? 'hoog' : w.vult ? (w.niveau < 92 ? 'laag' : 'vult') : w.niveau < 97 ? 'laag' : 'normaal'
    };
  }

  window.Whirlpool = { KLANT, A, nieuw, zetStart, vooruit, acties, kijk, redoxVan, phVan, dicBij, taGram, clPerMin, filterAan, krachtNa, vatDagen, kracht, mlCl, mlZuur, toeren, chloorUit, stroming, drukken, phDoelBij, GEWOON, oordeel };
})();

/* Alle uitlegteksten. Krijgt de samenvatting uit het model (Whirlpool.kijk) en de instellingen. */
(function () {
  'use strict';
  const g = (x, n = 0) => x.toLocaleString('nl-NL', { minimumFractionDigits: n, maximumFractionDigits: n });

  const pct = x => Math.max(1, Math.round(x * 100)) + '%';
  const oorzaak = (sl, inj) => [sl ? (sl > 1 ? 'De wringslang is plat.' : 'De wringslang is versleten.') : '', inj ? (inj > 1 ? 'De tip van het injectieventiel is verstopt.' : 'De tip van het injectieventiel begint te verkalken.') : ''].filter(Boolean).join(' ');

  const metWiel = s => s.wielCl ? `Korte pulsen, op snelheid ${s.wiel} van 10.` : 'Korte pulsen op vol vermogen. De snelheid van deze pomp staat vast.';
  // Meer dan 3 mg/l, terwijl de redox niet te hoog is: de pomp is dan niet doorgeschoten
  const nodig = (k, s) => `Om bij deze pH een redox van ${g(s.redoxSet)} mV te halen is zoveel chloor nodig.${k.mPh > 7.25 ? ' Bij een iets lagere pH werkt chloor beter en is er minder nodig.' : ''}`;
  const rustiger = s => s.wielCl ? 'Op een lagere snelheid komt er per seconde minder chloor bij.' : 'De snelheid van deze pomp staat vast. Een dunnere wringslang geeft per seconde minder chloor.';

  // De keten: alkaliteit -> pH -> redox -> chloorpomp. st = goed | let | fout
  function keten(k, s) {
    const ta = k.ta < 60 ? ['fout', 'Te laag', 'Er is bijna geen buffer. Een klein beetje zuur of chloor laat de pH al verspringen.']
      : k.ta < 80 ? ['let', 'Laag', 'De buffer is zwak. Onder de 80 zijn pH en redox niet goed te vertrouwen.']
      : k.ta < 100 ? ['let', 'Kan hoger', 'Redelijk, maar tussen 100 en 120 is de pH het rustigst.']
      : k.ta <= 150 ? ['goed', 'Goed', 'Genoeg buffer. De pH blijft op zijn plek.']
      : ['let', 'Hoog', 'De pH ligt nu juist erg vast. Er is veel zuur nodig om hem te laten zakken.'];
    const af = k.mPh - s.phSet, piek = k.mengt && k.piek > 0.2, zwak = k.ta < 80, springt = zwak && k.phBreed > 0.2;
    const ph = piek ? ['fout', 'Meet te hoog', 'De sensor voelt TA+ die nog niet vermengd is. In de rest van het water is de pH veel lager.']
      : springt ? ['fout', 'Stuitert', 'De meting schiet heen en weer, terwijl de zuurpomp blijft bijsturen.']
      : af > 0.2 ? ['let', 'Te hoog', 'Chloor werkt nu minder goed, en de redox valt lager uit.']
      : af < -0.2 ? ['let', 'Te laag', 'De kast kan alleen zuur doseren. De pH moet dus vanzelf weer omhoog.']
      : zwak ? ['let', 'Niet stabiel', 'Hij klopt nu toevallig. Bij de volgende dosering verspringt hij weer.']
      : ['goed', 'Rustig', 'De pH zit dicht bij de instelling.'];
    const v = k.mRedox - k.hoort;
    const mv = Math.abs(k.afwijking) > 30 ? ['fout', 'Sensor wijkt af', `De kast wijst ongeveer ${g(Math.round(Math.abs(k.afwijking) / 5) * 5)} mV te ${k.afwijking < 0 ? 'laag' : 'hoog'} aan. Laat de sensor nakijken.`]
      : zwak && k.mvBreed > 35 ? ['fout', 'Springt mee', 'De redox beweegt mee met de pH, ook als er evenveel chloor in zit.']
      : v < -25 ? ['let', 'Lijkt te laag', 'De hoge pH drukt de redox. De kast denkt dat er te weinig chloor is.']
      : v > 25 ? ['let', 'Lijkt te hoog', 'De lage pH tilt de redox op. De kast denkt dat er genoeg chloor is.']
      : zwak ? ['let', 'Niet te vertrouwen', 'Zolang de pH kan verspringen, verspringt de redox mee.']
      : ['goed', 'Betrouwbaar', 'De redox past bij de hoeveelheid chloor.'];
    const stuk = k.doorCl < 0.9 && k.clPomp;
    const pomp = !k.flow ? ['let', 'Staat stil', 'Zonder stroming doseert de kast niet.']
      : stuk ? ['fout', 'Draait, doseert slecht', `${oorzaak(s.slangCl, s.injCl)} Er komt nog ongeveer ${pct(k.doorCl)} van het chloor in het water.`]
      : k.clPomp && v < -25 && k.cl > 0.8 ? ['fout', 'Doseert te veel', 'Er zit genoeg chloor in, maar door de lage redox gaat de pomp toch door.']
      : !k.clPomp && v > 20 && k.cl < 0.7 ? ['fout', 'Doseert te weinig', 'Er zit weinig chloor in, maar door de hoge redox blijft de pomp stil.']
      : k.cl > 3 ? ['let', 'Te veel chloor', 'Er zit meer dan 3 ppm in. ' + (k.mRedox > s.redoxSet + 12 ? rustiger(s) : nodig(k, s))]
      : k.clPomp && k.kracht < 0.7 ? ['let', 'Doseert zwak chloor', `Het chloor in het vat heeft nog ongeveer ${pct(k.kracht)} van zijn kracht. De pomp moet daardoor langer draaien.`]
      : k.clPomp ? ['goed', 'Doseert', metWiel(s)]
      : k.cl < 0.5 ? ['let', 'Wacht', 'De instelling is gehaald, maar er zit weinig chloor in het water.']
      : ['goed', 'Wacht', 'De redox is hoog genoeg. Er hoeft geen chloor bij.'];
    return [['Alkaliteit', ta], ['pH', ph], ['Redox', mv], ['Chloorpomp', pomp]].map(([n, x]) => ({ n, st: x[0], kort: x[1], t: x[2] }));
  }

  // Het verhaal van dit moment: de belangrijkste toestand eerst
  // Kranen die verkeerd staan gaan voor al het andere
  function kraanfout(k) {
    if (k.spoelt) return null;
    if (k.dicht) return { kop: 'FL1: er kan geen water stromen', t: ['Er staat een kraan dicht waar al het water doorheen moet. De pomp draait nu tegen een dichte leiding en kan beschadigen.', 'Tik in de tekening op de dichte kraan om hem te openen. In het echt gaat eerst de filterpomp uit. Twijfel je over een kraan? Laat hem dan staan en neem contact op.'] };
    if (k.fl1) return { kop: 'De kast geeft FL1: te weinig stroming', t: ['Er stroomt te weinig water langs de sensoren in het meetpotje. De kast kan niet goed meten en stopt met doseren.', 'Tik in de tekening de kranen van het meetpotje open, of zet de filterpomp op een hogere snelheid.'] };
    return null;
  }
  const weinigStroom = k => k.flow && k.debiet < 0.55 ? `Er stroomt maar ongeveer ${pct(k.debiet)} van het gewone water rond. Doseren, meten en mengen gaan daardoor trager.` : '';
  function nu(k, s) {
    const f = kraanfout(k); if (f) return f;
    const r = verhaal(k, s);
    if (k.kracht < 0.7 && k.flow && !k.spoelt && k.mRedox < s.redoxSet - 20) r.t.push(`Het chloor in het vat is verouderd en heeft nog ongeveer ${pct(k.kracht)} van zijn kracht. De redox stijgt daardoor langzamer.`);
    if (weinigStroom(k)) r.t.push(weinigStroom(k));
    return r;
  }
  function verhaal(k, s) {
    const u = (kop, ...t) => ({ kop, t });
    if (k.spoelt) return u('Het filter wordt teruggespoeld', 'Vuil uit het filter gaat met water naar het riool. Het waterniveau zakt.', 'De doseerpompen staan stil zolang er geen water langs de sensoren stroomt.');
    if (k.mengt && k.flow) {
      if (k.phPauze) return u('De TA+ verdeelt zich, de zuurpomp houdt zich in', `De sensor in het meetpotje ziet tijdelijk een te hoge pH. De pH-instelling staat op ${g(s.phSet, 1)}, dus de kast doseert nu weinig of geen zuur.`, 'Zo blijft de alkaliteit die net is toegevoegd in het water.', 'Laat het water eerst 5 tot 8 uur rondgaan. Zet de pH-instelling daarna terug, het liefst in kleine stappen.');
      if (k.piek > 0.2) return u('De kast ziet een te hoge pH en doseert te veel zuur', `De TA+ is nog niet vermengd en stroomt langs de sensor in het meetpotje. Die meet ${g(k.mPh, 1)}, terwijl de pH in het water gemiddeld ${g(k.ph, 1)} is.`, 'De zuurpomp doseert daar meteen op. Dat zuur breekt een deel van de nieuwe alkaliteit weer af.', 'Beter: vóór het toevoegen de pH-instelling tijdelijk op 8 zetten, en de TA+ in kleine beetjes over het water verdelen. Vraag ons eerst hoe dat op jouw kast moet.');
      return u('De TA+ verdeelt zich door het water', 'De alkaliteit stijgt langzaam en de pH-meting komt weer tot rust.');
    }
    if (k.phPauze) return u('De pH-instelling staat tijdelijk hoog', 'De zuurpomp doseert daardoor pas bij een hoge pH. Dat is handig zolang de TA+ zich verdeelt, want dan breekt het zuur de alkaliteit niet af.', 'Zet de instelling 5 tot 8 uur na het toevoegen weer terug. Bij een hoge pH werkt chloor minder goed.');
    if (k.vult) return u('De automatische bijvulling vult vers kraanwater bij', `Het niveau was te laag. Vers water heeft een TA van ongeveer ${g(s.kraanTA)} en ${k.ta < s.kraanTA ? 'trekt de alkaliteit dus iets omhoog' : 'verandert de alkaliteit nu weinig of verlaagt hem'}.`, 'Het water wordt ook wat kouder en het chloor wordt verdund. De Aqua Easy stuurt daarna bij.');
    if (!k.flow) return u('De filtratie staat uit', 'Er stroomt geen water langs de sensoren. De kast laat de laatste meting zien en doseert niet.', 'Ondertussen wordt er wel chloor verbruikt. In een warme whirlpool gaat dat snel.');
    if (k.doorCl < 0.9 && k.mRedox < s.redoxSet - 12) return u(s.slangCl > 1 || s.injCl > 1 ? 'De chloorpomp draait, maar de redox loopt niet op' : 'De redox loopt maar langzaam op', `${oorzaak(s.slangCl, s.injCl)} Er komt nog ongeveer ${pct(k.doorCl)} van het chloor in het water.`, 'De kast merkt dat niet. Die ziet alleen een lage redox en laat de pomp steeds weer draaien. Een echte kast kan dan de melding AL3 geven: niet op tijd op waarde.', 'Een hogere pompsnelheid lost de oorzaak niet op. Laat de wringslang en het injectieventiel nakijken.');
    if (k.doorZuur < 0.9 && k.mPh > s.phSet + 0.12) return u('De zuurpomp draait, maar de pH zakt slecht', `${oorzaak(s.slangZuur, s.injZuur)} Er komt nog ongeveer ${pct(k.doorZuur)} van het zuur in het water.`, 'De pH blijft daardoor te hoog. Dat drukt ook de redox, dus de chloorpomp gaat meer doseren.', 'Laat de wringslang en het injectieventiel van het zuur nakijken.');
    if (k.eels === 'hoog') return u('Het waterniveau is hoog', 'Er is met de hand bijgevuld. De automatische bijvulling ziet genoeg water en houdt de klep dicht. Het teveel loopt langzaam weg.', `Het verse water verandert de alkaliteit in de richting van ${g(s.kraanTA)} ppm.`);
    if (k.bubbels) return u(`${k.baders} mensen en bubbels`, 'Zweet, huidvet en crème verbruiken chloor. In zo weinig water zakken chloor en redox daardoor snel.', 'De bubbels blazen koolzuur uit het water. Daardoor stijgt de pH en is er meer zuur nodig.' + (k.ta < 80 ? ' Bij deze lage TA gaat dat met sprongen.' : ''));
    if (k.ta >= 80 && Math.abs(k.afwijking) > 30) return u('De redoxmeting klopt niet', `De kast wijst ongeveer ${g(Math.round(Math.abs(k.afwijking) / 5) * 5)} mV te ${k.afwijking < 0 ? 'laag aan. Daardoor doseert hij te veel chloor' : 'hoog aan. Daardoor doseert hij te weinig chloor'}.`, 'De alkaliteit is hier niet de oorzaak. Laat de sensor schoonmaken en nakijken voordat er aan de instelling gedraaid wordt.');
    if (k.ta < 80) {
      const v = k.mRedox - k.hoort, basis = k.ta < 60 ? 'De alkaliteit is te laag. Er is bijna niets dat de pH op zijn plek houdt.' : 'De alkaliteit is aan de lage kant. De pH is snel uit balans.';
      if (k.mPh > s.phSet + 0.12) return u('De pH schiet omhoog door de lage alkaliteit', basis, `Een hoge pH drukt de redox${v < -15 ? `: de kast ziet nu ongeveer ${g(Math.round(-v / 5) * 5)} mV minder dan bij pH ${g(k.refPh, 1)}` : ''}. De chloorpomp doseert dan sneller te veel, en de zuurpomp probeert de pH terug te halen.`, 'Oplossing: de alkaliteit in kleine stappen verhogen. Zet de pH-instelling daarbij tijdelijk op 8, anders gaat de zuurpomp er direct tegenin. Meet eerst de alkaliteit en overleg met ons.');
      if (k.mPh < s.phSet - 0.06) return u('Het zuur is doorgeschoten', basis + ' Een kleine puls zuur duwt de pH dan te ver omlaag.', 'Een lage pH laat de redox hoger lijken. De chloorpomp wacht te lang, terwijl het vrije chloor intussen zakt.', ...(s.maatZuur === 2 && !s.wielZuur ? ['In de zuurpomp zit de dikste wringslang, en de snelheid staat vast. Elke puls geeft daardoor veel zuur voor zo weinig water.'] : []), 'Met TA+ erbij heeft dezelfde puls zuur veel minder effect.');
      return u('Het lijkt goed, maar het is niet stabiel', basis, 'De waarden op de kast zijn nu bijna goed. Bij de volgende dosering of als er weer iemand in gaat, springen ze weer weg.', 'De kast laat niet zien dat de alkaliteit te laag is. Alleen het springen van pH en redox verraadt het.');
    }
    if (k.warmt && s.tempSet - k.T > 1.5) return u('Het water wordt opgewarmd', 'Het water loopt door de warmtewisselaar en komt langzaam op temperatuur.', 'Hoe warmer het water, hoe sneller het chloor verbruikt is.');
    if (k.cl > 3) return u('Er zit veel chloor in het water', ...(k.mRedox > s.redoxSet + 12 ? ['Er zit meer dan 3 mg/l vrij chloor in. De chloorpomp is doorgeschoten of het water is zo gestart. De kast wacht nu tot het chloor vanzelf zakt.', rustiger(s)] : ['Er zit meer dan 3 mg/l vrij chloor in. ' + nodig(k, s), 'Meet in het echt het vrije chloor en overleg met ons over de instelling.']));
    if (k.mPh > s.phSet + 0.2) return u('De pH is te hoog', 'De Aqua Easy laat de zuurpomp in korte pulsen draaien. De pH zakt nu gelijkmatig, want er is genoeg buffer.', 'Zuur verbruikt ook alkaliteit. Daarom zakt de TA langzaam mee.');
    if (k.mPh < s.phSet - 0.2) return u('De pH is lager dan de instelling', 'De kast kan de pH niet verhogen, want er is alleen zuur aangesloten. De zuurpomp blijft uit.', 'De pH stijgt vanzelf doordat er koolzuur uit het warme water ontsnapt. Bubbels versnellen dat.');
    if (k.mRedox < s.redoxSet - (k.cl < 0.5 ? 12 : 40)) return u('Er is te weinig werkzaam chloor', `De redox ligt onder de instelling van ${g(s.redoxSet)} mV. De chloorpomp doseert.`, !s.wielCl ? 'Deze pomp draait altijd op vol vermogen. De kast bepaalt alleen hoe lang.' : s.wiel <= 2 ? 'De pomp staat op een lage snelheid, dus het duurt lang. Op een echte kast kan dan de melding AL3 komen: niet op tijd op waarde.' : s.wiel >= 8 ? 'De pomp staat op een hoge snelheid. Dat gaat snel, maar kan ook doorschieten.' : 'De kast bepaalt hoe lang de pomp draait, het wieltje hoeveel er per seconde bij komt.');
    if (k.cl < 0.5 && k.mRedox >= s.redoxSet - 12) return u('De instelling is gehaald, maar er zit weinig chloor in', `De redox-instelling is ${g(s.redoxSet)} mV. In deze berekening hoort daar maar ongeveer ${g(k.cl, 1)} ppm vrij chloor bij. Voor een warme whirlpool is dat weinig.`, 'Meet het vrije chloor met een teststrip en overleg met je installateur of de instelling hoger moet.');
    if (k.ta < 100) return u('Redelijk in balans', 'pH en redox zijn vrij rustig. De alkaliteit zakt wel langzaam, omdat elke dosis zuur er iets van verbruikt.', 'Met een beetje TA+ komt hij weer tussen 100 en 120.');
    if (k.ta > 150) return u('De alkaliteit is hoog', 'De pH springt niet, maar laat zich ook moeilijk bijsturen. Er is veel zuur nodig.', 'Nu geen TA+ meer toevoegen. De alkaliteit zakt vanzelf door het zuur.');
    return u('Het water is in balans', 'Er is genoeg alkaliteit, dus de pH blijft rustig. Daardoor klopt de redox en doseert de Aqua Easy precies wat nodig is.', 'Op de kast is de alkaliteit niet te zien. Gaan pH en redox springen, of gaat het zuur snel op? Laat dan de alkaliteit meten.');
  }
  // Korte uitleg voor het niveau Simpel: wat zie je, en wat kun je doen
  function simpel(k, s) {
    const N = window.Whirlpool.GEWOON;
    const f = kraanfout(k); if (f) return f;
    const u = (kop, t, doe) => ({ kop, t: [t, doe] }), wacht = 'Je hoeft nu niets te doen.', hulp = 'Kijk bij Twijfels over redox of pH, of neem contact op.';
    const erg = k.mPh > N.ph[1] + 0.4 || k.mPh < N.ph[0] - 0.4 ? '' : 'iets ', ergR = k.mRedox < N.rx[0] - 100 ? '' : 'iets ';
    const hoog = k.mPh > N.ph[1] + 0.05, laag = k.mPh < N.ph[0] - 0.05, weinig = k.mRedox < N.rx[0] - 10;
    const onder = k.mRedox < s.redoxSet - 20, zuurKlaar = k.mPh <= s.phSet + 0.05; // de kast doseert op zijn instelling, niet op de gewone waarden
    if (k.spoelt) return u('Het filter wordt schoongespoeld', 'Vuil water gaat naar het riool.', wacht);
    if (k.vult) return u('Er komt vers water bij', 'Het water stond te laag. De automatische bijvulling vult het vanzelf bij.', wacht);
    if (!k.flow) return u('Het filter staat stil', 'De kast kan nu niet meten en niet doseren.', 'Wacht tot het filter weer draait.');
    if (k.mengt && k.piek > 0.2) return u('De TA+ is nog niet gemengd', 'De kast meet daardoor even een te hoge pH.', 'Laat het water 5 tot 8 uur rondgaan en voeg niets toe.');
    if (k.doorCl < 0.9 && weinig && onder) return u('Er komt te weinig chloor in het water', 'De chloorpomp draait wel, maar het chloor komt er niet goed door.', 'Neem contact op. Dit kun je niet zelf oplossen.');
    if (k.doorZuur < 0.9 && hoog) return u('Er komt te weinig zuur in het water', 'De zuurpomp draait wel, maar het zuur komt er niet goed door.', 'Neem contact op. Dit kun je niet zelf oplossen.');
    if (Math.abs(k.afwijking) > 30) return u('De meting klopt waarschijnlijk niet', 'De redox past niet bij het chloor in het water.', 'Meet het chloor met een teststrip en neem contact op.');
    if (k.bubbels) return u(`Er zitten ${k.baders} mensen in de whirlpool`, 'Baden verbruikt chloor, dus de redox kan zakken. Door de bubbels stijgt de pH.', 'De kast vult het chloor daarna vanzelf aan.');
    if (weinig && !onder) return u(hoog ? `De pH is ${erg}te hoog en de redox is laag` : 'De redox is laag, maar zo staat de kast', `De kast staat op ${g(s.redoxSet)} en doseert daarom niet verder. Gewoon voor een whirlpool is ${N.rx[0]} tot ${N.rx[1]}.`, 'Meet het chloor met een teststrip en overleg met ons of de instelling omhoog moet.');
    if (hoog && zuurKlaar) return u(`De pH is ${erg}te hoog`, `De kast staat op ${g(s.phSet, 1)} en doseert daarom geen zuur. Gewoon is 7,2 tot 7,5.`, 'Is dit niet tijdelijk zo afgesproken? Neem dan contact op.');
    if (hoog && weinig) return u(`De pH is ${erg}te hoog en de redox ${ergR}te laag`, 'Bij een hoge pH werkt chloor minder goed. De kast doseert nu zuur en chloor.', 'Wacht een paar uur. Verandert er na een dag niets? ' + hulp);
    if (hoog) return u(`De pH is ${erg}te hoog`, 'De kast doseert zuur om hem te laten zakken.', 'Wacht een paar uur. Is hij morgen nog te hoog? ' + hulp);
    if (weinig) return u(`De redox is ${ergR}te laag`, 'Er is te weinig werkzaam chloor. De kast doseert chloor.', 'Wacht een paar uur. Is hij morgen nog te laag? ' + hulp);
    if (laag) return u(`De pH is ${erg}te laag`, 'Er is iets te veel zuur in het water gekomen.', k.ta < 80 ? 'Laat de alkaliteit meten. Die is waarschijnlijk te laag.' : 'Wacht af, de pH stijgt vanzelf.');
    if (k.mRedox > N.rx[1] + 10) return u('De redox is te hoog', 'Er zit misschien veel chloor in het water, of de pH is laag.', 'Meet het chloor met een teststrip voordat je gaat baden.');
    if (k.ta < 80) return u('Het lijkt goed, maar het kan zo veranderen', 'De alkaliteit (TA) is laag. Daardoor springen de pH en de redox snel heen en weer.', 'Laat de alkaliteit meten. Met TA+ wordt het water rustiger.');
    if (k.cl > 3) return u('Er zit veel chloor in het water', 'De redox is goed, maar er zit in deze berekening meer dan 3 mg/l vrij chloor in.', 'Meet in het echt het vrije chloor. Is het hoger dan 3? Ga er dan niet in en overleg met ons.');
    if (k.cl < 0.5) return u('De kast is tevreden', 'De pH en de redox kloppen met de instelling. Er zit wel weinig chloor in het water.', 'Meet het chloor met een teststrip.');
    return u('Alles is in orde', 'De pH en de redox zijn goed en blijven rustig.', wacht);
  }
  window.Uitleg = { simpel, keten, nu, g, oorzaak, pct };
})();

/* Doseerpomp en injectieventiel van dichtbij. Het ventiel is getekend naar het type met teflon ringen:
   schroefdraad, brede kartelring met groef, schroefdraad, lange zwarte steel, witte ring, zwarte huls, witte tip. */
(function () {
  'use strict';
  const draad = (x, y, b, h) => { let s = `<rect x="${x - b / 2 + 2}" y="${y}" width="${b - 4}" height="${h}" fill="url(#d-zwart)"/>`; for (let i = y + 2; i < y + h - 2; i += 5) s += `<path d="M${x - b / 2} ${i + 2.6}L${x + b / 2} ${i}" stroke="#565e68" stroke-width="2.2"/><path d="M${x - b / 2} ${i + 4.6}L${x + b / 2} ${i + 2}" stroke="#121519" stroke-width="1.6"/>`; return s; };
  const ventiel = `
    ${draad(300, 66, 40, 38)}
    <g><rect x="256" y="102" width="88" height="29" rx="5" fill="url(#d-zwart)"/><rect x="256" y="102" width="88" height="29" rx="5" fill="url(#d-kartel)"/>
    <rect x="256" y="134" width="88" height="29" rx="5" fill="url(#d-zwart)"/><rect x="256" y="134" width="88" height="29" rx="5" fill="url(#d-kartel)"/><rect x="259" y="130" width="82" height="5" fill="#14171b"/></g>
    ${draad(300, 163, 50, 48)}
    <path d="M277 211H323L319 220V322H281V220Z" fill="url(#d-steel)"/>
    <rect x="280" y="322" width="40" height="15" rx="3" fill="url(#d-wit)"/>
    <rect x="283" y="337" width="34" height="24" fill="url(#d-huls)"/>
    <rect x="281" y="361" width="38" height="17" rx="3" fill="url(#d-wit)"/>`;
  // Aanslag: eerst dof en vlekkerig, daarna zwarte steel met een korst van kalk rond de tip
  const vuil1 = `<g class="vuil1"><path d="M281 262q9-7 14 1t12-3 12 4V322H281Z" fill="#0b0b0a" opacity=".8"/><path d="M279 329q5-4 9 0t10-1 11 1 12-1V338H279Z" fill="#6b6455" opacity=".75"/><path d="M279 366q-5 5 0 13 7 6 15 2t14 1 14-3q4-7-1-13Z" fill="#d8cfb8" opacity=".85"/></g>`;
  const vuil2 = `<g class="vuil2"><path d="M279 224q-5 9 1 19-6 11 0 21-6 12 0 24-5 12 0 25l-3 27H323q3-14-2-27 6-12 0-25 5-11 0-23 5-11-1-22 5-10 0-19Z" fill="#090908"/><path d="M286 232q5 12-1 25M311 246q-6 14 2 27M293 282q6 10-1 24" stroke="#34302a" stroke-width="3" fill="none" stroke-linecap="round"/>
    <path d="M277 334q-7 6-2 14-9 8-2 17-8 10 1 18 6 11 18 7 9 7 18 1 13 3 16-9 8-8 1-17 6-9-2-17 4-9-3-14-10 5-20 1-13 5-25-1Z" fill="#cfc4a8"/><path d="M279 350q8-5 14 2t13-1 14 3M277 371q9 5 15-1t14 3 15-3M289 386q8-5 17 1" stroke="#9c8e6c" stroke-width="2.5" fill="none"/><g fill="#efe8d4"><circle cx="284" cy="361" r="4"/><circle cx="303" cy="380" r="5"/><circle cx="315" cy="358" r="4"/><circle cx="298" cy="344" r="3"/></g></g>`;
  const buis = 'M60 226V140A45 45 0 0 1 150 140V226';
  const svg = `<svg viewBox="0 0 400 430" role="img" aria-label="Stenner doseerpomp met wringslang, en het injectieventiel in de leiding">
  <defs>
    <linearGradient id="d-zwart"><stop offset="0" stop-color="#15181c"/><stop offset=".3" stop-color="#4a515b"/><stop offset=".6" stop-color="#2a2f36"/><stop offset="1" stop-color="#101215"/></linearGradient>
    <linearGradient id="d-steel"><stop offset="0" stop-color="#23272d"/><stop offset=".3" stop-color="#626b77"/><stop offset=".65" stop-color="#3b424b"/><stop offset="1" stop-color="#1b1e23"/></linearGradient>
    <linearGradient id="d-huls"><stop offset="0" stop-color="#1c1916"/><stop offset=".35" stop-color="#4a433d"/><stop offset="1" stop-color="#171412"/></linearGradient>
    <linearGradient id="d-wit"><stop offset="0" stop-color="#c3c7c9"/><stop offset=".35" stop-color="#fff"/><stop offset=".7" stop-color="#eef0f0"/><stop offset="1" stop-color="#b4b9bb"/></linearGradient>
    <pattern id="d-kartel" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M0 0L5 5M5 0L0 5" stroke="#000" stroke-width="1.1" opacity=".75"/><circle cx="2.5" cy="0" r=".8" fill="#8a929c" opacity=".7"/></pattern>
  </defs>
  <path d="M60 222V250H18V26H300V68" class="d-slang"/><path d="M60 222V250H18V26H300V68" class="d-vloei d-loop"/>
  <path d="M150 222V286" class="d-slang"/><path d="M150 286V222" class="d-vloei d-loop"/>
  <rect x="38" y="56" width="134" height="164" rx="14" fill="#1d2227"/><circle cx="105" cy="140" r="58" fill="#5b8fc9" opacity=".55"/>
  <path d="${buis}" class="d-wring"/><path d="${buis}" class="d-kern"/><path class="d-scheur" d="M66 116l9 4-5 6 9 4M132 111l5 8-8 3 5 8M56 172l8 4-6 5 8 4" fill="none" stroke="#5a2b17" stroke-width="2.5"/>
  <g class="rol"><circle cx="105" cy="140" r="38" fill="none"/><path d="M105 140V110M105 140L79 155M105 140L131 155" stroke="#c9d3da" stroke-width="9" stroke-linecap="round"/><g fill="#f1f4f5" stroke="#6d7a82" stroke-width="2"><circle cx="105" cy="110" r="9"/><circle cx="79" cy="155" r="9"/><circle cx="131" cy="155" r="9"/></g><circle cx="105" cy="140" r="9" fill="#3b444b"/></g>
  <g class="d-knop"><circle cx="105" cy="200" r="17" fill="#e9edef" stroke="#0c0f12" stroke-width="2"/><g id="dw-pijl"><path d="M105 187V193" stroke="#c8352b" stroke-width="4" stroke-linecap="round"/></g><text x="105" y="205" text-anchor="middle" id="dw-nr"></text></g><text x="105" y="205" class="wit d-vast">vast</text>
  <text x="105" y="77" class="wit">Stenner</text><text x="160" y="282">uit de can</text>
  <g transform="translate(66 330)"><g class="d-maat"><ellipse class="d-ring"/><ellipse class="d-gat"/></g></g><text x="66" y="384" text-anchor="middle">Wringslang</text><text x="66" y="401" text-anchor="middle">doorgesneden</text>
  <path d="M262 190H338V292H262Z" fill="#aeb9be"/><path d="M196 292H400V408H196Z" fill="#8d999f"/><path d="M196 302H400V398H196Z" fill="#a9dfe9"/><path d="M274 190H326V304H274Z" fill="#c9eaf0"/>
  <path d="M196 314H400M196 386H400" class="d-water"/>
  ${ventiel}${vuil1}${vuil2}
  <g class="d-drup">${[0, 1, 2, 3, 4, 5].map(i => `<circle cx="324" cy="${342 + i * 5 % 14}" r="${5 - i % 3}" class="n${i}" style="animation-delay:-${i * .25}s"/>`).join('')}</g>
  <text x="352" y="138">Kartel-</text><text x="352" y="154">ring</text><text x="346" y="246">Steel</text><text x="268" y="352" text-anchor="end">Tip</text><text x="298" y="422" text-anchor="middle">Leiding naar de whirlpool</text></svg>`;

  // Klein ventiel voor in het grote schema, op x met de tip in de leiding
  const klein = x => `<g><rect x="${x - 4}" y="144" width="8" height="7" fill="#2a2f36"/><rect x="${x - 9}" y="150" width="18" height="10" rx="2" fill="#20242a"/><path d="M${x - 9} 155H${x + 9}" stroke="#6b737c"/><rect x="${x - 3.5}" y="160" width="7" height="15" fill="#2f353c"/><rect x="${x - 4}" y="175" width="8" height="3" fill="#fff"/><rect x="${x - 3.5}" y="178" width="7" height="3" fill="#201d1a"/><rect x="${x - 4}" y="181" width="8" height="3.5" fill="#fff"/><path class="korst" d="M${x - 5} 162q-3 8 0 12l-2 10q7 4 14 0l-2-10q3-6 0-12Z" fill="#12100e" stroke="#cfc4a8" stroke-width="2"/></g>`;
  window.Detail = { svg, klein };
})();

/* Tekening met alle kranen, in de indeling van de klant: pomp links, filter in het midden, warmtewisselaar rechts,
   Meetpotje en Aqua Easy erboven. Aantikken: open, half, dicht. Hendel in de lengte van de buis is open. */
(function () {
  'use strict';
  // naam, x, y, richting van de buis (v = verticaal, h = horizontaal)
  const LIJST = {
    zuig1: ['Zuigleiding links', 30, 362, 'v'], zuig2: ['Zuigleiding rechts', 90, 362, 'v'],
    zIn: ['Meetpotje, ingang', 150, 140, 'v'], zUit: ['Meetpotje, uitgang', 230, 140, 'v'], zBy: ['Bypass van het meetpotje', 190, 170, 'h'],
    wIn: ['Warmtewisselaar, ingang', 262, 208, 'v'], wUit: ['Warmtewisselaar, uitgang', 352, 208, 'v'], wBy: ['Bypass van de warmtewisselaar', 307, 170, 'h'],
    pers: ['Persleiding naar de whirlpool', 392, 310, 'v']
  };
  const WOORD = { 1: 'open', 0.5: 'half open', 0: 'dicht' }, $ = id => document.getElementById(id);
  // Leidingstukken: pad, en de drukpunten aan begin en eind
  const BUIS = {
    'ks-1': ['M30 400V320H60', 'zuig', 'zuig'], 'ks-2': ['M90 400V320H60', 'zuig', 'zuig'], 'ks-s': ['M60 320V264', 'zuig', 'zuig'],
    'ks-h': ['M60 264H178', 'pomp', 'pomp'], 'ks-f': ['M150 230V170', 'filter', 'filter'],
    'ks-zb': ['M150 170H230', 'filter', 'zelia'], 'ks-z': ['M150 170V110H230V170', 'filter', 'zelia'], 'ks-m': ['M230 170H262', 'zelia', 'zelia'],
    'ks-wb': ['M262 170H352', 'zelia', 'wissel'], 'ks-w': ['M262 170V250H352V170', 'zelia', 'wissel'], 'ks-p': ['M352 170H392V310', 'wissel', 'wissel'], 'ks-t': ['M392 310V400', 'pers', 'pers']
  };
  const LABEL = { zuig: [23, 296], pomp: [111, 240], filter: [116, 196], zelia: [222, 194], wissel: [366, 146], pers: [358, 364] };
  const svg = `<svg viewBox="-6 8 426 396" role="group" aria-label="Kranen van de installatie">
  ${Object.entries(BUIS).map(([id, [d]]) => `<path d="${d}" class="buis" id="${id}b"/>`).join('')}${Object.entries(BUIS).map(([id, [d]]) => `<path d="${d}" class="stroom" id="${id}"/>`).join('')}
  <path d="M182 72V96M198 72V96" stroke="#20262b" stroke-width="2.5"/>
  <rect x="104" y="16" width="132" height="58" rx="7" fill="#1c63a8"/><text x="170" y="34" class="wit">Aqua Easy</text><rect x="114" y="42" width="112" height="24" rx="3" fill="#0c2430"/><text x="170" y="59" class="kastje" id="kr-kast"></text>
  <rect x="159" y="94" width="62" height="32" rx="4" class="zelia"/><text x="190" y="114" text-anchor="middle" class="klein">Meetpotje</text>
  <circle cx="60" cy="264" r="21" fill="#20262b"/><path d="M60 251v26M47 264h26" stroke="#9fd6e4" stroke-width="4" stroke-linecap="round"/><text x="60" y="236" text-anchor="middle">Pomp</text>
  <rect x="140" y="222" width="76" height="88" rx="28" fill="#31566b"/><text x="178" y="271" class="wit">Filter</text>
  <rect x="271" y="234" width="72" height="32" rx="8" fill="#b3541e"/><text x="307" y="254" class="wit">Wisselaar</text>
  <text x="104" y="394">Van de whirlpool</text><text x="380" y="394" text-anchor="end">Naar de whirlpool</text>
  ${Object.entries(LIJST).map(([k, [n, x, y]]) => `<g class="kr" data-kr="${k}" role="button" tabindex="0"><circle cx="${x}" cy="${y}" r="24" fill="transparent"/><circle cx="${x}" cy="${y}" r="13" class="kk"/><path d="M${x} ${y - 19}V${y + 19}" class="kh"/></g>`).join('')}
  <g id="kr-druk" hidden>${Object.entries(LABEL).map(([k, [x, y]]) => `<g><rect x="${x - 28}" y="${y - 10}" width="56" height="20" rx="5"/><text x="${x}" y="${y + 5}" text-anchor="middle" id="dr-${k}"></text></g>`).join('')}</g></svg>`;
  const meng = (a, b, f) => '#' + [0, 2, 4].map(i => Math.round(parseInt(a.substr(i, 2), 16) * (1 - f) + parseInt(b.substr(i, 2), 16) * f).toString(16).padStart(2, '0')).join('');
  // Zuigkant paars, perskant van lichtblauw (weinig druk) naar donkerblauw (veel druk)
  const kleur = p => p < 0 ? '#7a4b9c' : meng('4f96d3', '0a2f66', Math.min(1, p / 1.2));
  const bar = p => (Math.abs(p) < 0.005 ? '0' : p.toFixed(2).replace('.', ',').replace('-', '−')) + ' bar';
  function teken(kr, flow, st, aanUit, kast) {
    document.querySelectorAll('[data-kr]').forEach(e => {
      const k = e.dataset.kr, [n, x, y, r] = LIJST[k], v = kr[k];
      e.querySelector('.kh').setAttribute('transform', `rotate(${(r === 'h' ? 90 : 0) + (1 - v) * 90} ${x} ${y})`);
      e.dataset.stand = v; e.setAttribute('aria-label', `${n}: ${WOORD[v]}`);
    });
    if ($('kr-kast').textContent !== kast) $('kr-kast').textContent = kast;
    const q = flow ? st.m3 : 0, z = st.deelZ, v = st.deelV, a = st.deel1;
    const deel = { 'ks-1': a, 'ks-2': 1 - a, 'ks-zb': 1 - z, 'ks-z': z, 'ks-wb': 1 - v, 'ks-w': v };
    for (const [id, [, van, tot]] of Object.entries(BUIS)) {
      const m = q * (deel[id] ?? 1), e = $(id); e.classList.toggle('aan', m > 0.01 && aanUit);
      if (m > 0.01) { const t = Math.min(4, Math.max(0.25, 5.6 / m)).toFixed(2) + 's'; if (e.style.animationDuration !== t) e.style.animationDuration = t; }
      $(id + 'b').style.stroke = aanUit ? kleur((st.druk[van] + st.druk[tot]) / 2) : '';
    }
    $('kr-druk').toggleAttribute('hidden', !aanUit); $('kr-druk').style.display = aanUit ? '' : 'none';
    for (const k in LABEL) $('dr-' + k).textContent = bar(st.druk[k]);
  }
  window.Kranen = { svg, teken, LIJST, WOORD, bar };
})();

(function () {
  'use strict';
  const M = window.Whirlpool, { g, keten, nu, simpel, oorzaak, pct } = window.Uitleg, $ = id => document.getElementById(id);
  let w = M.nieuw(), snel = 5, vorig = 0, tekenT = 0, kopT = 0, kopNu = '', lijn = 'Cl';

  // ---------- Niveau: 1 simpel, 2 geavanceerd, 3 expert ----------
  // Expert is er alleen via de link met ?expert erachter. Dat telefoontje onthoudt het. Dit houdt klanten weg, het is geen beveiliging.
  let niveau = 1, expert = new URLSearchParams(location.search).has('expert'); try { if (expert) localStorage.setItem('whirlpool-expert', 1); else expert = !!localStorage.getItem('whirlpool-expert'); niveau = +localStorage.getItem('whirlpool-niveau') || 1; } catch {}
  if (!expert) niveau = Math.min(2, niveau); document.querySelector('[data-niv="3"]').hidden = !expert;
  const NIVTEKST = { 1: 'Alleen wat er op de kast staat, met korte uitleg.', 2: 'Stel de pomp, de kranen en de waarden in zoals bij jou thuis.', 3: 'Ook slijtage, slangdikte en alle startwaarden.' };
  function zetNiveau(n) { niveau = n; $('niv-tekst').textContent = NIVTEKST[n]; document.body.dataset.niveau = n; document.querySelectorAll('[data-niv]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.niv === n)); try { localStorage.setItem('whirlpool-niveau', n); } catch {} }
  // Blokken zijn dicht te vouwen, zodat de pagina op een telefoon kort blijft
  document.querySelectorAll('[data-vouw]').forEach(s => { const d = document.createElement('details'), k = document.createElement('summary'); d.className = 'vouw'; k.append(s.querySelector('h2')); d.append(k, ...s.childNodes); s.append(d); d.open = innerWidth >= 900; d.addEventListener('toggle', () => { if (d.open) teken(true); }); });
  const naar = id => { const d = $(id).querySelector('.vouw'); if (d) d.open = true; setTimeout(() => { const y = $(id).getBoundingClientRect().top + scrollY - document.querySelector('.meters').offsetHeight - 10; scrollTo(0, y); }, 80); };
  const toonBlok = id => { document.querySelectorAll('.toon').forEach(e => e.classList.remove('toon')); if (id) $(id).classList.add('toon'); };
  document.querySelectorAll('[data-niv]').forEach(b => b.addEventListener('click', () => { zetNiveau(+b.dataset.niv); toonBlok(); teken(true); }));

  // ---------- Schuiven ----------
  const SCHUIF = {
    'i-nu': [
      ['kastPh', 'pH op jouw kast', 6.4, 8.4, 0.1, x => g(x, 1)],
      ['kastRx', 'rX (redox) op jouw kast', 300, 850, 1, x => g(x) + ' mV'],
      ['kastT', 'Watertemperatuur op jouw kast', 10, 41, 0.5, x => g(x, 1) + ' °C']],
    'i-set': [
      ['phSet', 'pH-instelling', 6.8, 8, 0.1, x => g(x, 1)],
      ['redoxSet', 'rX-instelling', 450, 800, 5, x => g(x) + ' mV']],
    'i-rpm': [['rpm', 'Toerental op deze snelheid', 600, 3450, 50, x => g(x) + ' rpm']],
    'i-kast': [
      ['filterUren', 'Filtratietijd', 4, 24, 1, x => x === 24 ? 'continu' : `${x} uur per dag`]],
    'i-vat': [['vatTemp', 'Temperatuur waar het vat staat', 5, 35, 1, x => x + ' °C']],
    'i-warm': [['tempSet', 'Gewenste temperatuur', 25, 40, 1, x => x + ' °C']],
    'i-start': [
      ['startCl', 'Vrij chloor', 0, 6, 0.1, x => g(x, 1) + ' ppm'],
      ['startPh', 'pH', 6.4, 8.4, 0.1, x => g(x, 1)],
      ['startTA', 'Alkaliteit (TA)', 0, 200, 5, x => g(x) + ' ppm'],
      ['startRedox', 'Redox op de kast', 300, 850, 5, x => g(x) + ' mV']],
    'i-meer': [
      ['volume', 'Inhoud van de whirlpool', 0.6, 5, 0.1, x => g(x * 1000) + ' liter'],
      ['kraanTA', 'Alkaliteit van het kraanwater', 20, 200, 5, x => g(x) + ' ppm']]
  };
  const berekend = () => Math.round(M.redoxVan(w.s.startCl, w.s.startPh));
  const waarde = k => k === 'rpm' ? M.toeren(w.s) : k === 'kastT' ? (w.s.startT ?? w.s.tempSet) : k === 'kastPh' ? w.s.startPh : k === 'kastRx' ? (w.s.startRedox ?? berekend()) : k === 'startRedox' && w.s[k] == null ? berekend() : w.s[k];
  const schuiven = {};
  for (const [plek, lijst] of Object.entries(SCHUIF)) for (const [k, naam, min, max, stap, toon] of lijst) {
    const d = document.createElement('div'); d.className = 'regel';
    d.innerHTML = `<label for="s-${k}">${naam}</label><output for="s-${k}"></output><input type="range" id="s-${k}" min="${min}" max="${max}" step="${stap}">`;
    $(plek).append(d);
    const inp = d.querySelector('input'), uit = d.querySelector('output');
    schuiven[k] = () => { const x = waarde(k), t = toon(x) + (k === 'startRedox' && w.s[k] == null ? ', berekend' : ''); inp.value = x; uit.textContent = t; inp.setAttribute('aria-valuetext', t); };
    inp.addEventListener('input', () => {
      if (k === 'rpm') { w.s.rpm[w.s.snelheid - 1] = +inp.value; meld(`Snelheid ${w.s.snelheid} van de filterpomp is nu ${g(+inp.value)} rpm. Minder toeren betekent minder doorstroming.`); ververs(); return teken(true); }
      if (k === 'kastT') { w.s.startT = +inp.value; M.zetStart(w); meld(`De simulator begint opnieuw met water van ${g(+inp.value, 1)} °C.`); ververs(); return teken(true); }
      if (k === 'kastPh' || k === 'kastRx') { // wat de kast nu laat zien: reken terug hoeveel chloor daarbij past
        const mv = k === 'kastRx' ? +inp.value : waarde('kastRx'); if (k === 'kastPh') w.s.startPh = +inp.value;
        w.s.startCl = M.chloorUit(mv, w.s.startPh); w.s.startRedox = mv; M.zetStart(w);
        meld(`De simulator begint opnieuw met pH ${g(w.s.startPh, 1)} en redox ${g(mv)} mV. Daar hoort ongeveer ${g(w.s.startCl, 1)} ppm vrij chloor bij.`); ververs(); return teken(true);
      }
      w.s[k] = +inp.value; if (k === 'phSet') w.phOud = null; if (k === 'startCl' || k === 'startPh') w.s.startRedox = null;
      if (k.startsWith('start')) {
        M.zetStart(w);
        meld(k === 'startRedox' ? startRedoxTekst() : `Het water begint opnieuw met de nieuwe startwaarde: ${naam.toLowerCase().replace('ph', 'pH').replace('(ta)', '(TA)')} ${toon(w.s[k])}.`);
      } else meld(INSTEL[k] ? INSTEL[k](w.s[k]) : `${naam} staat nu op ${toon(w.s[k])}.`);
      ververs(); teken(true);
    });
  }
  function startRedoxTekst() {
    const v = w.s.startRedox - Math.round(M.redoxVan(w.s.startCl, w.s.startPh));
    return Math.abs(v) < 10 ? 'Deze redox past bij het chloor en de pH.' : `Bij dit chloor en deze pH hoort ongeveer ${g(berekend())} mV. De kast wijst ${g(Math.abs(v))} mV ${v < 0 ? 'lager' : 'hoger'} aan, bijvoorbeeld door een vuile of oude sensor. Die afwijking blijft in de simulatie.`;
  }
  const INSTEL = {
    redoxSet: x => `De Aqua Easy stuurt nu naar een redox van ${g(x)} mV. ${x >= 760 ? 'Dat vraagt veel chloor.' : x < 650 ? 'Dat is laag. Er blijft dan weinig vrij chloor in het water.' : ''}`,
    phSet: x => `De Aqua Easy stuurt nu naar pH ${g(x, 1)}. ${x > 7.4 ? 'Bij een hogere pH werkt chloor minder goed en blijft de redox lager.' : ''}`,
    filterUren: x => x === 24 ? 'De filtratie draait nu continu. De kast kan altijd meten en doseren.' : `De filtratie draait ${x} uur per dag, vanaf 8 uur ’s ochtends. Daarbuiten meet en doseert de kast niet.`,
    vatTemp: x => `Het chloorvat staat nu op ${x} °C. ${x >= 25 ? 'Op zo’n warme plek wordt chloor snel zwakker.' : x <= 15 ? 'Koel bewaard blijft chloor langer sterk.' : ''}`,
    tempSet: x => `De gewenste temperatuur is nu ${x} °C. ${x >= 38 ? 'In warmer water is chloor sneller verbruikt.' : ''}`
  };
  function ververs() {
    Object.values(schuiven).forEach(f => f());
    $('wisselaar').checked = w.s.wisselaar; document.querySelectorAll('[data-pomp]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.pomp === w.s.snelheid));
    $('ta-klein').textContent = `Of vloeibare Alkali-up, ongeveer +${Math.round(M.taGram(w) / w.s.volume / 1.5)} ppm`;
    $('ph-pauze').textContent = w.phOud == null ? 'pH-instelling tijdelijk op 8' : `pH-instelling terug naar ${g(w.phOud, 1)}`;
    vat(); $('spoel-klein').textContent = `${Math.round(w.s.volume * 1000 * M.A.spoelDeel)} liter naar het riool`;
    $('kraan-klein').textContent = `${Math.round(w.s.volume * 100)} liter met de slang`;
  }

  // ---------- Knoppen ----------
  const meld = t => { $('laatst').textContent = t; kopT = 0; };
  const ACTIE = {
    ta: r => `TA+ toegevoegd, goed voor ongeveer ${Math.round(r.mg)} ppm. ${w.s.phSet >= 7.9 ? 'De pH-instelling staat hoog, dus de zuurpomp houdt zich in.' : 'Let op de pH op de kast en op de zuurpomp.'}`,
    spoel: r => `Terugspoelen gestart. Er gaat ongeveer ${r.l} liter naar het riool. Daarna vult de automatische bijvulling vanzelf bij.`,
    kraan: r => `Er loopt ${r.l} liter vers kraanwater bij met de slang. De automatische bijvulling hoeft dan niet te vullen.`,
    baders: r => `${r.n} mensen in de whirlpool, met een half uur bubbels.`
  };
  const NIET = { spoel: 'Terugspoelen kan nu niet. Wacht tot het water weer op niveau is.', kraan: 'Er loopt al water bij.' };
  document.querySelectorAll('[data-actie]').forEach(b => b.addEventListener('click', () => {
    const a = b.dataset.actie, r = M.acties[a](w);
    meld(r ? ACTIE[a](r) + (a === 'ta' && w.wachtTA * 50 > 25 ? ' Rustig aan: laat het water eerst rondgaan voordat er meer bij gaat.' : '') : NIET[a]); if (r && !snel) zetSnel(5); teken(true);
  }));
  const spring = (u, t) => () => { M.vooruit(w, u * 60); meld(`${t} later.${niveau > 1 ? ' De grafiek laat zien wat er in die tijd gebeurde.' : ''}`); teken(true); };
  // Na een druk op een knop staat de uitleg soms net buiten beeld: schuif hem terug in beeld
  const zieUitleg = () => { if (innerWidth >= 900) return; const m = document.querySelector('.meters').getBoundingClientRect().bottom, y = document.querySelector('.uitleg').getBoundingClientRect().top; if (y < m - 4) scrollBy({ top: y - m - 10, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  document.querySelector('.acties').addEventListener('click', e => { const b = e.target.closest('button'); if (b && b.id !== 'eigen-in') zieUitleg(); });
  $('eigen-in').addEventListener('click', () => { if (niveau < 2) { zetNiveau(2); toonBlok(); teken(true); } naar('eigen'); });
  $('zes').addEventListener('click', spring(6, '6 uur')); $('dag').addEventListener('click', spring(24, '1 dag'));
  $('reset').addEventListener('click', () => { w = M.nieuw(); lijn = 'Cl'; toonBlok(); $('kr-tekst').textContent = ''; zetSnel(1); ververs(); meld('Alles staat weer op de startwaarde.'); teken(true); });
  $('ph-pauze').addEventListener('click', () => {
    if (w.phOud == null) { w.phOud = w.s.phSet >= 7.9 ? M.KLANT.phSet : w.s.phSet; w.s.phSet = 8; meld('De pH-instelling staat tijdelijk op 8. De zuurpomp reageert nu bijna niet op de TA+. Zet hem 5 tot 8 uur na het toevoegen weer terug.'); }
    else { w.s.phSet = w.phOud; w.phOud = null; meld(`De pH-instelling staat weer op ${g(w.s.phSet, 1)}. De zuurpomp doet weer gewoon mee.`); }
    ververs(); teken(true);
  });
  document.querySelectorAll('[data-pomp]').forEach(b => b.addEventListener('click', () => { w.s.snelheid = +b.dataset.pomp; ververs(); meld(`De filterpomp draait nu op snelheid ${w.s.snelheid}, ${g(M.toeren(w.s))} rpm. ${w.s.snelheid === 1 ? 'Het water mengt langzamer, en de meting reageert later.' : w.s.snelheid === 3 ? 'Het water mengt sneller, en de meting reageert eerder.' : ''}`); teken(true); }));
  $('redox-auto').addEventListener('click', () => { w.s.startRedox = null; M.zetStart(w); ververs(); meld('De startredox is weer berekend uit chloor en pH.'); teken(true); });
  $('wisselaar').addEventListener('change', e => { w.s.wisselaar = e.target.checked; Object.assign(w.s.kr, w.s.wisselaar ? { wIn: 1, wUit: 1, wBy: 0.5 } : { wIn: 0, wUit: 0, wBy: 1 }); meld(w.s.wisselaar ? 'De kranen naar de wisselaar zijn open. Het water loopt erdoor en wordt verwarmd.' : 'De wisselaar is afgesloten. Het water loopt er via de bypass langs en koelt langzaam af.'); teken(true); });
  function zetSnel(x) { snel = x; document.querySelectorAll('[data-snel]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.snel === x)); }
  document.querySelectorAll('[data-snel]').forEach(b => b.addEventListener('click', () => { zetSnel(+b.dataset.snel); teken(true); }));

  // ---------- Chloorvat: hoeveel kracht is er nog? ----------
  const maandTekst = m => { const [j, n] = m.split('-').map(Number); return new Date(j, n - 1, 1).toLocaleDateString('nl-NL', { month: 'long', year: 'numeric' }); };
  const dezeMaand = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; })();
  {
    const nu = new Date(), maanden = Array.from({ length: 36 }, (_, i) => { const d = new Date(nu.getFullYear(), nu.getMonth() - i, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; });
    if (!maanden.includes(M.KLANT.vatDatum)) maanden.push(M.KLANT.vatDatum);
    $('vat-maand').innerHTML = maanden.map(m => `<option value="${m}">${maandTekst(m)}</option>`).join('');
  }
  function zetVat(m) { w.s.vatDatum = m; w.s.vatDagen = M.vatDagen(m); }
  $('vat-maand').addEventListener('change', e => { zetVat(e.target.value); meld(`Het chloorvat is van ${maandTekst(w.s.vatDatum)}. Er is nog ongeveer ${pct(M.kracht(w))} van de kracht over.`); ververs(); teken(true); });
  $('vat-nieuw').addEventListener('click', () => { zetVat(dezeMaand); w.s.vatDagen = 0; meld('Er staat een vers chloorvat. Elke slag van de pomp geeft weer de volle hoeveelheid chloor.'); ververs(); teken(true); });
  function vat() {
    const s = w.s, d = s.vatDagen, k = M.krachtNa(d, s.vatTemp), gl = Math.round(M.A.chloorGL * k / 5) * 5; $('vat-maand').value = s.vatDatum;
    $('vat-kop').innerHTML = `<b>${pct(k)}</b> van de kracht is over`;
    const extra = 1 / k, laag = M.krachtNa(d, s.vatTemp + 5), hoog = M.krachtNa(d, s.vatTemp - 5);
    $('vat-tekst').textContent = d < 20 ? `Een vers vat bevat ongeveer ${M.A.chloorGL} gram chloor per liter.`
      : `Het vat is ongeveer ${Math.round(d / 30.4)} ${Math.round(d / 30.4) === 1 ? 'maand' : 'maanden'} oud. Er zit nog ongeveer ${gl} gram chloor per liter in, tegen ${M.A.chloorGL} gram toen het vers was. De pomp moet ${g(extra, 1)} keer zo lang draaien voor hetzelfde resultaat. Stond het vat 5 graden koeler of warmer, dan is er ${pct(hoog)} of ${pct(laag)} over.`;
    const B = 320, H = 150, L = 40, R = 12, T = 12, O = 24, mx = Math.max(360, Math.ceil(d / 180) * 180), X = q => L + q / mx * (B - L - R), Y = v => T + (1 - v) * (H - T - O);
    let h = ''; for (const v of [0, .5, 1]) h += `<path d="M${L} ${Y(v)}H${B - R}" class="rooster"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${v * 100}%</text>`;
    for (let q = 0; q <= mx; q += mx / 4) h += `<text x="${X(q)}" y="${H - 6}" text-anchor="${q ? q >= mx ? 'end' : 'middle' : 'start'}">${q ? Math.round(q / 30) + (q >= mx ? ' mnd' : '') : 'vers'}</text>`;
    h += `<path d="M${Array.from({ length: 41 }, (_, i) => X(i * mx / 40).toFixed(1) + ' ' + Y(M.krachtNa(i * mx / 40, s.vatTemp)).toFixed(1)).join('L')}" fill="none" stroke="#a8431f" stroke-width="2"/><circle cx="${X(d)}" cy="${Y(k)}" r="5" fill="#a8431f" stroke="#fff" stroke-width="2"/><text x="${X(d) + (d > mx * .75 ? -8 : 8)}" y="${Y(k) - 9}" text-anchor="${d > mx * .75 ? 'end' : 'start'}" class="doelt">nu ${pct(k)}</text>`;
    $('vat-graf').innerHTML = `<svg viewBox="0 0 ${B} ${H}" role="img" aria-label="Kracht van het chloor per maand bij ${s.vatTemp} graden: nu ${pct(k)}">${h}</svg>`;
  }

  // De zware tekeningen bestaan pas vanaf Geavanceerd, of als een voorbeeld ze nodig heeft
  let gebouwd = false;
  const complex = () => niveau > 1 || !!document.querySelector('.toon');
  function opbouwen() { if (gebouwd) return; gebouwd = true; $('kranen-svg').innerHTML = Kranen.svg; $('detail').innerHTML = Detail.svg; }

  // ---------- Schema ----------
  const vatTek = (x, dop, naam) => `<rect x="${x - 25}" y="26" width="50" height="44" rx="5" fill="#2f74b5"/><rect x="${x - 8}" y="18" width="16" height="9" rx="2" fill="${dop}"/><text x="${x}" y="53" class="wit">${naam}</text>`;
  const pompje = (id, x, kleur) => `<g id="${id}" class="stenner"><path d="M${x} 70V94M${x} 128V145" class="slang" stroke="${kleur}"/><rect x="${x - 20}" y="92" width="40" height="38" rx="5" fill="#20262b"/><circle cx="${x}" cy="111" r="14" fill="#5b8fc9"/><g class="rol"><circle cx="${x}" cy="111" r="10" fill="none" stroke="#e8f1f8" stroke-width="3" stroke-dasharray="11 10"/></g><g class="ventiel">${Detail.klein(x)}</g><circle class="druppel" cx="${x + 9}" cy="180" r="4" fill="${kleur}"/></g>`;
  $('schema').innerHTML = `<svg viewBox="0 0 400 408" role="img" aria-label="Schema van de whirlpool: pomp, filter, warmtewisselaar met bypass, dosering van chloor en zuur, Aqua Easy en automatische bijvulling">
  <path d="M36 330V178H372V330" class="buis"/><path d="M36 330V178H372V330" class="stroom" id="stroom"/>
  <path d="M122 122V136M136 122V136" class="kabel"/><rect x="110" y="142" width="38" height="24" rx="4" class="zelia"/><path d="M114 166V178M144 166V178" class="slangetje"/><rect x="119" y="134" width="6" height="22" rx="2" fill="#2f74b5"/><rect x="133" y="134" width="6" height="22" rx="2" fill="#edbd2b"/><text x="153" y="162">Meetpotje</text>
  <rect x="104" y="18" width="128" height="104" rx="8" fill="#1c63a8"/><rect x="113" y="42" width="110" height="68" rx="4" fill="#0c2430"/><text x="168" y="35" class="wit">Aqua Easy</text>
  <text x="121" y="70" class="lcd klein">Redox</text><text x="215" y="70" class="lcd" text-anchor="end" id="k-mv"></text><text x="121" y="98" class="lcd klein">pH</text><text x="215" y="98" class="lcd" text-anchor="end" id="k-ph"></text>
  ${vatTek(276, '#c8352b', 'Chloor')}${vatTek(334, '#15191c', 'Zuur')}${pompje('p-cl', 276, '#c8352b')}${pompje('p-zuur', 334, '#1b3f86')}
  <g class="snelh"><text x="250" y="134" text-anchor="end" id="k-wiel1"></text><text x="250" y="146" text-anchor="end" id="k-wiel"></text><text x="398" y="137" text-anchor="end" id="k-wielz1"></text><text x="398" y="150" text-anchor="end" id="k-wielz"></text></g>
  <g id="pomp"><circle cx="36" cy="262" r="21" fill="#20262b"/><g class="rol"><path d="M36 249v26M23 262h26" stroke="#9fd6e4" stroke-width="4" stroke-linecap="round"/></g></g><text x="64" y="266">Pomp</text>
  <rect x="58" y="140" width="46" height="70" rx="20" fill="#31566b"/><text x="81" y="180" class="wit">Filter</text>
  <path d="M152 178V222H238V178" class="buis dun"/><path d="M152 178V222H238V178" class="stroom warm" id="warm"/><rect x="162" y="204" width="66" height="36" rx="4" id="wis"/><text x="195" y="227" class="wit" id="k-temp"></text><text x="195" y="257" text-anchor="middle">Warmtewisselaar</text>
  <g class="kraan" id="kr1"><circle cx="152" cy="194" r="7"/><path/></g><g class="kraan" id="kr2"><circle cx="238" cy="194" r="7"/><path/></g><g class="kraan" id="kr3"><circle cx="195" cy="178" r="7"/><path/></g>
  <path d="M340 270H372" class="buis dun koper"/><path d="M340 270H372" class="stroom" id="vul"/>
  <rect x="262" y="236" width="82" height="62" rx="5" fill="#8d989d"/><text x="303" y="254" class="wit">Bijvullen</text>
  <g id="leds">${['hoog', 'normaal', 'vult', 'laag'].map((n, i) => `<circle cx="${277 + i * 17}" cy="268" r="5" data-led="${n}"/>`).join('')}</g><text x="303" y="289" class="wit klein" id="k-eels"></text>
  <path d="M14 318H386L372 388Q370 398 360 398H40Q30 398 28 388Z" fill="#d7e1e2"/><clipPath id="kuip"><path d="M20 322H380L367 386Q365 393 358 393H42Q35 393 33 386Z"/></clipPath>
  <g clip-path="url(#kuip)"><rect id="water" x="14" width="372" height="90" fill="#3fa9bd"/><g id="bub">${Array.from({ length: 22 }, (_, i) => `<circle cx="${36 + i * 15.6}" cy="388" r="${2 + i * 7 % 4}" style="animation-delay:-${i * 0.37 % 2}s"/>`).join('')}</g></g>
  <g id="mensen">${Array.from({ length: 6 }, (_, i) => `<g transform="translate(${70 + i * 52} 330)"><circle r="9" cy="-6" fill="#a9714b"/><path d="M-14 22Q-12 5 0 5T14 22Z" fill="#a9714b"/></g>`).join('')}</g><text x="200" y="376" class="wit groot" id="k-kuip"></text></svg>`;
  const kl = (id, c, aan) => $(id).classList.toggle(c, !!aan), zet = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
  // Stand van een pomp: zonder wieltje altijd vol vermogen
  const STANDK = { Cl: 'wiel', Zuur: 'wielStandZuur' }, MAAT = ['dun', 'middel', 'dik'];
  const stand = l => w.s['wiel' + l] ? w.s[STANDK[l]] : 10, snelTekst = l => w.s['wiel' + l] ? `snelheid: stand ${stand(l)} van 10` : 'vaste snelheid', mlNu = l => M['ml' + l](w.s);
  function schema(k) {
    kl('stroom', 'aan', k.flow); kl('pomp', 'aan', k.flow); kl('p-cl', 'aan', k.clPomp); kl('p-zuur', 'aan', k.zuurPomp);
    [['p-cl', k.doorCl, w.s.injCl], ['p-zuur', k.doorZuur, w.s.injZuur]].forEach(([id, f, inj]) => { kl(id, 'slecht', f < 0.9); kl(id, 'dicht', f < 0.1); kl(id, 'vuil', inj > 0); });
    if (complex()) { opbouwen(); detail(k); kranen(k); }
    $('p-cl').style.setProperty('--draai', (2.6 - stand('Cl') * 0.2) + 's'); $('p-zuur').style.setProperty('--draai', (2.6 - stand('Zuur') * 0.2) + 's'); kl('vul', 'aan', k.vult); kl('warm', 'aan', k.flow && w.s.wisselaar);
    $('wis').setAttribute('fill', w.s.wisselaar ? '#b3541e' : '#7b868b');
    [['kr1', { 1: 'v', 0.5: 'schuin', 0: 'h' }[w.s.kr.wIn]], ['kr2', { 1: 'v', 0.5: 'schuin', 0: 'h' }[w.s.kr.wUit]], ['kr3', { 1: 'h', 0.5: 'schuin', 0: 'v' }[w.s.kr.wBy]]].forEach(([id, r]) => {
      const c = $(id).querySelector('circle'), x = +c.getAttribute('cx'), y = +c.getAttribute('cy');
      $(id).querySelector('path').setAttribute('d', r === 'v' ? `M${x} ${y - 11}V${y + 11}` : r === 'h' ? `M${x - 11} ${y}H${x + 11}` : `M${x - 8} ${y - 8}L${x + 8} ${y + 8}`);
    });
    kl('k-ph', 'alarm', k.mengt && k.piek > 0.2); zet('k-mv', g(k.mRedox)); zet('k-ph', g(k.mPh, 2)); [['Cl', 'k-wiel'], ['Zuur', 'k-wielz']].forEach(([l, id]) => { const a = w.s['wiel' + l]; zet(id + '1', a ? 'snelheid:' : 'vaste'); zet(id, a ? (l === 'Cl' ? `stand ${stand(l)} van 10` : `${stand(l)} van 10`) : 'snelheid'); }); zet('k-temp', w.s.wisselaar ? 'Aan' : 'Uit');
    $('water').setAttribute('y', 326 + (100 - k.niveau) * 1.7); kl('bub', 'aan', k.bubbels);
    zet('k-kuip', `${g(k.T, 1)} °C, niveau ${g(k.niveau)}%`);
    [...$('mensen').children].forEach((e, i) => e.style.display = i < k.baders ? '' : 'none');
    const aan = { hoog: ['hoog'], normaal: ['normaal'], vult: ['vult'], laag: k.vult ? ['vult', 'laag'] : ['laag'] }[k.eels];
    document.querySelectorAll('[data-led]').forEach(e => e.classList.toggle('aan', aan.includes(e.dataset.led)));
    zet('k-eels', k.vult ? 'vult bij' : k.eels === 'hoog' ? 'te hoog' : k.eels === 'laag' ? 'te laag' : 'normaal');
    const st = [
      ['Chloorpomp', k.clPomp ? (k.doorCl < 0.9 ? `Draait, maar er komt weinig chloor door (${pct(k.doorCl)})` : `Doseert in pulsen, ${snelTekst('Cl')}${k.kracht < 0.95 ? `, chloor op ${pct(k.kracht)} kracht` : ''}`) : `Wacht, ${snelTekst('Cl')}`, k.clPomp],
      ['Zuurpomp', k.zuurPomp ? (k.doorZuur < 0.9 ? `Draait, maar er komt weinig zuur door (${pct(k.doorZuur)})` : `Doseert in pulsen, ${snelTekst('Zuur')}`) : `Wacht, ${snelTekst('Zuur')}`, k.zuurPomp],
      ['Warmtewisselaar', !w.s.wisselaar ? 'Uit, water loopt via de bypass' : k.warmt ? 'Aan, verwarmt het water' : 'Aan, water is op temperatuur', w.s.wisselaar],
      ['Automatisch bijvullen', k.vult ? 'Vult vers kraanwater bij' : k.eels === 'hoog' ? 'Niveau te hoog, klep dicht' : k.eels === 'laag' ? 'Niveau te laag' : 'Niveau normaal, klep dicht', k.vult],
      ['Filtratie', k.spoelt ? 'Spoelt terug' : k.flow ? 'Draait' : 'Staat uit', k.flow || k.spoelt]];
    const h = st.map(([n, t, a]) => `<li class="${a ? 'aan' : ''}"><b>${n}</b><span>${t}</span></li>`).join(''); if ($('status').dataset.h !== h) { $('status').dataset.h = h; $('status').innerHTML = h; }
  }

  // ---------- Kranen ----------
  let stroomAan = false;
  function kranen(k) {
    const d = M.drukken(w.s, k.flow || k.dicht); Kranen.teken(w.s.kr, k.flow, d, stroomAan, k.fl1 ? 'Melding FL1' : `pH ${g(k.mPh, 1)}  rX ${g(k.mRedox)}`);
    zet('kr-stroom', k.dicht ? 'Doorstroming: geen' : !k.flow ? 'De filterpomp staat uit' : `Doorstroming: ongeveer ${g(d.m3, 1)} m³ per uur`);
    $('kr-uitleg').hidden = !stroomAan; if (stroomAan) zet('kr-manometer', !k.flow && !k.dicht ? '' : `Een manometer op het filter zou ongeveer ${Kranen.bar(Math.max(0, d.druk.pomp))} aangeven.`);
  }
  $('kr-water').addEventListener('change', e => { stroomAan = e.target.checked; teken(true); });
  const KRAANGEVOLG = k => k.dicht ? 'Er kan nu nergens water door. Doe dit nooit met een draaiende pomp.' : k.fl1 ? 'Er stroomt te weinig water langs de sensoren. De kast geeft FL1 en doseert niet.' : !k.stroom.v ? 'Het water gaat niet meer door de warmtewisselaar en koelt langzaam af.' : k.stroom.v < 0.6 ? 'Er gaat minder water door de warmtewisselaar, dus opwarmen duurt langer.' : k.stroom.z < 0.6 ? 'Er gaat minder water langs de sensoren, dus de meting loopt achter.' : '';
  function draaiKraan(id) {
    const kr = w.s.kr; kr[id] = { 1: 0.5, 0.5: 0, 0: 1 }[kr[id]]; w.s.wisselaar = kr.wIn > 0 && kr.wUit > 0; $('wisselaar').checked = w.s.wisselaar;
    naKraan(id);
  }
  function naKraan(id) {
    const kr = w.s.kr, t = `${Kranen.LIJST[id][0]}: ${Kranen.WOORD[kr[id]]}. ${KRAANGEVOLG(M.kijk(w))}`; meld(t); $('kr-tekst').textContent = t; teken(true);
  }
  const kraanBij = v => v.target.closest('[data-kr]');
  $('kranen-svg').addEventListener('click', v => { const e = kraanBij(v); if (e) draaiKraan(e.dataset.kr); });
  $('kranen-svg').addEventListener('keydown', v => { const e = kraanBij(v); if (e && (v.key === 'Enter' || v.key === ' ')) { v.preventDefault(); draaiKraan(e.dataset.kr); } });
  $('kr-terug').addEventListener('click', () => { Object.assign(w.s.kr, M.KLANT.kr); w.s.wisselaar = true; $('wisselaar').checked = true; meld('Alle kranen staan weer in de beginstand.'); $('kr-tekst').textContent = ''; teken(true); });

  // ---------- Van dichtbij: wringslang en injectieventiel ----------
  const stof = () => lijn === 'Cl' ? 'chloor' : 'zuur';
  function detail(k) {
    const sl = w.s['slang' + lijn], inj = w.s['inj' + lijn], door = k['door' + lijn], aan = lijn === 'Cl' ? k.clPomp : k.zuurPomp;
    const wl = w.s['wiel' + lijn], maat = w.s['maat' + lijn]; $('d-wiel').checked = wl; $('d-stand').hidden = !wl; $('d-draai').value = stand(lijn); zet('d-uit', `stand ${stand(lijn)} (${stand(lijn) * 10}%)`);
    zet('d-ml', `Deze pomp geeft nu ongeveer ${g(mlNu(lijn), mlNu(lijn) < 10 ? 1 : 0)} ml per minuut als hij draait.`); zet('dw-nr', wl ? stand(lijn) : ''); $('dw-pijl').setAttribute('transform', `rotate(${-135 + (stand(lijn) - 1) * 30} 105 200)`);
    const c = `lijn-${lijn} ${wl ? 'wiel' : 'vast'} maat${maat} slang${sl} inj${inj} door${door > 0.9 ? 2 : door > 0.1 ? 1 : 0}${aan ? ' aan' : ''}`; if ($('detail').className !== c) $('detail').className = c;
    document.querySelectorAll('[data-lijn]').forEach(b => b.setAttribute('aria-pressed', b.dataset.lijn === lijn));
    document.querySelectorAll('[data-deel]').forEach(d => [...d.children].forEach((b, i) => b.setAttribute('aria-pressed', w.s[d.dataset.deel + lijn] === i)));
    zet('d-tekst', !sl && !inj ? `De wringslang is rond en veert terug, en de witte tip van het ventiel is schoon. Al het ${stof()} komt in het water.`
      : [sl > 1 ? 'De wringslang is plat en veert niet meer terug. De rollen knijpen er bijna niets doorheen.' : sl ? 'De wringslang is slap geworden en geeft minder per omwenteling.' : '',
         inj > 1 ? 'De tip zit dicht door kalk, en de lange steel is zwart uitgeslagen. De slang naar het ventiel staat strak van de druk.' : inj ? 'Er komt aanslag op de tip en de steel.' : '',
         `Nog ongeveer ${pct(door)} van het ${stof()} komt in het water.`].filter(Boolean).join(' '));
  }
  document.querySelectorAll('[data-lijn]').forEach(b => b.addEventListener('click', () => { lijn = b.dataset.lijn; teken(true); }));
  document.querySelectorAll('[data-deel]').forEach(d => [...d.children].forEach((b, i) => b.addEventListener('click', () => {
    const sleutel = d.dataset.deel + lijn; if (w.s[sleutel] === i) return; w.s[sleutel] = i;
    if (d.dataset.deel === 'maat') { meld(`In de ${stof()}pomp zit nu een ${['dunne', 'middeldikke', 'dikke'][i]} wringslang. De pomp geeft ongeveer ${g(mlNu(lijn), mlNu(lijn) < 10 ? 1 : 0)} ml per minuut. ${i === 2 ? 'In weinig water schieten de waarden dan snel door.' : i === 0 ? 'Bijsturen gaat dan rustiger.' : ''}`); return teken(true); }
    const slang = d.dataset.deel === 'slang', naam = stof();
    meld(!i ? (slang ? `Er zit een nieuwe wringslang in de ${naam}pomp.` : `Het injectieventiel van het ${naam} is weer schoon.`)
      : `${oorzaak(slang ? i : 0, slang ? 0 : i)} Het gaat om de ${naam}pomp. Tik op 6 uur of 1 dag vooruit en kijk naar de ${lijn === 'Cl' ? 'redox' : 'pH'}.`);
    teken(true);
  })));

  const $w = $('d-wiel');
  $w.addEventListener('change', () => { w.s['wiel' + lijn] = $w.checked; meld($w.checked ? `De snelheid van de ${stof()}pomp is nu instelbaar, op stand ${stand(lijn)} van 10.` : `De ${stof()}pomp draait op een vaste snelheid.`); teken(true); });
  $('d-draai').addEventListener('input', e => { w.s[STANDK[lijn]] = +e.target.value; meld(`De snelheid van de ${stof()}pomp staat op stand ${stand(lijn)} van 10. De pomp geeft nu ongeveer ${g(mlNu(lijn), mlNu(lijn) < 10 ? 1 : 0)} ml per minuut. Hoe lang hij draait bepaalt de kast.`); teken(true); });
  $('naar-pompen').addEventListener('click', () => naar('dichtbij'));

  // ---------- Grafieken: pH en redox elk op een eigen schaal ----------
  const UREN = 12, uurTekst = t => { const m = Math.floor(t) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  const GRAF = [
    { id: 'g-ph', n: 'Gemeten pH', k: 'ph', set: 'phSet', d: 2, sd: 1, eh: '', lo: 7.0, hi: 7.8, stap: 0.4, kleur: '#1b3f86' },
    { id: 'g-mv', n: 'Gemeten redox', k: 'mv', set: 'redoxSet', d: 0, sd: 0, eh: ' mV', lo: 480, hi: 600, stap: 60, kleur: '#a8431f' }];
  let wijs = null;
  GRAF.forEach(o => {
    const el = $(o.id); el.innerHTML = `<p><b>${o.n}</b> <span class="tip"></span></p><svg role="img" aria-label="${o.n} over de afgelopen ${UREN} uur"></svg>`; o.svg = el.querySelector('svg'); o.tip = el.querySelector('.tip');
    o.svg.addEventListener('pointermove', e => { const r = o.svg.getBoundingClientRect(); wijs = (e.clientX - r.left - 38) / (r.width - 46); grafieken(); });
    o.svg.addEventListener('pointerleave', () => { wijs = null; grafieken(); });
  });
  function grafieken() {
    const t1 = Math.max(w.t, w.log[0].t + UREN * 60), t0 = t1 - UREN * 60, p = w.log.filter(q => q.t >= t0);
    if (p.length && p[p.length - 1].t < w.t) p.push({ t: w.t, ph: w.mPh, mv: w.mRedox, cl: w.cl, ta: w.alk * 50 });
    if (!p.length) return;
    for (const o of GRAF) {
      const B = Math.max(260, o.svg.clientWidth), H = 140, L = 38, R = 8, T = 8, O = 22, waarden = p.map(q => q[o.k]).concat(w.s[o.set]);
      let lo = o.lo, hi = o.hi; const mn = Math.min(...waarden), mx = Math.max(...waarden);
      while (mn < lo) lo -= o.stap; while (mx > hi) hi += o.stap;
      const st = Math.max(1, Math.ceil((hi - lo) / o.stap / 5 - 1e-9)) * o.stap;
      const X = t => L + (t - t0) / (UREN * 60) * (B - L - R), Y = v => T + (hi - v) / (hi - lo) * (H - T - O);
      let s = '';
      for (let v = lo; v <= hi + 1e-6; v += st) s += `<path d="M${L} ${Y(v)}H${B - R}" class="rooster"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${g(v, o.sd)}</text>`;
      for (let t = Math.ceil(t0 / 180) * 180; t <= t1; t += 180) if (X(t) < B - 16) s += `<text x="${X(t)}" y="${H - 5}" text-anchor="middle">${uurTekst(t)}</text>`;
      const ys = Y(w.s[o.set]); s += `<path d="M${L} ${ys}H${B - R}" class="doel"/>`;
      s += `<path d="M${p.map(q => X(q.t).toFixed(1) + ' ' + Y(q[o.k]).toFixed(1)).join('L')}" fill="none" stroke="${o.kleur}" stroke-width="2" stroke-linejoin="round"/><text x="${L + 6}" y="${ys - 6}" class="doelt">instelling ${g(w.s[o.set], o.sd)}</text>`;
      let q = p[p.length - 1], tip = 'nu ' + g(q[o.k], o.d) + o.eh;
      if (wijs != null) { const t = t0 + wijs * UREN * 60; q = p.reduce((a, b) => Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a); tip = `${uurTekst(q.t)}: ${g(q[o.k], o.d)}${o.eh}, chloor ${g(q.cl, 1)} ppm, TA ${g(q.ta)}`; s += `<path d="M${X(q.t)} ${T}V${H - O}" class="wijs"/>`; }
      s += `<circle cx="${X(q.t)}" cy="${Y(q[o.k])}" r="4.5" fill="${o.kleur}" stroke="#fff" stroke-width="2"/>`;
      o.svg.setAttribute('viewBox', `0 0 ${B} ${H}`); o.svg.innerHTML = s; o.tip.textContent = tip;
    }
    if ($('tabel').closest('details').open) $('tabel').innerHTML = '<tr><th>Tijd</th><th>pH kast</th><th>Redox</th><th>Chloor</th><th>TA</th></tr>' + p.filter((_, i) => i % 12 === 0).reverse().map(q => `<tr><td>${uurTekst(q.t)}</td><td>${g(q.ph, 2)}</td><td>${g(q.mv)} mV</td><td>${g(q.cl, 1)} ppm</td><td>${g(q.ta)} ppm</td></tr>`).join('');
  }

  // ---------- Alles tekenen ----------
  const WOORD = { goed: 'Goed', let: 'Let op', fout: 'Probleem' };
  function teken(meteen) {
    const k = M.kijk(w);
    zet('klok', `Tijd in de simulator: dag ${Math.floor(w.t / 1440) + 1}, ${uurTekst(w.t)}`);
    const v = (id, t, e) => { const h = `${t}<small>${e}</small>`; if ($(id).innerHTML !== h) $(id).innerHTML = h; };
    zet('v-mv', g(k.mRedox)); zet('v-mph', g(k.mPh, 1)); zet('v-temp', g(k.T, 1) + '°'); zet('w-temp', k.warmt ? 'Warmt op' : k.T < w.s.tempSet - 1 ? 'Te koud' : 'Warm genoeg');
    $('veilig').hidden = k.mRedox >= M.GEWOON.rxVeilig;
    zet('norm', `Gewoon voor een whirlpool is een pH van 7,2 tot 7,5 en een redox van 690 tot 750 mV.${w.s.redoxSet < 690 ? ` De rX-instelling van ${g(w.s.redoxSet)} is dus laag. Meet eerst het chloor en overleg met ons voordat je hem op je eigen kast verhoogt.` : ''}`);
    zet('ph-temp', k.T >= 36 ? `Het water is ${g(k.T, 1)} °C. In warm water slaat kalk eerder neer en is chloor sneller verbruikt. Een pH rond 7,2 is dan het beste. Dat is ongeveer gelijk aan ${g(14.4 - M.phDoelBij(7.2, k.T), 1)} bij 25 °C. Dit is een schatting. Overleg met ons voordat je de instelling op je eigen kast verandert, want eerst moet de alkaliteit goed zijn.` : `Het water is ${g(k.T, 1)} °C. ${k.T > 27 ? 'In warm water slaat kalk eerder neer.' : 'De temperatuur heeft nu weinig invloed.'} Omgerekend is pH ${g(M.phDoelBij(w.s.phSet, k.T), 1)} bij deze temperatuur vergelijkbaar met ${g(w.s.phSet, 1)} bij 25 °C. Dit is een schatting. De simulator doseert op de ingestelde ${g(w.s.phSet, 1)}, net als Vistapool laat zien. Overleg voordat je de instelling op je eigen kast verandert.`); zet('z-ph', g(w.s.phSet, 1)); zet('z-mv', g(w.s.redoxSet));
    [['b-ph', k.mPh / w.s.phSet], ['b-mv', k.mRedox / w.s.redoxSet]].forEach(([id, f]) => $(id).setAttribute('stroke-dasharray', `${Math.max(0, Math.min(1, f)) * 100} 200`)); v('v-ph', g(k.ph, 2), ''); v('v-cl', g(k.cl, 1), 'ppm'); v('v-ta', g(k.ta), 'ppm');
    [['w-ph', k.fl1 ? 'Melding FL1' : M.oordeel(k.mPh, M.GEWOON.ph, 0.05, 0.4)], ['w-mv', k.fl1 ? 'Melding FL1' : M.oordeel(k.mRedox, M.GEWOON.rx, 10, 100)]].forEach(([id, t]) => { zet(id, t); $(id).dataset.st = t; });
    schema(k); if (complex()) grafieken();
    const nuT = performance.now(), snelWissel = k.spoelt || k.vult;
    if (meteen || nuT - kopT > (snelWissel ? 600 : niveau === 1 ? 900 : 2500)) { // niet flikkeren: tekst blijft even staan
      const u = (niveau === 1 ? simpel : nu)(k, w.s), h = u.kop + u.t.join();
      if (h !== kopNu) { kopNu = h; kopT = nuT; $('u-kop').textContent = u.kop; $('u-tekst').innerHTML = u.t.map(x => `<p>${x}</p>`).join(''); }
      const c = keten(k, w.s).map(x => `<li class="${x.st}"><span class="merk">${WOORD[x.st]}</span><b>${x.n}: ${x.kort.toLowerCase()}</b><span>${x.t}</span></li>`).join('');
      if ($('keten').dataset.h !== c) { $('keten').dataset.h = c; $('keten').innerHTML = c; }
    }
  }
  function lus(t) {
    if ($('scherm-simulator').hidden) { loopt = false; return; }
    const d = Math.min(0.1, (t - vorig) / 1000 || 0); vorig = t;
    if (snel) { rest += d * snel; const n = Math.floor(rest * 6) / 6; if (n > 0) { M.vooruit(w, n); rest -= n; } }
    document.body.classList.toggle('pauze', !snel);
    if (snel && t - tekenT > 120) { tekenT = t; teken(false); }
    requestAnimationFrame(lus);
  }
  let rest = 0, loopt = false;
  // Voorbeelden vanuit de storingshulp: elk begint schoon en laat één oorzaak zien
  const BASIS = { startTA: 110, startPh: 7.4, vatDatum: dezeMaand };
  const VOORBEELD = {
    vat: [{}, 0, 'Het chloorvat is al een tijd oud. Vul hieronder de productiedatum in en kijk hoeveel kracht er over is.', 'vat'],
    ph: [{ ...BASIS, startCl: .5, startPh: 8, injZuur: 2 }, 0, 'De pH is te hoog en er komt bijna geen zuur in het water. Kijk hoe de redox laag blijft, ook al is er chloor.'],
    ta: [{ startTA: 25, startPh: 7.4, startCl: .3, vatDatum: dezeMaand }, 6, 'De alkaliteit is te laag. Kijk hoe pH en redox op en neer springen, en voeg dan TA+ toe.'],
    slang: [{ ...BASIS, startCl: .5, slangCl: 2 }, 3, 'De wringslang van de chloorpomp is plat. Er is net gebaad, en de pomp krijgt de redox daarna niet meer omhoog.', 'dichtbij'],
    ventiel: [{ ...BASIS, startCl: .5, injCl: 2 }, 3, 'De tip van het injectieventiel zit dicht. Er is net gebaad, en de pomp krijgt de redox daarna niet meer omhoog.', 'dichtbij'],
    zuur: [{ ...BASIS, startPh: 7.9, startCl: .5, injZuur: 2 }, 0, 'Het injectieventiel van het zuur zit dicht. De zuurpomp draait, maar de pH daalt bijna niet.', 'dichtbij'],
    tapiek: [{ startTA: 60, startPh: 7.4, startCl: .4, vatDatum: dezeMaand }, .25, 'Er is net TA+ toegevoegd. De kast meet een te hoge pH en doseert zuur, terwijl de pH in het water veel lager is.'],
    baders: [{ ...BASIS, startCl: .5 }, 0, 'Er zitten 4 mensen in de whirlpool. Kijk hoe de redox zakt en daarna weer stijgt.'],
    fl1: [{ ...BASIS, startCl: .5, kr: { zIn: 0 } }, 0, 'De ingang van het meetpotje staat dicht. Daardoor stroomt er geen water langs de sensoren. Tik op de dichte kraan om hem te openen.', 'kranen'],
    sensor: [{ ...BASIS, startCl: 1, startRedox: 500 }, 0, 'Er zit genoeg chloor in het water, maar de sensor wijst te laag aan. De chloorpomp gaat daardoor te veel doseren.']
  };
  // Tik op de tekening: open het 3D-model bij het onderdeel dat het dichtst bij je vinger zit
  const PLEK3D = { kast: [168, 70], vatcl: [276, 45], vatzuur: [334, 45], poscl: [276, 111], poszuur: [334, 111], injcl: [276, 165], injzuur: [334, 165], meet: [129, 154], filter: [81, 175], pomp: [36, 262], wissel: [195, 215], vul: [303, 267] };
  $('schema').addEventListener('click', e => { const s = $('schema').querySelector('svg'), b = s.getBoundingClientRect(), x = (e.clientX - b.left) / b.width * 400, y = (e.clientY - b.top) / b.height * 408; let best = null, a = 46; for (const n in PLEK3D) { const q = Math.hypot(PLEK3D[n][0] - x, PLEK3D[n][1] - y); if (q < a) { a = q; best = n; } } window.DOEL3D = best; location.hash = '3d'; });
  window.Sim = {
    // Voor het 3D-model: de stand van nu, en een kraan zetten
    drie() { const k = M.kijk(w); return { k, d: M.drukken(w.s, k.flow || k.dicht), kr: w.s.kr, gevolg: KRAANGEVOLG(k) }; },
    kraan(id, v) { const kr = w.s.kr; if (!(id in kr)) return; kr[id] = v; w.s.wisselaar = kr.wIn > 0 && kr.wUit > 0; $('wisselaar').checked = w.s.wisselaar; naKraan(id); },
    toon() { if (!loopt) { loopt = true; vorig = 0; requestAnimationFrame(lus); } teken(true); },
    voorbeeld(n) {
      const [inst, uren, tekst, plek] = VOORBEELD[n]; w = M.nieuw(inst); lijn = n === 'zuur' ? 'Zuur' : 'Cl'; if (n === 'tapiek') M.acties.ta(w); if (['baders', 'slang', 'ventiel'].includes(n)) { M.acties.baders(w); M.acties.baders(w); }
      if (uren) M.vooruit(w, uren * 60); zetSnel(5); ververs(); meld(`Voorbeeld: ${tekst} Met Opnieuw beginnen ga je terug naar jouw eigen waarden.`); toonBlok(plek); if (plek) naar(plek);
    }
  };
  window.addEventListener('resize', () => teken(true));
  $('tabel').closest('details').addEventListener('toggle', grafieken);
  zetNiveau(niveau); zetSnel(1); ververs(); meld('De simulator start met de waarden uit Vistapool. Druk op een knop en kijk wat er verandert.'); teken(true);
})();

/* Storingshulp: "Twijfels over redox of pH?". Alleen teksten en keuzes, geen rekenwerk. */
(function () {
  'use strict';
  // Hier jullie telefoonnummer of e-mailadres invullen, bijvoorbeeld: 'Bel 010 - 123 45 67'
  const CONTACT = '';

  // Meldingen op de kast. k = de letters op het scherm, u = betekenis in het kort
  const MELDING = [
    { k: 'FL1', u: 'Te weinig stroming', n: 'De kast ziet te weinig water langskomen',
      w: ['De filterpomp staat uit. Buiten de filtertijden is deze melding normaal.', 'Een kraan staat dicht of half dicht, bijvoorbeeld bij het meetpotje.', 'Het water in de whirlpool staat te laag, of een filter of korfje zit vol.', 'De stromingsmelder zelf hapert.'],
      z: ['Kijk of de filterpomp draait. De filtertijden staan op de kast en in Vistapool.', 'Kijk of het water hoog genoeg staat en of er geen vuil voor de afvoer ligt.', 'Vergelijk de kranen met een oude foto. Staan ze allemaal hetzelfde?', 'Draait alles gewoon? Wacht een paar minuten. Bij genoeg stroming gaat de melding vanzelf weg.'],
      h: ['Weet je zeker dat er een kraan dicht staat die open hoort? Zet eerst de filterpomp uit, open de kraan rustig en zet de pomp weer aan.'],
      b: ['De pomp draait en de kranen staan goed, maar FL1 blijft staan.', 'De pomp maakt een vreemd geluid, ruikt verbrand of lekt. Zet hem uit als je droog bij de schakelaar kunt.', 'Je weet niet zeker hoe een kraan hoort te staan.'], s: 'fl1' },
    { k: 'FL2', u: 'Tweede stromingsmelding', n: 'De tweede stromingsmelder ziet te weinig water',
      w: ['Dit is een aparte melder naast FL1. Waar hij zit verschilt per kast. Vaak hoort hij bij een extra meting.', 'Er staat een kraantje van die meting dicht, of er zit vuil in de dunne leiding of het meetpotje.'],
      z: ['Loop eerst dezelfde punten na als bij FL1: draait de pomp, staat het water hoog genoeg en staan de kranen goed?', 'Kijk of er ook FL1 staat. Begin dan bij FL1.', 'Laat het meetpotje en de dunne slangen dicht.'],
      b: ['FL2 blijft staan terwijl de pomp draait en FL1 weg is.', 'FL2 komt steeds terug. Stuur een foto van het scherm mee.'] },
    { d: 'vat', k: 'TNK', u: 'Vat leeg', n: 'De kast denkt dat een vat met chloor of zuur leeg is',
      w: ['Het vat is leeg of bijna leeg.', 'Het vat is nog vol, maar het vlottertje onderaan de zuigbuis blijft hangen of het kabeltje is kapot.'],
      z: ['Kijk van buiten hoeveel er nog in het chloorvat en het zuurvat zit. Een zaklamp achter het vat helpt. Laat de dop erop.', 'Kijk of het kabeltje van de zuigbuis er heel uitziet. Raak niets aan dat nat is of lekt.'],
      h: ['Wissel een leeg vat alleen als je de uitleg hebt gehad. Draag handschoenen en een veiligheidsbril, en giet nooit chloor en zuur bij elkaar.'],
      b: ['Er is een vat leeg en je hebt geen nieuw vat, of je hebt dat nog nooit zelf gewisseld.', 'Er zit nog genoeg in beide vaten, maar TNK blijft staan.'] },
    { d: 'meten', k: 'AL3', u: 'Te lang gedoseerd', n: 'De kast heeft lang gedoseerd, maar de pH of redox komt niet op de instelling',
      t: 'De kast is gestopt met doseren. Zo komt er niet te veel chloor of zuur in het water.',
      w: ['Het chloor is oud of het vat is leeg.', 'De wringslang in de doseerpomp is plat of het injectieventiel zit dicht.', 'De sensor meet niet goed meer.'],
      z: ['Kijk of er nog genoeg in de vaten zit en hoe oud het chloor is.', 'Meet de pH en het chloor met een teststrip. Wijkt dat sterk af van de kast? Reset dan niet, maar neem contact op.'],
      h: ['Is de oorzaak gevonden en opgelost, bijvoorbeeld een leeg vat? Reset dan één keer op de kast zelf: houd de terugknop ingedrukt, of op een aanraakscherm de melding AL3. In Vistapool kan dat niet.', 'Kijk daarna een paar uur of de pH en de redox de goede kant op gaan.'],
      b: ['AL3 komt na één keer resetten terug.', 'Je vindt geen oorzaak. Blijf dan niet resetten, want er kan te veel chloor of zuur in het water komen.', 'Een doseerpomp draait niet, of er lekt iets.'], s: 'slang' }
  ];

  // n = wat de klant ziet, w = mogelijke oorzaak, z = zelf doen, b = wanneer contact, s = voorbeeld in de simulator
  const PUNTEN = [
    { d: 'vat', n: 'Het chloorvat is leeg of bijna leeg',
      w: ['De pomp zuigt lucht aan in plaats van chloor. De kast merkt dat niet en laat de pomp gewoon draaien.'],
      z: ['Kijk van buiten hoeveel er nog in het vat zit. Een zaklamp achter het vat helpt. Laat de dop erop.'],
      h: ['Vervang het vat alleen als je dat gewend bent en de uitleg hebt gekregen. Draag handschoenen en een veiligheidsbril.'],
      b: ['Je hebt een nieuw vat nodig of je hebt het vat nog nooit zelf gewisseld.', 'Het vat is vol, maar er blijft lucht in de slang zitten.'] },
    { n: 'Het chloorvat is al een paar maanden oud',
      w: ['Vloeibaar chloor wordt vanzelf zwakker, vooral op een warme plek. De pomp geeft dan evenveel vloeistof, maar met minder chloor erin.'],
      z: ['Zoek de productiedatum op het etiket en vul die in bij de simulator. Je ziet dan hoeveel kracht er ongeveer over is.', 'Kijk of het vat in de zon of op een warme plek staat. Verplaats het niet zelf, maar geef het aan ons door.'],
      b: ['Het chloor heeft volgens de berekening nog ongeveer de helft van zijn kracht of minder. Vraag dan om een vers vat.'], s: 'vat' },
    { n: 'De pH is hoger dan de instelling',
      w: ['Bij een hoge pH werkt chloor minder goed. De redox blijft dan laag, ook als er genoeg chloor in het water zit.', 'Het zuurvat kan leeg zijn, of het zuur komt niet in het water.'],
      z: ['Kijk of er nog zuur in het vat zit.', 'Wacht tot de pH weer op de instelling staat en kijk dan opnieuw naar de redox.'],
      b: ['De pH is na een dag nog steeds te hoog, terwijl er genoeg zuur in het vat zit.'], s: 'ph' },
    { d: 'meten', n: 'De pH en de redox springen op en neer',
      w: ['De alkaliteit is waarschijnlijk te laag. De pH heeft dan geen houvast, en de redox springt mee. Op de kast is de alkaliteit niet te zien.'],
      z: ['Meet de alkaliteit met een teststrip of laat het water testen. Tussen 100 en 120 ppm is de pH het rustigst.'],
      h: ['Is de alkaliteit gemeten en te laag? Voeg dan TA+ of Alkali-up toe in kleine beetjes, volgens het etiket. Laat het water daarna 5 tot 8 uur rondgaan.'],
      b: ['Je kunt de alkaliteit niet meten, of het springen gaat door nadat de alkaliteit goed is.'], s: 'ta' },
    { n: 'De chloorpomp draait nooit',
      w: ['De pomp doseert alleen als het filter draait en de redox lager is dan de instelling.', 'De pomp kan ook geen stroom krijgen of defect zijn.'],
      z: ['Kijk of de filterpomp draait en of er een melding op de kast staat.', 'Kijk een kwartier naar de pomp. Hij draait in korte stukjes, dus even stilstaan is normaal.'],
      b: ['De redox is te laag en het filter draait, maar de chloorpomp doet een half uur niets.'] },
    { n: 'De pomp draait, maar ik zie geen chloor door de slang gaan',
      w: ['De wringslang in de pomp kan plat of versleten zijn. De rollen knijpen er dan bijna niets meer doorheen.'],
      z: ['Kijk of het vat leeg is en of er luchtbellen in de slang zitten.', 'Laat de snelheid van de doseerpomp staan zoals hij staat. Hoger zetten lost de oorzaak niet op.'],
      b: ['Het vat is niet leeg. De wringslang moet dan worden nagekeken.'], s: 'slang' },
    { n: 'Het injectieventiel is wit uitgeslagen of zwart',
      w: ['De tip kan verkalkt of verstopt zijn. Vaak is het lange deel dan ook zwartig. Er komt dan weinig of geen chloor in het water.'],
      z: ['Kijk alleen naar de buitenkant en maak een foto.', 'Laat het ventiel en de slang vastzitten. Er kan chloor onder druk uit spuiten.'],
      b: ['Het ventiel er zo uitziet. Wij maken het schoon of vervangen het.'], s: 'ventiel' },
    { n: 'De whirlpool is net gebruikt',
      w: ['Zweet, huidvet en crème verbruiken chloor. In het weinige water van een whirlpool zakt de redox dan snel.'],
      z: ['Laat het filter draaien en geef de kast een paar uur de tijd.', 'Douchen voor het baden scheelt veel chloor.'],
      b: ['De redox is na een dag zonder gebruik nog niet gestegen.'], s: 'baders' },
    { n: 'Er komt steeds vers water bij',
      w: ['Vers water verdunt het chloor. Vult de automatische bijvulling steeds bij, dan verdwijnt er ergens water.'],
      z: ['Kijk op de automatische bijvulling welk lampje brandt en of je ergens water ziet lekken.', 'Net teruggespoeld? Dan is een keer bijvullen normaal.'],
      b: ['Hij blijft bijvullen zonder dat er is teruggespoeld of gebaad.', 'Je ziet een lekkage.'] },
    { d: 'meten', n: 'De teststrip geeft genoeg chloor aan, maar de redox blijft laag',
      w: ['De redoxsensor in het meetpotje kan vuil of oud zijn. De kast ziet dan een te lage waarde en doseert te veel chloor.'],
      z: ['Herhaal de test met een nieuwe strip, en kijk of de pH goed is.', 'Laat de sensor zitten. Hij gaat snel kapot.'],
      b: ['De tweede test geeft hetzelfde aan. De sensor moet dan worden nagekeken.'], s: 'sensor' }
  ];
  const PH = [
    { n: 'Het zuurvat is leeg of bijna leeg',
      w: ['De zuurpomp zuigt lucht aan. De kast merkt dat niet en laat de pomp gewoon draaien, maar de pH daalt niet.'],
      z: ['Kijk van buiten hoeveel er nog in het vat zit. Een zaklamp achter het vat helpt. Laat de dop erop.'],
      h: ['Vervang het vat alleen als je dat gewend bent en de uitleg hebt gekregen. Draag handschoenen en een veiligheidsbril, en houd zuur uit de buurt van chloor.'],
      b: ['Je hebt een nieuw vat nodig of je hebt het vat nog nooit zelf gewisseld.', 'Het vat is vol, maar er blijft lucht in de slang zitten.'] },
    { n: 'Er is net TA+ of Alkali-up toegevoegd',
      w: ['De sensor voelt het middel voordat het door het water is verdeeld. De kast ziet dan tijdelijk een veel te hoge pH.'],
      z: ['Laat het water 5 tot 8 uur rondgaan en kijk dan opnieuw.', 'Voeg in die tijd niets extra toe.'],
      b: ['De pH is een dag later nog steeds te hoog.'], s: 'tapiek' },
    { n: 'De bubbels hebben lang aangestaan',
      w: ['Bubbels blazen koolzuur uit het water. Daardoor stijgt de pH vanzelf.'],
      z: ['Zet de bubbels uit en geef de kast een paar uur de tijd om zuur te doseren.'],
      b: ['De pH daalt na een dag zonder bubbels nog steeds niet.'] },
    { n: 'De zuurpomp draait nooit',
      w: ['De pomp doseert alleen als het filter draait en de pH hoger is dan de instelling.', 'De pomp kan ook geen stroom krijgen of defect zijn.'],
      z: ['Kijk of de filterpomp draait en of er een melding op de kast staat.', 'Kijk een kwartier naar de pomp. Hij draait in korte stukjes, dus even stilstaan is normaal.'],
      b: ['De pH is te hoog en het filter draait, maar de zuurpomp doet een half uur niets.'] },
    { n: 'De zuurpomp draait, maar de pH daalt niet',
      w: ['De wringslang kan plat zijn, of het injectieventiel van het zuur zit verstopt. Er komt dan bijna geen zuur in het water.', 'Bij een hoge alkaliteit is er veel zuur nodig. De pH zakt dan langzaam.'],
      z: ['Kijk of er zuur in het vat zit en of er luchtbellen in de slang zitten.', 'Laat de slang en het ventiel vastzitten. Er kan zuur onder druk uit spuiten.'],
      b: ['Er zit genoeg zuur in het vat en de pH is na een dag nog niet gedaald.'], s: 'zuur' },
    { n: 'De pH is juist lager dan de instelling',
      w: ['Er is te veel zuur gedoseerd of de alkaliteit is te laag. De kast kan de pH niet verhogen, want er is alleen zuur aangesloten.'],
      z: ['Controleer de pH met een teststrip en meet ook de alkaliteit.', 'Kijk of de zuurpomp stilstaat. Dat hoort zo bij een lage pH.'],
      b: ['De zuurpomp blijft draaien terwijl de pH al te laag is.', 'De pH is na een dag nog steeds te laag.'] },
    { d: 'meten', n: 'De teststrip geeft een andere pH aan dan de kast',
      w: ['De pH-sensor in het meetpotje kan vuil of oud zijn, of moet worden geijkt.'],
      z: ['Herhaal de test met een nieuwe strip. Een klein verschil is normaal.', 'Laat de sensor zitten. Hij gaat snel kapot.'],
      b: ['De tweede test wijkt weer duidelijk af. De sensor moet dan worden nagekeken.'] }
  ];
  const lijst = a => `<ul>${a.map(x => `<li>${x}</li>`).join('')}</ul>`;
  const vakken = p => `<div><h3>Mogelijke oorzaak</h3>${lijst(p.w)}</div><div><h3>Kijken en meten</h3>${lijst(p.z)}</div>${p.h ? `<div class="zelf"><h3>Alleen als je dit durft en vaker hebt gedaan</h3>${lijst(p.h)}</div>` : ''}<div class="bel"><h3>Neem contact met ons op als</h3>${lijst(p.b)}</div>`;
  const kaart = p => `<details name="punt"><summary>${p.n}</summary><div class="punt">
${vakken(p)}
${doeKnop(p)}${p.s ? `<button type="button" class="dun" data-voorbeeld="${p.s}">Bekijk dit in de simulator</button>` : ''}</div></details>`;
  const doeKnop = p => p.d ? `<button type="button" class="dun" data-doe="${p.d}">${p.d === 'vat' ? 'Zo vervang je het chloorvat' : 'Zo meet je dat'}</button>` : '';
  const uitlegMelding = m => `<h3 class="mk">${m.k}: ${m.n}</h3>${m.t ? `<p>${m.t}</p>` : ''}<div class="punt">${vakken(m)}${doeKnop(m)}${m.s ? `<button type="button" class="dun" data-voorbeeld="${m.s}">Bekijk dit in de simulator</button>` : ''}</div>`;
  document.getElementById('punten').innerHTML = `<h2>Geeft de kast een melding?</h2><div class="meldingen" role="group" aria-label="Melding op de kast">${MELDING.map((m, i) => `<button type="button" data-melding="${i}" aria-expanded="false" aria-controls="melding"><b>${m.k}</b><small>${m.u}</small></button>`).join('')}</div><div id="melding" aria-live="polite" hidden></div><h2>De redox loopt niet op</h2>${PUNTEN.map(kaart).join('')}<h2>De pH daalt niet of klopt niet</h2>${PH.map(kaart).join('')}`;
  // Woorden die een klant niet hoeft te kennen
  // Per woord: naam, uitleg, waar het in de tekst aan te herkennen is (eerste keer per blok wordt aantikbaar), en eventueel een knop
  const WOORDEN = [['Aqua Easy', 'De blauwe kast aan de wand. Hij meet het water en laat de doseerpompen lopen. In Vistapool zie je dezelfde kast op je telefoon.', 'Aqua Easy'],
    ['Vistapool', 'De app waarin je de metingen en meldingen van de kast op je telefoon ziet.', 'Vistapool'],
    ['Redox (rX)', 'Zegt hoe goed het chloor zijn werk doet, in millivolt (mV). Het is dus niet de hoeveelheid chloor. Voor een whirlpool is 690 tot 750 gewoon.', 'redox|rX'],
    ['pH', 'Zegt hoe zuur het water is. Hoe lager het getal, hoe zuurder. Gewoon is 7,2 tot 7,5. In water van 39 °C is rond 7,2 het beste. Is hij te hoog, dan werkt chloor minder goed.', 'pH'],
    ['Alkaliteit (TA)', 'Zegt hoe goed het water de pH op zijn plek houdt. Is hij te laag, dan springt de pH op en neer. De kast meet dit niet, een teststrip of watertest wel.', 'alkaliteit|TA(?!\\+)', 'meten'],
    ['TA+ (Alkali-up)', 'Een middel dat de alkaliteit verhoogt. Kort na het toevoegen ziet de kast vaak een veel te hoge pH.', 'TA\\+|Alkali-up'],
    ['Vrij chloor', 'Het chloor dat nog over is om het water schoon te houden. Je meet het zelf. Goed is 0,5 tot 1,5 mg/l. Op teststrips staat vaak ppm, dat is hetzelfde.', 'vrije? chloor', 'meten'],
    ['ppm', 'Het aantal milligram in een liter water. 1 ppm is hetzelfde als 1 mg/l.', 'ppm'],
    ['Teststrip', 'Een strookje dat je kort in het water houdt, bijvoorbeeld van AquaChek. De vakjes verkleuren, en die kleuren vergelijk je met het etiket.', 'teststrip', 'meten'],
    ['Doseerpomp (Stenner)', 'Een klein pompje aan de wand dat in korte stukjes chloor of zuur geeft.', 'doseerpomp(?:en)?|chloorpomp|zuurpomp'],
    ['Wringslang', 'Het slangetje in de doseerpomp. De rollen drukken er steeds op, dus het slijt.', 'wringslang'],
    ['Injectieventiel', 'Het zwarte stukje op de waterleiding waar het chloor of zuur het water in gaat.', 'injectieventiel'],
    ['Zuigbuis', 'De buis die in het vat hangt. Daardoor zuigt de doseerpomp het chloor of zuur op. Onderaan zit vaak een vlottertje dat meldt dat het vat leeg is.', 'zuigbuis'],
    ['Meetpotje', 'Het potje aan de leiding waar water langs de sensoren stroomt. Daar worden pH en redox gemeten. Monteurs noemen het de Zeliapod.', 'meetpotje'],
    ['Sensor (elektrode)', 'Het staafje in het meetpotje dat pH of redox meet. Hij is breekbaar.', 'sensor(?:en)?|redoxsensor|pH-sensor'],
    ['Terugspoelen', 'Het water gaat even andersom door het filter, zodat het vuil naar het riool spoelt.', 'terugspoelen|teruggespoeld'],
    ['Warmtewisselaar', 'Geeft warmte door aan het water van de whirlpool.', 'warmtewisselaar'],
    ['Automatische bijvulling', 'Het grijze kastje dat vanzelf water bijvult als het te laag staat. Er staat EELS 2006 op.', 'automatische bijvulling']];
  document.getElementById('woorden').innerHTML = WOORDEN.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');

  // ---------- Zo doe je dat ----------
  const stappen = a => `<ol class="stappen">${a.map(x => `<li>${x}</li>`).join('')}</ol>`;
  const TEKENING = `<svg class="wissel" viewBox="0 0 340 196" role="img" aria-label="De zuigbuis gaat in één beweging van het lege vat naar het nieuwe vat met chloor">
<g fill="#cfe0f3" stroke="#1c63a8" stroke-width="2.5"><path d="M22 84q0-12 12-12h72q12 0 12 12v82q0 8-8 8H30q-8 0-8-8z"/><path d="M222 84q0-12 12-12h72q12 0 12 12v82q0 8-8 8h-80q-8 0-8-8z"/></g>
<path d="M24 160h92v6q0 6-6 6H30q-6 0-6-6z" fill="#e8c34a"/><path d="M224 92h92v74q0 6-6 6h-80q-6 0-6-6z" fill="#e8c34a"/>
<g fill="none" stroke="#10303b" stroke-width="7" stroke-linecap="round"><path d="M70 58v104" opacity=".28"/><path d="M270 58v104"/></g>
<g fill="#ab2a20"><rect x="54" y="60" width="32" height="13" rx="3" opacity=".35"/><rect x="254" y="60" width="32" height="13" rx="3"/></g>
<path d="M98 44q72-44 140-2" fill="none" stroke="#0f6f82" stroke-width="4"/><path d="M244 48l-15 0 9-13z" fill="#0f6f82"/>
<g font-size="14" font-weight="650" text-anchor="middle" fill="#10303b"><text x="70" y="188">Leeg</text><text x="270" y="188">Nieuw</text><text x="170" y="48">zuigbuis</text></g></svg>`;
  const DOE = [
    ['vat', 'Het chloorvat vervangen', `<p>Doe dit alleen als iemand van ons het je een keer heeft laten zien. Twijfel je, bel dan. Wij doen het graag voor je.</p>
<div class="bel"><h3>Nooit chloor en zuur bij elkaar</h3><p>Dan ontstaat meteen giftig chloorgas. Vervang daarom één vat tegelijk, en houd het zuurvat dicht. Zet de zuigbuis van het chloor nooit in het zuurvat, ook niet even.</p></div>
<div><h3>Leg klaar</h3><ul><li>handschoenen die tegen chloor kunnen, een veiligheidsbril die rondom sluit en oude kleding</li><li>een emmer schoon water voor als je knoeit</li><li>een vol vat van hetzelfde chloor als je nu hebt</li></ul></div>${TEKENING}
<div><h3>Stap voor stap</h3>${stappen(['Zet de deur open en trek de handschoenen en de bril aan.', '<b>Zet de filterpomp uit.</b> De kast doseert dan ook niet.', '<b>Vergelijk de etiketten.</b> Op het oude en het nieuwe vat moet hetzelfde staan. Staat er iets anders op, stop dan en bel ons.', 'Zet het nieuwe vat naast het oude, rechtop en stabiel.', 'Draai de dop van het oude vat <b>langzaam</b> los. Er kan wat druk op staan.', 'Haal de zuigbuis eruit en laat hem boven het oude vat uitdruppen. Trek niet aan de slang of het kabeltje.', 'Zet hem meteen in het nieuwe vat, tot op de bodem. Draai de dop er met de hand op.', 'Doe de dop van het nieuwe vat op het oude vat.', 'Zet de filterpomp weer aan. Kijk of TNK van de kast verdwijnt.', 'Kijk bij de volgende keer doseren of er chloor door de slang gaat. Een paar luchtbellen in het begin is normaal.', 'Spoel je handschoenen af met water en was je handen.'])}</div>
<div><h3>Daarna</h3><ul><li>Schrijf de productiedatum van het nieuwe vat op.</li><li>Spoel het lege vat niet om en doe er niets anders in. Breng het naar de milieustraat of vraag of wij het meenemen.</li></ul></div>
<div class="bel"><h3>Gaat het mis?</h3><ul><li>Chloor in je ogen of op je huid: spoel meteen minstens 15 minuten met lauw stromend water en bel een arts. Trek natte kleding uit.</li><li>Ruik je een sterke, prikkende lucht of wordt iemand benauwd: ga naar buiten en bel 112.</li><li>Een beetje geknoeid: spoel het weg met veel water. Gebruik er geen ander schoonmaakmiddel bij.</li></ul></div>
<button type="button" class="dun" data-voorbeeld="vat">Bekijk wat ouder chloor doet</button>`],
    ['meten', 'Chloor, pH en alkaliteit zelf meten', `<p>De kast meet pH en redox. Hoeveel chloor er in het water zit en wat de alkaliteit is, zie je alleen met een eigen meting.</p>
<div><h3>Waarmee meet je?</h3><ul><li><b>Teststrips</b> zijn snel en goedkoop, maar minder precies. Wij gebruiken de strips van <b>AquaChek</b>. Die meten vrij chloor, pH en alkaliteit.</li><li><b>Een test met tabletten of druppels</b> is nauwkeuriger dan een strip.</li><li><b>Een digitale meter</b> leest de kleur voor je af. Dat scheelt gokken. Let erop dat hij ook alkaliteit meet.</li></ul></div>
<div><h3>Zo neem je het water</h3>${stappen(['Laat het filter draaien en zet de bubbels uit.', 'Meet voordat je erin gaat, en niet vlak nadat er iets is toegevoegd.', 'Neem het water ongeveer een onderarm diep, en niet vlak voor een straal.', 'Meet meteen. Chloor verdwijnt snel uit een bakje warm water.'])}</div>
<div><h3>Met een teststrip</h3>${stappen(['Pak de strip met droge vingers en doe het potje meteen weer dicht.', 'Houd hem zo lang in het water als op het potje staat.', 'Houd hem plat en schud hem niet af.', 'Wacht precies de tijd die op het potje staat en vergelijk dan de kleuren, bij daglicht.'])}</div>
<div><h3>Met een digitale meter</h3>${stappen(['Spoel het bakje eerst om met water uit de whirlpool.', 'Vul het tot de streep en veeg de buitenkant droog.', 'Zet de meter op nul, als de handleiding dat vraagt.', 'Gebruik het tabletje van die meting en raak het niet aan. Lees de waarde af zodra de meter dat aangeeft.', 'Spoel het bakje om na elke meting.'])}</div>
<div class="rol"><table class="waarden"><caption>Wat is goed voor een whirlpool?</caption><tr><th scope="row">Vrij chloor</th><td>0,5 tot 1,5 mg/l (ppm)</td></tr><tr><th scope="row">pH</th><td>7,2 tot 7,5. Rond 7,2 is het beste bij 39 °C</td></tr><tr><th scope="row">Alkaliteit</th><td>100 tot 120 mg/l (ppm)</td></tr></table></div>
<p>De pH-instelling op de kast verander je alleen in overleg met ons. Eerst moet de alkaliteit goed zijn, anders kan de pH te ver zakken.</p>
<div class="bel"><h3>Klopt het niet?</h3><ul><li>Meet nog een keer met een nieuwe strip of een nieuw tabletje.</li><li>Is het vrije chloor lager dan 0,5 of hoger dan 3, of is de pH niet goed? Ga er dan niet in.</li><li>Ligt het vrije chloor tussen 1,5 en 3? Dat is iets te hoog. Meet de volgende dag nog een keer.</li><li>Wijkt je meting twee keer duidelijk af van de kast? Neem contact op, want dan moet de sensor misschien worden nagekeken.</li></ul></div>
<button type="button" class="dun" id="naar-eigen">Mijn metingen invullen in de simulator</button>`]
  ];
  document.getElementById('doe').innerHTML = `<h2>Zo doe je dat</h2>${DOE.map(([k, t, h]) => `<details name="doe" id="doe-${k}"><summary>${t}</summary><div class="punt">${h}</div></details>`).join('')}`;
  const naarDoe = k => { sluit(); location.hash = 'hulp'; const d = document.getElementById('doe-' + k); d.open = true; setTimeout(() => { d.scrollIntoView({ block: 'start' }); d.querySelector('summary').focus({ preventScroll: true }); }, 60); };
  document.getElementById('naar-eigen').addEventListener('click', () => { location.hash = 'simulator'; setTimeout(() => document.getElementById('eigen-in').click(), 60); });

  // ---------- Woorden aantikken ----------
  const box = document.getElementById('woordbox'); let bron = null;
  const ZOEK = new RegExp('(?<![\\p{L}\\d-])(?:' + WOORDEN.map(w => `(${w[2]})`).join('|') + ')(?![\\p{L}\\d])', 'iu');
  function merk(el, gehad = new Set()) {
    const loop = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, n => n.parentElement.closest('button,a,summary,label,h1,h2,h3,dt,th,svg,#woorden,[aria-live] .woord') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT), t = []; while (loop.nextNode()) t.push(loop.currentNode);
    for (let n of t) for (let van = 0; ;) {
      const m = ZOEK.exec(n.data.slice(van)); if (!m) break; const nr = m.slice(1).findIndex(x => x !== undefined), at = van + m.index; if (gehad.has(nr)) { van = at + m[0].length; continue; }
      gehad.add(nr); const rest = n.splitText(at), na = rest.splitText(m[0].length), b = document.createElement('button'); b.type = 'button'; b.className = 'woord'; b.dataset.w = nr; b.setAttribute('aria-expanded', 'false'); b.textContent = m[0]; rest.replaceWith(b); n = na; van = 0;
    }
  }
  function sluit(terug) { if (box.hidden) return; box.hidden = true; bron?.setAttribute('aria-expanded', 'false'); if (terug) bron?.focus(); bron = null; }
  function open(b) {
    sluit(); bron = b; b.setAttribute('aria-expanded', 'true'); const w = WOORDEN[b.dataset.w]; box.innerHTML = `<b>${w[0]}</b><p>${w[1]}</p>${w[3] ? `<button type="button" class="dun" data-doe="${w[3]}">Zo meet je dat</button>` : ''}<button type="button" class="dicht" aria-label="Sluiten">&times;</button>`; box.hidden = false;
    const r = b.getBoundingClientRect(), B = document.documentElement.clientWidth, h = box.offsetHeight, br = box.offsetWidth, onder = r.bottom + 8 + h < innerHeight; box.style.left = Math.max(12, Math.min(B - br - 12, r.left + r.width / 2 - br / 2)) + scrollX + 'px'; box.style.top = (onder ? r.bottom + 8 : Math.max(8, r.top - h - 8)) + scrollY + 'px';
  }
  document.addEventListener('click', e => {
    const d = e.target.closest('[data-doe]'); if (d) return naarDoe(d.dataset.doe); const b = e.target.closest('.woord'); if (b) return b === bron ? sluit() : open(b); if (!e.target.closest('#woordbox') || e.target.closest('.dicht')) sluit(!!e.target.closest('.dicht'));
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') sluit(true); }); addEventListener('hashchange', () => sluit()); addEventListener('resize', () => sluit());
  document.querySelectorAll('#scherm-hulp section, #scherm-hulp .inleiding, #scherm-hulp .punt, .onderheld, #scherm-simulator .noot, #scherm-simulator footer').forEach(e => merk(e));
  // De uitleg in de simulator wisselt steeds: daar telkens opnieuw
  { const u = document.getElementById('u-tekst'), kijk = () => { if (bron && !bron.isConnected) sluit(); if (!u.querySelector('.woord')) merk(u); }; new MutationObserver(kijk).observe(u, { childList: true }); kijk(); }
  const vak = document.getElementById('melding'), knoppen = [...document.querySelectorAll('[data-melding]')];
  knoppen.forEach((b, i) => b.addEventListener('click', () => {
    const open = b.getAttribute('aria-expanded') !== 'true'; knoppen.forEach(q => q.setAttribute('aria-expanded', q === b && open)); vak.hidden = !open; vak.innerHTML = open ? uitlegMelding(MELDING[i]) : ''; merk(vak);
  }));
  document.getElementById('contact').textContent = CONTACT ? CONTACT + ' voor een storingsafspraak.' : 'Bel of mail je installateur voor een storingsafspraak.';
})();

/* Draaibaar 3D-model met waterstroom. Eigen kleine WebGL-tekenaar, zonder 3D-pakket. Het model laadt pas als iemand 3D opent. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id), rustig = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let gl, P, K, stukken = [], water = [], klaar = false, bezig = null, aan = false, nat = true, namen = true, kies = null, vorig = 0, tijd = 0, vuil = true;
  const BEGIN = { doel: [4.2, 1.8, .6], az: -.38, el: .17, d: 9 }, cam = JSON.parse(JSON.stringify(BEGIN)); let naar = null;

  // ---------- Rekenen ----------
  const maal = (a, b) => { const r = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) r[i * 4 + j] += b[i * 4 + k] * a[k * 4 + j]; return r; };
  const min = (a, b) => a.map((x, i) => x - b[i]), plus = (a, b, f = 1) => a.map((x, i) => x + b[i] * f), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], kruis = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], een = a => { const l = Math.hypot(...a) || 1; return a.map(x => x / l); };
  const klem = (x, a, b) => Math.min(b, Math.max(a, x));
  const ID = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const draaiZ = a => new Float32Array([Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  let MVP = ID, oog = [0, 0, 0], W = 1, H = 1;
  function camera() {
    const c = $('drie-doek'), r = Math.min(2, devicePixelRatio || 1), b = c.clientWidth, h = c.clientHeight; if (c.width !== Math.round(b * r) || c.height !== Math.round(h * r)) { c.width = Math.round(b * r); c.height = Math.round(h * r); } W = b; H = h;
    const as = b / h, f = 1 / Math.tan(.36), d = cam.d * Math.max(1, 1.07 / as), s = [Math.sin(cam.az) * Math.cos(cam.el), Math.sin(cam.el), Math.cos(cam.az) * Math.cos(cam.el)]; oog = plus(cam.doel, s, d);
    const z = s, x = een(kruis([0, 1, 0], z)), y = kruis(z, x), V = new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, oog), -dot(y, oog), -dot(z, oog), 1]), n = .1, v = 80;
    MVP = maal(new Float32Array([f / as, 0, 0, 0, 0, f, 0, 0, as > 1 ? .12 : 0, as > 1 ? -.16 : -.1, (v + n) / (n - v), -1, 0, 0, 2 * v * n / (n - v), 0]), V);
  }
  const scherm = p => { const m = MVP, w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]; return [(m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w * W / 2 + W / 2, H / 2 - (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w * H / 2, w]; };

  // ---------- Shaders ----------
  // soort: 0 gewoon, 1 schaduw op de vloer, 2 schaduw op de wand, 3 onderdeelnummer (om op te tikken). filter: 0 alles, 1 zonder leiding, 2 alleen leiding
  const VS = `attribute vec3 p, n; attribute vec4 k; attribute vec3 d; uniform mat4 m, w; uniform vec3 lo; uniform float sch, soort, filter; varying vec3 N, O; varying vec4 C; varying vec2 D;
  void main(){ vec4 q = w * vec4(lo + p * sch, 1.); N = mat3(w) * n; C = k; D = d.xy; const vec3 L = vec3(.36, .72, .6); if (soort > .5 && soort < 1.5) q.xyz = vec3(q.xyz - L * (q.y / L.y)) + vec3(0., .004, 0.); if (soort > 1.5 && soort < 2.5) q.xyz = vec3(q.xyz - L * (q.z / L.z)) + vec3(0., 0., .004); O = q.xyz; gl_Position = m * q; if (filter > .5 && ((filter < 1.5) == (d.z > .5))) gl_Position = vec4(2., 2., 2., 1.); }`;
  const FS = `precision highp float; varying vec3 N, O; varying vec4 C; varying vec2 D; uniform vec3 oog; uniform float soort, kies, dek;
  void main(){ if (soort > 2.5) { gl_FragColor = vec4(floor(D.x + .5) / 255., 0., 0., 1.); return; } if (soort > .5) { if (soort < 1.5 ? O.z < 0. : O.y < 0.) discard; gl_FragColor = vec4(.16, .12, .08, .2); return; }
  vec3 n = normalize(N), v = normalize(oog - O); if (dot(n, v) < 0.) n = -n; vec3 L = normalize(vec3(.36, .72, .6)), h = normalize(L + v), c = C.rgb * C.rgb; float g = D.y / 255., zon = max(dot(n, L), 0.);
  vec3 a = mix(vec3(.42, .36, .3), vec3(.78, .85, .95), n.y * .5 + .5); c = (c + .014) * (a + zon * vec3(1.25, 1.17, 1.02)); float fr = pow(1. - max(dot(n, v), 0.), 4.); vec3 r = reflect(-v, n); c += mix(vec3(.3, .26, .22), vec3(.85, .92, 1.), smoothstep(-.2, .7, r.y)) * (.035 + .3 * fr) * (.3 + g) + pow(max(dot(n, h), 0.), 12. + 90. * g) * (.1 + .5 * g);
  if (abs(D.x - kies) < .5) c = mix(c, vec3(1., .55, .12), .28 + .35 * fr); gl_FragColor = vec4(sqrt(c), min(1., C.a + fr * .4 * step(C.a, .95)) * dek); }`;
  const WVS = `attribute vec3 p, n; attribute float s; uniform mat4 m; varying vec3 N, O; varying float S; void main(){ N = n; O = p; S = s; gl_Position = m * vec4(p, 1.); }`;
  // Heldere pijlen schuiven met het water mee
  const WFS = `precision highp float; varying vec3 N, O; varying float S; uniform vec3 oog, kl; uniform float t, dek, gaat; void main(){ vec3 n = normalize(N), v = normalize(oog - O); float r = max(dot(n, v), 0.), x = fract((S - t) * 3.2 + (1. - r) * .42), b = smoothstep(0., .5, x) * smoothstep(1., .9, x) * gaat; vec3 c = kl * (.62 + .38 * r); c = mix(c, vec3(.88, .98, 1.), b * .78); gl_FragColor = vec4(c, dek); }`;
  const VVS = `attribute vec3 p; uniform mat4 m; varying vec3 O; void main(){ O = p; gl_Position = m * vec4(p, 1.); }`;
  const VFS = `precision highp float; varying vec3 O; void main(){ bool wand = O.z < .001 && O.y > .001; vec3 c = wand ? vec3(.91, .87, .79) : vec3(.80, .79, .76); if (wand) { float f = abs(fract(O.x / .6) - .5); c *= 1. - .05 * smoothstep(.488, .496, f); c *= .93 + .07 * smoothstep(0., 1.6, O.y); } else c *= .9 + .1 * smoothstep(0., 1.2, O.z); float r = length((O - vec3(4.4, 1.4, .8)) * vec3(.13, .15, .16)); gl_FragColor = vec4(mix(c, vec3(.894, .929, .929), smoothstep(.55, 1.05, r)), 1.); }`;
  const prog = (v, f) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const q = gl.createShader(t); gl.shaderSource(q, s); gl.compileShader(q); if (!gl.getShaderParameter(q, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(q)); gl.attachShader(p, q); } gl.linkProgram(p); const u = {}, a = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); } for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES); i++) { const n = gl.getActiveAttrib(p, i).name; a[n] = gl.getAttribLocation(p, n); } return { p, u, a }; };
  const buf = (d, t = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(t, b); gl.bufferData(t, d, gl.STATIC_DRAW); return b; };

  // ---------- Model uitpakken ----------
  async function haal() {
    let d; if (window.MODEL3D_DATA) d = Uint8Array.from(atob(window.MODEL3D_DATA), c => c.charCodeAt(0)).buffer; else { const r = await fetch(window.MODEL3D || 'beeld/model3d.bin'); if (!r.ok) throw Error('laden'); d = await r.arrayBuffer(); }
    const b = new Uint8Array(d); if (b[0] !== 31 || b[1] !== 139) return b; if (!window.DecompressionStream) throw Error('oud');
    return new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  }
  function pakUit(b) {
    const l = new DataView(b.buffer).getUint32(0, true); K = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + l))); const n = K.n; let o = 4 + l; const kol = m => b.subarray(o, o += m), A = new ArrayBuffer(n * 20), u16 = new Uint16Array(A), i8 = new Int8Array(A), u8 = new Uint8Array(A);
    for (let c = 0; c < 3; c++) { const lo = kol(n), hi = kol(n); let p = 0; for (let i = 0; i < n; i++) { const z = lo[i] | hi[i] << 8; p = (p + ((z >> 1) ^ -(z & 1))) & 65535; u16[i * 10 + c] = p; } }
    for (let c = 0; c < 3; c++) { const q = kol(n); for (let i = 0; i < n; i++) i8[i * 20 + 6 + c] = q[i]; }
    const mat = K.mats.map(([h, a, r, m, pvc]) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4), 16), Math.round(a * 255), Math.round((m > .5 ? 1 : 1 - r) * 255), pvc]), qm = kol(n), qd = kol(n);
    for (let i = 0; i < n; i++) { const m = mat[qm[i]], a = i * 20; u8[a + 12] = m[0]; u8[a + 13] = m[1]; u8[a + 14] = m[2]; u8[a + 15] = m[3]; u8[a + 9] = qd[i]; u8[a + 10] = m[4]; u8[a + 11] = m[5] && K.buis[qd[i]] ? 1 : 0; }
    const I = new Uint32Array(K.i), x = kol(K.i), y = kol(K.i), z = kol(K.i); let p = 0; for (let i = 0; i < K.i; i++) { const q = x[i] | y[i] << 8 | z[i] << 16; p += q & 1 ? -((q + 1) >> 1) : q >> 1; I[i] = p; }
    const vb = buf(A), ib = buf(I, gl.ELEMENT_ARRAY_BUFFER); let v = 0, q = 0; for (const s of K.stuk) { stukken.push({ ...s, vb, ib, van: v * 20, bij: q * 4, stand: null }); v += s.v; q += s.i; }
  }

  // ---------- Water: een buisje door elke leiding ----------
  // Bij elk stuk hoort een plek in het rekenmodel: welk deel van het water, en welke druk
  const TAK = i => i === 0 ? ['a', 'zuig'] : i === 1 ? ['b', 'zuig'] : i === 2 ? ['a', 'zuig'] : i < 5 || i === 12 ? [1, 'zuig'] : [5, 6, 13, 14, 15].includes(i) ? [1, 'pomp'] : [7, 18].includes(i) ? [1, 'filter'] : i === 17 ? ['zb', 'filter'] : [19, 20, 21].includes(i) ? ['z', 'zelia'] : [8, 16, 22].includes(i) ? [1, 'zelia'] : i === 23 ? ['vb', 'wissel'] : [25, 26, 27].includes(i) ? ['v', 'wissel'] : [1, 'wissel'];
  function buisjes() {
    const R = .046, N = 12; let basis = 0;
    K.water.forEach((q, nr) => {
      let p = q.p.filter((a, i) => !i || Math.hypot(...min(a, q.p[i - 1])) > .001); if (p.length < 2) return; const r = [p[0]];
      for (let i = 1; i < p.length - 1; i++) { const a = min(p[i - 1], p[i]), c = min(p[i + 1], p[i]), s = Math.min(.09, Math.hypot(...a) / 2, Math.hypot(...c) / 2), A = plus(p[i], een(a), s), C = plus(p[i], een(c), s); for (let t = 0; t <= 5; t++) { const f = t / 5; r.push([0, 1, 2].map(j => (1 - f) ** 2 * A[j] + 2 * f * (1 - f) * p[i][j] + f * f * C[j])); } } r.push(p[p.length - 1]);
      const V = [], I = []; let s = 0, u = null; r.forEach((c, i) => { const t = een(min(r[Math.min(i + 1, r.length - 1)], r[Math.max(0, i - 1)])); if (i) s += Math.hypot(...min(c, r[i - 1])); u = u ? een(plus(u, t, -dot(u, t))) : een(kruis(t, Math.abs(t[1]) > .8 ? [1, 0, 0] : [0, 1, 0])); const w = kruis(t, u); for (let k = 0; k <= N; k++) { const h = k / N * Math.PI * 2, n = [0, 1, 2].map(j => u[j] * Math.cos(h) + w[j] * Math.sin(h)); V.push(...plus(c, n, R), ...n, s); } if (i) for (let k = 0; k < N; k++) { const a = (i - 1) * (N + 1) + k, b = a + N + 1; I.push(a, b, a + 1, a + 1, b, b + 1); } });
      water.push({ v: buf(new Float32Array(V)), i: buf(new Uint16Array(I), gl.ELEMENT_ARRAY_BUFFER), n: I.length, tak: TAK(nr), s: 0 }); basis++;
    });
  }

  // ---------- Tekenen ----------
  let vloer, tik;
  function zetPunt(q, a) { gl.bindBuffer(gl.ARRAY_BUFFER, q.vb); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, q.ib); const z = (n, g, t, norm, o) => { if (a[n] == null) return; gl.enableVertexAttribArray(a[n]); gl.vertexAttribPointer(a[n], g, t, norm, 20, q.van + o); }; z('p', 3, gl.UNSIGNED_SHORT, false, 0); z('n', 3, gl.BYTE, true, 6); z('k', 4, gl.UNSIGNED_BYTE, true, 12); z('d', 3, gl.UNSIGNED_BYTE, false, 9); }
  const uitZet = a => Object.values(a).forEach(x => gl.disableVertexAttribArray(x));
  function hendelStand(s, dt, kr) { const v = kr[s.d] ?? 1, doel = (v - 1) * Math.PI / 2; if (s.stand == null || rustig) s.stand = doel; else if (Math.abs(s.stand - doel) > .002) { s.stand += (doel - s.stand) * Math.min(1, dt * 9); vuil = true; } return maal(new Float32Array(s.m), draaiZ(s.stand - s.z)); }
  function model(soort, filter, dek, welk) {
    const { p, u, a } = P.m; gl.useProgram(p); gl.uniformMatrix4fv(u.m, false, MVP); gl.uniform3fv(u.lo, K.lo); gl.uniform1f(u.sch, K.sch); gl.uniform1f(u.soort, soort); gl.uniform1f(u.filter, filter); gl.uniform3fv(u.oog, oog); gl.uniform1f(u.kies, kies == null ? -9 : kies); gl.uniform1f(u.dek, dek);
    // elk stuk heeft een eigen telling van punten, dus elk stuk krijgt zijn eigen begin
    for (const s of stukken) { if (welk && !welk(s)) continue; gl.uniformMatrix4fv(u.w, false, s.w || ID); zetPunt(s, a); gl.drawElements(gl.TRIANGLES, s.i, gl.UNSIGNED_INT, s.bij); } uitZet(a);
  }
  const kleur = p => p < 0 ? [.52, .3, .68] : [[.2, .66, .9], [.05, .2, .55]].reduce((a, b) => a.map((x, i) => x + (b[i] - x) * Math.min(1, p / 1.2)));
  function beeld(dt) {
    camera(); const st = window.Sim.drie(), { d, k } = st; gl.viewport(0, 0, gl.canvas.width, gl.canvas.height); gl.clearColor(.894, .929, .929, 1); gl.clearStencil(0); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    for (const s of stukken) if (s.naam === 'kraan') s.w = hendelStand(s, dt, st.kr);
    { const { p, u, a } = P.v; gl.useProgram(p); gl.uniformMatrix4fv(u.m, false, MVP); gl.bindBuffer(gl.ARRAY_BUFFER, vloer); gl.enableVertexAttribArray(a.p); gl.vertexAttribPointer(a.p, 3, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 12); uitZet(a); }
    // schaduw: elk punt van de vloer hooguit 1 keer donkerder
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.enable(gl.STENCIL_TEST); gl.stencilFunc(gl.EQUAL, 0, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR); gl.depthMask(false); const dicht = s => s.naam !== 'glas'; model(1, 0, 1, dicht); model(2, 0, 1, dicht); gl.disable(gl.STENCIL_TEST); gl.disable(gl.BLEND); gl.depthMask(true);
    if (!nat) { model(0, 0, 1, dicht); }
    else {
      const deel = { 1: 1, a: d.deel1 * 2, b: (1 - d.deel1) * 2, z: d.deelZ, zb: 1 - d.deelZ, v: d.deelV, vb: 1 - d.deelV }, loopt = k.flow && !k.dicht, { p, u, a } = P.w; gl.useProgram(p); gl.uniformMatrix4fv(u.m, false, MVP); gl.uniform3fv(u.oog, oog); gl.uniform1f(u.dek, 1);
      for (const q of water) { const m = loopt ? d.m3 * deel[q.tak[0]] * (q.tak[0] === 'a' || q.tak[0] === 'b' ? .5 : 1) : 0; q.s = (q.s + dt * Math.min(1.6, m * .09)) % 1000; if (m > .01 && !rustig) vuil = true; gl.uniform1f(u.t, q.s); gl.uniform1f(u.gaat, m > .01 ? 1 : 0); gl.uniform3fv(u.kl, m > .01 ? kleur(d.druk[q.tak[1]]) : [.42, .55, .6]); gl.bindBuffer(gl.ARRAY_BUFFER, q.v); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, q.i); const z = (n, g, o) => { gl.enableVertexAttribArray(a[n]); gl.vertexAttribPointer(a[n], g, gl.FLOAT, false, 28, o); }; z('p', 3, 0); z('n', 3, 12); z('s', 1, 24); gl.drawElements(gl.TRIANGLES, q.n, gl.UNSIGNED_SHORT, 0); } uitZet(a);
      model(0, 1, 1, dicht);
      // leiding als glas: eerst alleen de diepte, dan 1 laag kleur
      gl.colorMask(false, false, false, false); model(0, 2, 1, dicht); gl.colorMask(true, true, true, true); gl.enable(gl.BLEND); gl.depthFunc(gl.LEQUAL); model(0, 2, .3, dicht); gl.disable(gl.BLEND); gl.depthFunc(gl.LESS);
    }
    gl.enable(gl.BLEND); gl.depthMask(false); model(0, 0, 1, s => s.naam === 'glas'); gl.depthMask(true); gl.disable(gl.BLEND);
  }
  // Welk onderdeel zit er onder je vinger? Een kraan in de buurt gaat voor, die is klein
  function prik(x, y) {
    const r = gl.canvas.width / W, w = gl.canvas.width, h = gl.canvas.height; if (!tik || tik.w !== w || tik.h !== h) { if (tik) { gl.deleteFramebuffer(tik.f); gl.deleteTexture(tik.t); gl.deleteRenderbuffer(tik.z); } const f = gl.createFramebuffer(), t = gl.createTexture(), z = gl.createRenderbuffer(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.bindRenderbuffer(gl.RENDERBUFFER, z); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, z); tik = { f, t, z, w, h }; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, tik.f); gl.viewport(0, 0, w, h); gl.clearColor(1, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.disable(gl.BLEND); model(3, 0, 1);
    const m = Math.round(14 * r), g = m * 2 + 1, px = new Uint8Array(g * g * 4); gl.readPixels(Math.round(x * r) - m, Math.round(h - y * r) - m, g, g, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    let best = null, af = 1e9; for (let j = 0; j < g; j++) for (let i = 0; i < g; i++) { const n = px[(j * g + i) * 4], e = K.delen[n]; if (!e || e.n === 'leiding' || !INFO[e.n] && !Kranen.LIJST[e.n]) continue; const a = Math.hypot(i - m, j - m) + (Kranen.LIJST[e.n] ? 0 : m); if (a < af) { af = a; best = n; } } return best;
  }

  // ---------- Uitleg per onderdeel ----------
  const g1 = (x, n = 1) => x.toFixed(n).replace('.', ',');
  const INFO = {
    pomp: ['Filterpomp', 'Zuigt water uit de whirlpool en duwt het door het filter en de leidingen.', (k, d) => k.dicht ? 'Draait tegen een dichte leiding' : k.flow ? `Draait, ongeveer ${g1(d.m3)} m³ per uur` : 'Staat uit'],
    filter: ['Filter', 'Houdt vuil tegen in een laag filtermateriaal.', (k, d) => k.spoelt ? 'Wordt schoongespoeld' : `Druk ongeveer ${g1(Math.max(0, d.druk.pomp), 2)} bar`],
    klep: ['Terugspoelklep', 'Laat het water af en toe andersom door het filter lopen. Zo spoelt het vuil naar het riool.'],
    comp: ['Compressor', 'Geeft perslucht om de terugspoelklep om te zetten.'],
    terug: ['Terugslagklep', 'Laat het water maar één kant op stromen.'],
    meet: ['Meetpotje', 'Hier stroomt water langs de sensoren die pH en redox meten. Te weinig stroming geeft de melding FL1.', (k, d) => k.fl1 ? 'Te weinig stroming: FL1' : k.flow ? 'Er stroomt genoeg water langs' : 'Geen stroming'],
    wissel: ['Warmtewisselaar', 'Geeft warmte af aan het water. De bypass laat een deel erlangs lopen.', k => `Water ${g1(k.T)} °C`],
    kast: ['Aqua Easy', 'Meet het water en laat de doseerpompen lopen.', k => `pH ${g1(k.mPh)} en redox ${Math.round(k.mRedox)} mV`],
    vul: ['Automatische bijvulling', 'Vult vanzelf water bij als het te laag staat.', k => `Niveau ${k.eels}`],
    vatcl: ['Chloorvat', 'Voorraad chloor. Maak het vat niet open, en meng chloor nooit met zuur.', k => `Nog ongeveer ${Math.round(k.kracht * 100)}% van zijn kracht`],
    vatzuur: ['Zuurvat', 'Voorraad zuur. Maak het vat niet open, en meng zuur nooit met chloor.'],
    poscl: ['Doseerpomp voor chloor', 'Knijpt in een slangetje en geeft zo kleine beetjes chloor.', k => k.clPomp ? 'Doseert nu chloor' : 'Wacht'],
    poszuur: ['Doseerpomp voor zuur', 'Knijpt in een slangetje en geeft zo kleine beetjes zuur.', k => k.zuurPomp ? 'Doseert nu zuur' : 'Wacht'],
    injcl: ['Hier komt het chloor erin', 'Dit ventiel kan verkalken. Dan komt er te weinig chloor in het water.'],
    injzuur: ['Hier komt het zuur erin', 'Het zuur mengt hier met het water dat langsstroomt.'],
    zp: ['Kraan vóór de pomp', 'Sluit de zuigleiding af bij onderhoud. In de simulator blijft hij open.']
  };
  const NAAM = { pomp: 'Pomp', filter: 'Filter', meet: 'Meetpotje', wissel: 'Warmtewisselaar', kast: 'Aqua Easy', vatcl: 'Chloor', vatzuur: 'Zuur', vul: 'Bijvullen' };
  const midden = n => { const e = K.delen.find(q => q.n === n); return e.lo.map((x, i) => (x + e.hi[i]) / 2); };
  let html = '';
  function kaart() {
    const st = window.Sim.drie(), { k, d, kr } = st, n = kies == null ? null : K.delen[kies].n, L = Kranen.LIJST; let h;
    if (!n) h = `<h2>${k.dicht ? 'Er kan geen water stromen' : k.fl1 ? 'Te weinig stroming: FL1' : k.flow ? 'Zo stroomt het water' : 'Het filter staat stil'}</h2><p>${k.dicht ? `${Object.keys(kr).filter(x => kr[x] === 0).map(x => L[x][0]).join(' en ') || 'Een kraan'}: dicht. Tik op die kraan om hem te openen. Doe dit in het echt nooit met een draaiende pomp.` : `Tik op een onderdeel of een kraan.${k.flow ? ` Er stroomt nu ongeveer ${g1(d.m3)} m³ per uur. Paars water wordt aangezogen, blauw water wordt weggeduwd.` : ''}`}</p>`;
    else if (L[n]) h = `<h2>${L[n][0]}</h2><p>${st.gevolg || 'Staat de hendel in de lengte van de buis, dan is de kraan open.'}</p><div class="keus" role="group" aria-label="Stand van de kraan">${[[1, 'Open'], [.5, 'Half'], [0, 'Dicht']].map(([v, t]) => `<button type="button" data-kstand="${v}" aria-pressed="${kr[n] === v}">${t}</button>`).join('')}</div>`;
    else { const [t, u, f] = INFO[n]; h = `<h2>${t}</h2>${f ? `<p class="nu3">${f(k, d)}</p>` : ''}<p>${u}</p>`; }
    if (h !== html) { html = h; $('drie-kaart').innerHTML = h; } $('drie-heel').hidden = !n && !afwijkend();
  }
  const afwijkend = () => Math.abs(cam.d - BEGIN.d) > .4 || Math.hypot(...min(cam.doel, BEGIN.doel)) > .3 || Math.abs(cam.az - BEGIN.az) > .1;
  function labels() {
    const h = $('drie-namen'); h.hidden = !namen; if (!namen) return; if (!h.children.length) h.innerHTML = Object.entries(NAAM).map(([k, t]) => `<span data-l="${k}">${t}</span>`).join(''); const vol = [];
    for (const e of h.children) { const q = K.delen.find(x => x.n === e.dataset.l), p = midden(q.n); p[1] = q.hi[1] + .1; const [x, y, w] = scherm(p), b = e.offsetWidth / 2 || 30; let zicht = w > .2 && x > b && x < W - b && y > 14 && y < H; if (zicht && vol.some(v => Math.abs(v[0] - x) < v[2] + b + 4 && Math.abs(v[1] - y) < 24)) zicht = false; if (zicht) vol.push([x, y, b]); e.style.opacity = zicht ? 1 : 0; e.style.transform = `translate(${(x - b).toFixed(1)}px,${(y - 24).toFixed(1)}px)`; }
  }
  function kiesDeel(n, heen = true) { kies = n; vuil = true; if (n != null && heen) { const e = K.delen[n], g = Math.hypot(...min(e.hi, e.lo)); naar = { doel: e.lo.map((x, i) => (x + e.hi[i]) / 2), d: klem(g * 2.2, 2.6, 5.5), az: klem(cam.az, -.7, .7), el: klem(cam.el, .08, .45) }; } html = ''; kaart(); }

  // ---------- Bedienen ----------
  const vingers = new Map(); let start = null, knijp = null, schuif = 0;
  function luister(c) {
    c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); vingers.set(e.pointerId, [e.clientX, e.clientY]); naar = null; if (vingers.size === 1) { start = [e.clientX, e.clientY]; schuif = 0; } knijp = null; });
    c.addEventListener('pointermove', e => {
      const o = vingers.get(e.pointerId); if (!o) return; const n = [e.clientX, e.clientY], dx = n[0] - o[0], dy = n[1] - o[1]; schuif += Math.hypot(dx, dy); vingers.set(e.pointerId, n); vuil = true;
      if (vingers.size === 1 && !e.shiftKey && !(e.buttons & 2)) { cam.az = klem(cam.az - dx * .006, -1.45, 1.45); cam.el = klem(cam.el + dy * .005, -.02, 1.35); return; }
      if (vingers.size > 1) { const [a, b] = [...vingers.values()], l = Math.hypot(a[0] - b[0], a[1] - b[1]); if (knijp) cam.d = klem(cam.d * knijp / l, 1.6, 13); knijp = l; }
      const f = cam.d * .0011 / Math.max(1, vingers.size), r = [Math.cos(cam.az), 0, -Math.sin(cam.az)]; cam.doel = plus(plus(cam.doel, r, -dx * f), [0, 1, 0], dy * f).map((x, i) => klem(x, [0, 0, 0][i], [9, 4, 2.4][i]));
    });
    const los = e => { if (!vingers.delete(e.pointerId)) return; knijp = null; if (e.type === 'pointerup' && !vingers.size && start && schuif < 9) { const b = c.getBoundingClientRect(), n = prik(e.clientX - b.left, e.clientY - b.top); kiesDeel(n, n != null); } vuil = true; }; c.addEventListener('pointerup', los); c.addEventListener('pointercancel', los);
    c.addEventListener('wheel', e => { e.preventDefault(); naar = null; cam.d = klem(cam.d * Math.exp(e.deltaY * .001), 1.6, 13); vuil = true; }, { passive: false }); c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('keydown', e => { const t = { ArrowLeft: ['az', -.12], ArrowRight: ['az', .12], ArrowUp: ['el', .08], ArrowDown: ['el', -.08], '+': ['d', -.6], '-': ['d', .6] }[e.key]; if (!t) return; e.preventDefault(); naar = null; cam[t[0]] = klem(cam[t[0]] + t[1], ...{ az: [-1.45, 1.45], el: [-.02, 1.35], d: [1.6, 13] }[t[0]]); vuil = true; });
    c.addEventListener('webglcontextlost', e => { e.preventDefault(); klaar = false; bezig = null; stukken = []; water = []; tik = null; gl = null; if (aan) meldFout('Het 3D-beeld is gestopt. Ververs de pagina.'); });
    $('drie-water').addEventListener('change', e => { nat = e.target.checked; vuil = true; }); $('drie-labels').addEventListener('change', e => { namen = e.target.checked; vuil = true; });
    $('drie-heel').addEventListener('click', () => { kiesDeel(null); naar = JSON.parse(JSON.stringify(BEGIN)); });
    $('drie-kaart').addEventListener('click', e => { const b = e.target.closest('[data-kstand]'); if (!b) return; const v = b.dataset.kstand; window.Sim.kraan(K.delen[kies].n, +v); vuil = true; html = ''; kaart(); $('drie-kaart').querySelector(`[data-kstand="${v}"]`)?.focus(); });
  }
  function lus(t) {
    if (!aan || !klaar) return; const dt = Math.min(.05, (t - vorig) / 1000 || 0); vorig = t;
    if (naar) { const f = rustig ? 1 : 1 - Math.exp(-dt * 5); let rest = 0; cam.doel = cam.doel.map((x, i) => { rest += Math.abs(naar.doel[i] - x); return x + (naar.doel[i] - x) * f; }); for (const q of ['az', 'el', 'd']) { rest += Math.abs(naar[q] - cam[q]); cam[q] += (naar[q] - cam[q]) * f; } if (rest < .004) naar = null; vuil = true; }
    if (vuil || gl.canvas.clientWidth !== W || gl.canvas.clientHeight !== H) { vuil = false; beeld(dt); labels(); } if (t - tijd > 300) { tijd = t; kaart(); if (!vuil && nat) vuil = true; } requestAnimationFrame(lus);
  }
  const meldFout = t => { const e = $('drie-laadt'); e.textContent = t; e.hidden = false; };
  async function laad() {
    const c = $('drie-doek'); gl = c.getContext('webgl', { antialias: true, stencil: true, alpha: false, powerPreference: 'high-performance' }); if (!gl || !gl.getExtension('OES_element_index_uint')) throw Error('oud');
    P = { m: prog(VS, FS), w: prog(WVS, WFS), v: prog(VVS, VFS) }; pakUit(await haal()); buisjes(); const a = -16, b = 26, h = 14; vloer = buf(new Float32Array([a, 0, 0, b, 0, 0, b, 0, h, a, 0, 0, b, 0, h, a, 0, h, a, 0, 0, b, 0, 0, b, h, 0, a, 0, 0, b, h, 0, a, h, 0])); if (!c.dataset.klaar) { c.dataset.klaar = 1; luister(c); } klaar = true;
  }
  window.Drie = {
    async open(doel) {
      aan = true; vuil = true; if (!klaar) { meldFout('Het 3D-model laadt'); try { await (bezig ||= laad()); } catch (e) { bezig = null; meldFout(e.message === 'oud' ? 'Dit toestel kan het 3D-model niet tonen. De tekening in de simulator werkt wel.' : 'Laden lukt niet. Controleer je internet en probeer het opnieuw.'); if (e.message !== 'oud' && e.message !== 'laden') console.error(e); return; } }
      $('drie-laadt').hidden = true; if (!aan) return; kies = null; Object.assign(cam, JSON.parse(JSON.stringify(BEGIN))); naar = null; const n = doel ? K.delen.findIndex(q => q.n === doel) : -1; if (n >= 0) kiesDeel(n); else { html = ''; kaart(); } vorig = performance.now(); requestAnimationFrame(lus);
    },
    dicht() { aan = false; }
  };
})();

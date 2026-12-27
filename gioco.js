'use strict';
// Regole del Cucù. Nessuna rete qui dentro: solo lo stato della partita.
const { randomInt } = require('crypto');

const SEMI = ['denari', 'coppe', 'spade', 'bastoni'];
const RE = 10;
const VITE = 3;
const MAX = 10;
const TURNO_MS = Number(process.env.TURNO_MS) || 20000;
const PAUSA_MS = Number(process.env.PAUSA_MS) || 9000;

function mazzoNuovo() {
  const m = [];
  for (const s of SEMI) for (let v = 1; v <= RE; v++) m.push({ v, s });
  for (let i = m.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [m[i], m[j]] = [m[j], m[i]];
  }
  return m;
}

function nuovoTavolo() {
  return { fase: 'attesa', giocatori: [], mazziere: null, ordine: [], turno: -1,
    mazzo: [], mano: 0, scade: 0, evento: { n: 0, tipo: '' }, diario: [], esito: null, vincitore: null };
}

const trova = (t, id) => t.giocatori.find(g => g.id === id);
const inGioco = t => t.giocatori.filter(g => g.vite > 0);
const diTurno = t => (t.fase === 'turno' ? t.ordine[t.turno] : null);

function scrivi(t, testo) {
  t.diario.push(testo);
  if (t.diario.length > 40) t.diario.shift();
}
function evento(t, tipo, da, a) { t.evento = { n: t.evento.n + 1, tipo, da, a }; }

// I giocatori ancora in gioco, partendo da quello dopo `id` e finendo con `id` stesso.
function giroDopo(t, id) {
  const i = t.giocatori.findIndex(g => g.id === id);
  return [...t.giocatori.slice(i + 1), ...t.giocatori.slice(0, i + 1)].filter(g => g.vite > 0);
}

function inizia(t, adesso) {
  if (t.giocatori.length < 2) throw new Error('Servono almeno 2 giocatori.');
  for (const g of t.giocatori) Object.assign(g, { vite: VITE, carta: null, scoperta: false, mossa: '', nota: '' });
  Object.assign(t, { mano: 0, diario: [], vincitore: null, esito: null });
  t.mazziere = t.giocatori[randomInt(t.giocatori.length)].id;
  distribuisci(t, adesso);
}

function distribuisci(t, adesso) {
  t.mano++;
  t.esito = null;
  t.mazzo = mazzoNuovo();
  for (const g of t.giocatori) Object.assign(g, { carta: null, scoperta: false, mossa: '', nota: '' });
  const giro = giroDopo(t, t.mazziere);
  for (const g of giro) g.carta = { ...t.mazzo.pop(), visto: [g.id] }; // visto: chi conosce questa carta
  t.ordine = giro.map(g => g.id);
  t.turno = -1;
  t.fase = 'turno';
  scrivi(t, `Mano ${t.mano}: dà le carte ${trova(t, t.mazziere).nome}.`);
  evento(t, 'carte');
  avanza(t, 1, adesso);
}

function avanza(t, passi, adesso) {
  t.turno += passi;
  // Chi ha abbandonato la partita sta sempre.
  while (t.turno < t.ordine.length && trova(t, t.ordine[t.turno]).esce) {
    trova(t, t.ordine[t.turno]).mossa = 'sto';
    t.turno++;
  }
  if (t.turno >= t.ordine.length) return svela(t, adesso);
  t.scade = adesso + TURNO_MS;
}

function gioca(t, id, mossa, adesso, tempoScaduto) {
  if (diTurno(t) !== id) throw new Error('Non è il tuo turno.');
  const io = trova(t, id);
  if (mossa === 'sto') {
    io.mossa = 'sto';
    scrivi(t, tempoScaduto ? `Tempo scaduto: ${io.nome} sta.` : `${io.nome} sta.`);
    evento(t, 'sto', id);
    return avanza(t, 1, adesso);
  }
  if (mossa !== 'passo') throw new Error('Mossa non valida.');

  if (id === t.mazziere) {
    const pescata = t.mazzo.pop();
    if (pescata.v === RE) {
      io.mossa = 'bloccato';
      io.nota = 'Hai pescato un Re: lo scambio non vale, tieni la tua carta.';
      scrivi(t, `${io.nome} pesca un Re dal mazzo: lo scambio non vale.`);
      evento(t, 'remazzo', id);
    } else {
      io.carta = { ...pescata, visto: [id] };
      io.mossa = 'passo';
      io.nota = 'Hai cambiato la carta con la prima del mazzo.';
      scrivi(t, `${io.nome} scambia con il mazzo.`);
      evento(t, 'mazzo', id);
    }
    return avanza(t, 1, adesso);
  }

  const altro = trova(t, t.ordine[t.turno + 1]);
  if (altro.carta.v === RE) {
    altro.scoperta = true;
    altro.mossa = 'cucu';
    io.mossa = 'bloccato';
    scrivi(t, `${io.nome} passa, ma ${altro.nome} ha il Re: Cucù!`);
    evento(t, 'cucu', id, altro.id);
    return avanza(t, 2, adesso);
  }
  [io.carta, altro.carta] = [altro.carta, io.carta];
  io.carta.visto.push(id);
  altro.carta.visto.push(altro.id);
  io.mossa = 'passo';
  io.nota = `Hai scambiato con ${altro.nome}: ora ha la tua vecchia carta.`;
  altro.nota = `${io.nome} ha scambiato con te: questa è la carta che ti ha dato.`;
  scrivi(t, `${io.nome} scambia con ${altro.nome}.`);
  evento(t, 'scambio', id, altro.id);
  avanza(t, 1, adesso);
}

const elenco = n => (n.length < 2 ? n.join('') : n.slice(0, -1).join(', ') + ' e ' + n[n.length - 1]);

function svela(t, adesso) {
  const vivi = inGioco(t);
  const min = Math.min(...vivi.map(g => g.carta.v));
  const persi = vivi.filter(g => g.carta.v === min);
  const veri = vivi.filter(g => !g.esce);
  // Tutti i rimasti perderebbero insieme l'ultima vita: la mano si rigioca.
  const rigioca = veri.length > 1 && veri.every(g => g.carta.v === min && g.vite === 1);
  const fuori = [];
  if (!rigioca) for (const g of persi) if (--g.vite === 0) fuori.push(g);
  for (const g of vivi) if (g.esce) g.vite = 0;
  t.fase = 'svela';
  t.scade = adesso + PAUSA_MS;
  const nomi = elenco(persi.map(g => g.nome));
  const testo = rigioca
    ? 'Avreste perso tutti insieme l’ultima vita: la mano si rigioca.'
    : `${nomi} ${persi.length > 1 ? 'perdono' : 'perde'} una vita.`
      + (fuori.length ? ` ${fuori.length > 1 ? 'Eliminati' : 'Fuori'}: ${elenco(fuori.map(g => g.nome))}.` : '');
  t.esito = { persi: persi.map(g => g.id), rigioca, testo };
  scrivi(t, testo);
  if (inGioco(t).length === 1) t.vincitore = inGioco(t)[0].id;
}

function prosegui(t, adesso) {
  if (t.fase !== 'svela') return;
  if (t.vincitore) return finisci(t);
  if (!t.esito.rigioca || trova(t, t.mazziere).vite === 0) t.mazziere = giroDopo(t, t.mazziere)[0].id;
  distribuisci(t, adesso);
}

function finisci(t) {
  t.fase = 'fine';
  t.scade = 0;
  scrivi(t, `${trova(t, t.vincitore).nome} vince la partita!`);
  evento(t, 'vittoria', t.vincitore);
}

// Abbandono volontario ("Esci").
function abbandona(t, id, adesso) {
  const g = trova(t, id);
  if (!g) return;
  if (t.fase === 'attesa' || t.fase === 'fine') {
    t.giocatori = t.giocatori.filter(x => x !== g);
    return;
  }
  g.esce = true;
  scrivi(t, `${g.nome} ha lasciato la partita.`);
  if (g.vite === 0) return;
  if (t.vincitore) return finisci(t); // aveva già vinto
  const restano = inGioco(t).filter(x => !x.esce);
  if (restano.length === 1) {
    for (const x of t.giocatori) if (x.esce) x.vite = 0;
    t.vincitore = restano[0].id;
    return finisci(t);
  }
  if (t.fase === 'svela') g.vite = 0;
  else if (diTurno(t) === id) gioca(t, id, 'sto', adesso);
}

// Quello che un giocatore può sapere. Le carte altrui restano fuori finché non si scoprono.
function vista(t, id, adesso) {
  const tutte = t.fase === 'svela' || t.fase === 'fine';
  const io = trova(t, id);
  return {
    fase: t.fase, mano: t.mano, mazziere: t.mazziere, turno: diTurno(t), io: id,
    resta: t.scade ? Math.max(0, t.scade - adesso) : 0, durata: t.fase === 'svela' ? PAUSA_MS : TURNO_MS,
    evento: t.evento, diario: t.diario.slice(-12), esito: t.esito, vincitore: t.vincitore,
    nota: io ? io.nota : '',
    giocatori: t.giocatori.map(g => {
      const pubblica = tutte || !!g.scoperta;
      const nota = !!g.carta && g.carta.visto.includes(id); // l'ha avuta in mano: gli scambi sono pubblici, quindi sa dov'è
      return {
      id: g.id, nome: g.nome, vite: g.vite, mossa: g.mossa, esce: !!g.esce, haCarta: !!g.carta,
      carta: g.carta && (pubblica || nota) ? { v: g.carta.v, s: g.carta.s } : null, scoperta: pubblica, sai: nota && !pubblica && g.id !== id,
      };
    }),
  };
}

module.exports = { nuovoTavolo, inizia, gioca, prosegui, abbandona, vista, trova, diTurno, inGioco, MAX, RE };

'use strict';
// Server del Cucù: solo Node.js, nessuna libreria da installare.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomInt, randomBytes } = require('crypto');
const G = require('./gioco.js');

const PORTA = process.env.PORT || 3000;
const LETTERE = 'ABCDEFGHLMNPRSTUVZ';
const HOST_ASSENTE_MS = 3 * 60e3;   // dopo quanto passa la mano a un altro, in sala d'attesa
const STANZA_VUOTA_MS = 30 * 60e3;  // dopo quanto si chiude una stanza vuota
const SILENZIO_MS = 75e3;           // senza segnali per tanto tempo = non connesso
const pagina = fs.readFileSync(path.join(__dirname, 'index.html'));
const stanze = new Map();

class Errore extends Error { constructor(testo, stato = 400) { super(testo); this.stato = stato; } }

function nuovoCodice() {
  let c;
  do c = Array.from({ length: 4 }, () => LETTERE[randomInt(LETTERE.length)]).join(''); while (stanze.has(c));
  return c;
}
function nomePulito(n) {
  n = String(n ?? '').normalize('NFC').replace(/[\p{C}\s]+/gu, ' ').trim();
  n = [...n].slice(0, 14).join('').trim();
  if (!n) throw new Errore('Scrivi il tuo nome.');
  return n;
}
function aggiungi(s, nome) {
  nome = nomePulito(nome);
  const g = { id: randomBytes(4).toString('hex'), token: randomBytes(18).toString('base64url'), nome,
    vite: 0, carta: null, mossa: '', nota: '', flusso: null, visto: Date.now(), via: Date.now() };
  s.tavolo.giocatori.push(g);
  return { codice: s.codice, token: g.token };
}
function entraStanza(codice) {
  const s = stanze.get(String(codice ?? '').trim().toUpperCase());
  if (!s) throw new Errore('Questa stanza non esiste o è stata chiusa.', 404);
  return s;
}
function autentica(b) {
  const s = entraStanza(b.codice);
  const g = s.tavolo.giocatori.find(x => x.token === b.token && !x.esce);
  if (!g) throw new Errore('Non fai più parte di questa stanza.', 403);
  return { s, g };
}

function invia(s) {
  const adesso = Date.now();
  for (const g of s.tavolo.giocatori) {
    if (!g.flusso) continue;
    const v = G.vista(s.tavolo, g.id, adesso);
    v.codice = s.codice;
    v.capo = s.capo;
    for (const x of v.giocatori) x.online = !!G.trova(s.tavolo, x.id).flusso;
    g.flusso.write(`data: ${JSON.stringify(v)}\n\n`);
  }
}
function stacca(g, altrove) {
  const f = g.flusso;
  g.flusso = null;
  g.via = Date.now();
  if (f) f.end(altrove ? 'data: {"altrove":true}\n\n' : undefined);
}
function cambiaCapo(s) {
  const altri = s.tavolo.giocatori.filter(g => !g.esce && g.id !== s.capo);
  const nuovo = altri.find(g => g.flusso) || altri[0];
  if (nuovo) s.capo = nuovo.id;
}
function esci(s, g) {
  stacca(g);
  G.abbandona(s.tavolo, g.id, Date.now());
  if (!s.tavolo.giocatori.some(x => !x.esce)) return stanze.delete(s.codice);
  if (s.capo === g.id) cambiaCapo(s);
}

const azioni = {
  crea(b) {
    nomePulito(b.nome);
    if (stanze.size >= 3000) throw new Errore('Ci sono troppe stanze aperte, riprova tra poco.', 503);
    const s = { codice: nuovoCodice(), tavolo: G.nuovoTavolo(), capo: null, vuotaDa: Date.now() };
    const r = aggiungi(s, b.nome);
    s.capo = s.tavolo.giocatori[0].id;
    stanze.set(s.codice, s);
    return r;
  },
  entra(b) {
    const s = entraStanza(b.codice), t = s.tavolo, nome = nomePulito(b.nome);
    if (t.fase !== 'attesa' && t.fase !== 'fine') throw new Errore('La partita è già iniziata: aspetta che finisca.');
    if (t.giocatori.length >= G.MAX) throw new Errore('La stanza è piena: si gioca al massimo in 10.');
    if (t.giocatori.some(g => g.nome.toLowerCase() === nome.toLowerCase())) throw new Errore('C’è già qualcuno con questo nome: scegline un altro.');
    const r = aggiungi(s, nome);
    invia(s);
    return r;
  },
  controlla(b) { const { s, g } = autentica(b); return { codice: s.codice, nome: g.nome, online: !!g.flusso }; },
  segnale(b) { autentica(b).g.visto = Date.now(); },
  avvia(b) {
    const { s, g } = autentica(b), t = s.tavolo;
    if (s.capo !== g.id) throw new Errore('Solo chi ha creato la stanza può avviare la partita.', 403);
    if (t.fase !== 'attesa' && t.fase !== 'fine') throw new Errore('La partita è già iniziata.');
    if (t.giocatori.filter(x => x.flusso && !x.esce).length < 2) throw new Errore('Servono almeno 2 giocatori connessi.');
    t.giocatori = t.giocatori.filter(x => !x.esce);
    G.inizia(t, Date.now());
    invia(s);
  },
  mossa(b) {
    const { s, g } = autentica(b);
    if (b.mano !== s.tavolo.mano) throw new Errore('La mano è già cambiata.');
    G.gioca(s.tavolo, g.id, b.mossa, Date.now());
    invia(s);
  },
  togli(b) {
    const { s, g } = autentica(b);
    const x = G.trova(s.tavolo, b.id);
    if (s.capo !== g.id || !x || x === g || (s.tavolo.fase !== 'attesa' && s.tavolo.fase !== 'fine')) throw new Errore('Non puoi farlo ora.', 403);
    esci(s, x);
    invia(s);
  },
  frase(b) {
    const { s, g } = autentica(b), adesso = Date.now();
    if (!Number.isInteger(b.n) || b.n < 0 || b.n > 7) throw new Errore('Frase non valida.');
    if (adesso - (g.fraseDa || 0) < 2000) throw new Errore('Una frase alla volta!');
    g.fraseDa = adesso;
    for (const x of s.tavolo.giocatori) if (x.flusso) x.flusso.write(`data: ${JSON.stringify({ frase: { id: g.id, n: b.n } })}\n\n`);
  },
  esci(b) { const { s, g } = autentica(b); esci(s, g); invia(s); },
};

function flusso(b, res) {
  const { s, g } = autentica(b);
  stacca(g, true); // se era aperta un'altra scheda, vale l'ultima
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
  res.write(`:${' '.repeat(2048)}\n\n`);
  g.flusso = res;
  g.visto = Date.now();
  const chiuso = () => { if (g.flusso === res) { g.flusso = null; g.via = Date.now(); invia(s); } };
  res.on('close', chiuso);
  res.on('error', chiuso);
  invia(s);
}

// Freno ai tentativi di indovinare i codici.
const tentativi = new Map();
function frena(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0].trim();
  const n = (tentativi.get(ip) || 0) + 1;
  tentativi.set(ip, n);
  if (n > 60) throw new Errore('Troppi tentativi, aspetta un minuto.', 429);
}
setInterval(() => tentativi.clear(), 60e3).unref();

function leggi(req) {
  return new Promise((ok, no) => {
    let dati = '';
    req.setEncoding('utf8');
    req.on('data', c => { dati += c; if (dati.length > 4096) { no(new Errore('Richiesta troppo grande.', 413)); req.destroy(); } });
    req.on('end', () => {
      try { const b = JSON.parse(dati || '{}'); if (!b || typeof b !== 'object') throw 0; ok(b); } catch { no(new Errore('Richiesta non valida.')); }
    });
    req.on('error', no);
  });
}

const server = http.createServer(async (req, res) => {
  const via = req.url.split('?')[0];
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (via === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      return res.end(req.method === 'HEAD' ? undefined : pagina);
    }
    if (via === '/salute') return res.end('ok');
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Pagina non trovata');
  }
  try {
    const nome = via.startsWith('/api/') ? via.slice(5) : '';
    if (req.method !== 'POST' || !(nome === 'flusso' || Object.hasOwn(azioni, nome))) throw new Errore('Non trovato.', 404);
    const b = await leggi(req);
    if (nome === 'crea' || nome === 'entra') frena(req);
    if (nome === 'flusso') return flusso(b, res);
    const r = azioni[nome](b) || { ok: true };
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(r));
  } catch (e) {
    if (res.headersSent) return res.end();
    res.writeHead(e.stato || 400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ errore: e.message }));
  }
});

// L'orologio: turni scaduti, mano successiva, connessioni perse, stanze vuote.
setInterval(() => {
  const adesso = Date.now();
  for (const s of stanze.values()) {
    const t = s.tavolo;
    let cambiato = false;
    for (const g of t.giocatori) if (g.flusso && adesso - g.visto > SILENZIO_MS) { stacca(g); cambiato = true; }
    if (!t.giocatori.some(g => g.flusso)) {
      if (t.scade) t.scade += 250; // nessuno collegato: la partita aspetta
      if (adesso - s.vuotaDa > STANZA_VUOTA_MS) stanze.delete(s.codice);
      continue;
    }
    s.vuotaDa = adesso;
    const capo = G.trova(t, s.capo);
    if ((t.fase === 'attesa' || t.fase === 'fine') && (!capo || (!capo.flusso && adesso - capo.via > HOST_ASSENTE_MS))) { cambiaCapo(s); cambiato = true; }
    if (t.scade && adesso >= t.scade) {
      if (t.fase === 'turno') G.gioca(t, G.diTurno(t), 'sto', adesso, true);
      else if (t.fase === 'svela') G.prosegui(t, adesso);
      cambiato = true;
    }
    if (cambiato) invia(s);
  }
}, 250);
setInterval(() => { for (const s of stanze.values()) for (const g of s.tavolo.giocatori) if (g.flusso) g.flusso.write(':\n\n'); }, 10e3);

server.listen(PORTA, () => console.log(`Cucù pronto su http://localhost:${PORTA}`));

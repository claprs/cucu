# Cucù online

Il gioco è fatto di questi file, senza librerie da installare:

- `index.html`: la pagina che vedono i giocatori
- `server.js`: stanze, collegamenti e tempo dei turni
- `gioco.js`: le regole
- `package.json`: serve al servizio che ospita il gioco

## Metterlo online gratis (GitHub e Render)

1. Crea un account su https://github.com, premi **New repository**, chiamalo `cucu` e premi **Create repository**.
2. Premi **uploading an existing file**, trascina i file di questa cartella (i file, non la cartella né lo zip) e premi **Commit changes**.
3. Crea un account su https://render.com entrando con GitHub.
4. Premi **New**, poi **Web Service**, e scegli il repository `cucu`.
5. Controlla questi campi:
   - Language: `Node`
   - Region: `Frankfurt`
   - Build Command: `npm install`
   - Start Command: `node server.js`
   - Instance Type: `Free`
6. Premi il pulsante per creare il servizio. Dopo qualche minuto in alto compare il link, del tipo `https://cucu-xxxx.onrender.com`: è quello da mandare agli amici.

Con il piano gratuito il server si addormenta dopo 15 minuti senza giocatori. La prima apertura richiede allora circa un minuto.
Se il server si riavvia, le partite in corso si perdono.

## Provarlo sul proprio PC

Con Node.js 18 o più recente: `node server.js`, poi apri http://localhost:3000.
Per simulare più giocatori sullo stesso PC, apri una scheda per ciascuno.

## Cambiare i tempi

In `gioco.js`: `20000` sono i 20 secondi per turno, `9000` i 9 secondi in cui restano scoperte le carte (in millisecondi).

# Prestazioni e attivazione per azienda

Le ottimizzazioni riguardano la lettura dei dati, la digitazione nei preventivi e la gestione della connessione PWA.

## Attivare il pilota

1. In un progetto di collaudo Supabase eseguire `supabase/verifica-schema.sql`. Se l'esito è `AGGIORNAMENTO_DISPONIBILE`, applicare `supabase/aggiorna-schema.sql` e rieseguire la verifica fino a `OK`. L'esito `SCHEMA_DA_VERIFICARE` riporta le differenze da esaminare prima della migrazione.
2. Nelle variabili server del progetto Vercel impostare `IMPRELIO_PERFORMANCE_ROLLOUT` sull'ambiente di collaudo. Sostituire `UUID_DEMO` con l'ID dell'azienda autenticata. Con `misure@UUID_DEMO` si misura l'archivio paginato. Per confrontarlo con la lettura precedente, usare `!archivio@UUID_DEMO,misure@UUID_DEMO`. Ogni modifica alle variabili d'ambiente Vercel richiede un nuovo deployment.
3. Aggiungere i moduli nell'ordine `computi`, `dashboard`, `magazzino`, `presenze`, `statistiche`, `pwa`. I selettori successivi sono `clienti`, `prezzari`, `pdf` e `backup`. `statistiche` copre anche Bilanci e conti. Per abilitare tutte le ottimizzazioni funzionali su una sola azienda si usa `*@UUID_DEMO`. La raccolta delle misure richiede il proprio selettore.
4. Per i backup temporanei predisporre `SUPABASE_SECRET_KEY` lato server, una durata funzione Vercel compatibile con 300 secondi e il `CRON_SECRET` già usato per le notifiche. Il ritiro richiede l'accesso amministratore del titolare e scade dopo 15 minuti. Il cron rimuove i temporanei scaduti.
5. Ripetere su una sola azienda reale dopo il collaudo demo. Per tornare per esempio al magazzino precedente, usare `*@UUID_PILOTA,!magazzino@UUID_PILOTA`. L'esclusione prevale sull'abilitazione generale. Dopo la migrazione 045 usare una build compatibile anche in caso di rollback. Le build precedenti non inviano la revisione delle schede operative e ricevono un errore modificando una scheda esistente.

La migrazione 045 verifica la revisione delle schede operative durante il salvataggio. Dopo il rilascio, chi ha aperto una scheda nella vecchia versione deve conservare il testo in bozza e ricaricare l’app prima di riapplicare la modifica. La migrazione 046 vincola ogni pagina di un resoconto fatture alla stessa revisione del riepilogo. Se cambia, aggiornare il resoconto prima di ripetere CSV o stampa.

L'archivio paginato è attivo di norma anche in produzione. Su uno schema precedente alla migrazione 036 l'archivio usa la lettura di compatibilità quando Supabase segnala che manca la funzione di paginazione. Le altre ottimizzazioni funzionali sono attive in sviluppo e nella demo locale se la variabile manca. In produzione con Supabase si attivano con i selettori. Le misure sono sempre esplicite.

## Raccogliere e confrontare le misure

Le registrazioni strutturate nei log Vercel usano l'evento `imprelio.performance`. Il campo funzione contiene un'etichetta predefinita. Le misure browser distinguono origine (apertura diretta, sidebar, dock e Indietro/Avanti), viewport e modalità standalone. `titleMs` arriva al titolo, `readyMs` alla presenza del primo controllo o dato utilizzabile. Per le navigazioni misurate sono disponibili anche numero e byte dei trasferimenti RSC registrati dal browser. LCP, INP e CLS provengono dagli osservatori Web Vitals supportati dal browser.

Sul server si contano le richieste Supabase effettuate dal client della pagina e gli errori HTTP. `supabaseTotalMs` somma le durate delle richieste, comprese quelle parallele. I byte a monte comprendono le sole risposte che dichiarano la lunghezza; `supabaseSizedResponses` indica quante. L'evento applicativo contiene esclusivamente categorie e valori numerici.

Esportare i log JSON Lines per lo stesso dispositivo, dataset e versione. Per leggere numero di campioni, mediana, p75 e p95 per gruppo:

```sh
node scripts/riepilogo-prestazioni.mjs < runtime-logs.jsonl
```

Confrontare separatamente il primo accesso a cache fredda, la navigazione successiva e la riconnessione. Monitorare gli errori e affiancare un controllo funzionale a ogni metrica. Per il pilota gli obiettivi iniziali al p75 sono LCP entro 2,5 s, INP entro 200 ms e CLS entro 0,1. Un confronto con pochi eventi va accompagnato dal numero di osservazioni.

## Evidenze di laboratorio

| Scenario | Riferimento | Risultato nella prova |
|---|---:|---|
| Archivio con 200 trascrizioni OCR da 24.000 caratteri | 4.888.503 byte per l'intero elenco nell'audit | 5.755 byte per 12 riepiloghi nella fixture mista da 202 documenti, incluso il nome del cantiere |
| Elenco clienti | Circa 936 kB con 2.500 clienti e un cantiere a testa nell'audit | 1.585 byte per 12 clienti e un dettaglio nella fixture paginata |
| Digitazione nel prezzo e nel titolo, Chromium 156 desktop, 250 voci e 500 regole | p95 984 e 296 ms sulla build di riferimento, 30 pressioni per campo | p95 64 e 56 ms; mediana 32 e 24 ms |
| Calendario isolato sulla dashboard | 21 letture applicative con 10.000 record operativi | Anteprima funzionante anche con SELECT sui record operativi revocata |
| Presenze mensili per una persona, 22 giorni e due fasce | 8.800 fasce aziendali per mostrarne 44 | Una query filtrata per persona, 44 fasce |
| Bilanci con 25.000 fatture | Fino a 51 letture del ramo fatture nell'audit | Due aggregati e 12 riepiloghi, 3.872 byte; incassi del periodo su fatture precedenti inclusi |
| Anteprima PDF | Ogni pagina rileggeva l'originale da 25 MiB | La prima pagina di un PDF di 26.207.275 byte ha richiesto 255.019 byte da Storage a istanza fredda |
| Backup con dieci allegati da 25 MiB | Il browser materializzava gli originali e lo ZIP | ZIP generato progressivamente in 63 parti, ciascuna entro 4 MiB; provati annullamento e ripresa |
| Connessione della PWA | Un controllo in più per cambio sezione e tre alla riconnessione nell'audit | Un controllo per dieci cambi ravvicinati e uno alla riconnessione in Chromium; la bozza del cliente conserva il testo |
| JavaScript specifico del login | 47.042 byte Brotli nei chunk della route | 14.678 byte Brotli dopo aver separato la gestione della sessione dal workspace e dall'anteprima file |
| Prezzario offline da 100.000 voci | 2.001 richieste di righe con pagine da 50 | 125 blocchi nella fixture, massimo 367.938 byte; zero blocchi di righe per l'edizione invariata |

Le durate nella tabella provengono da build di produzione locali con dati sintetici. Per i valori di digitazione il confronto è stato ripetuto prima e dopo nello stesso collaudo. Il confronto grafico di Impostazioni e Magazzino, con Chromium a 1440 × 900 e 390 × 844, ha mostrato zero pixel differenti sulle quattro schermate. Tutti gli 80 passaggi provati da sidebar e dock hanno conservato il documento. I tempi clic → dati di quelle sessioni erano influenzati da altre build e test sulla stessa macchina. Il guadagno reale di navigazione resta da misurare sul pilota e su un telefono fisico. La copertura CSS del primo login rilevata nell'audit era del 2%. Si è mantenuto il foglio comune: il login mobile aveva già un LCP mediano di 1,32 s e la sola copertura iniziale non dimostra un beneficio separando gli stili.

Durante il download nativo del backup da 262.149.983 byte, il picco campionato dell'heap JavaScript della pagina è salito di 154.460 byte (95 campioni CDP su Chromium con emulazione mobile e CPU rallentata 4×). Il trasporto usava Storage simulato su file locali. La misura esclude la memoria degli altri processi del browser e del sistema operativo. La verifica CRC ha coperto tutte le 13 voci dello ZIP.

Per la stampa dei bilanci, Chromium ha prodotto il PDF completo anche dal comando nativo del browser, con tutte le 26 fatture e i due saldi del campione. Simulando un errore temporaneo, il sistema ha indicato la necessità di riprovare e la stampa successiva è riuscita.

Il pacchetto di aggiornamento è stato eseguito anche su PostgreSQL 17 con dati di collaudo preesistenti. Il passaggio da 035 a 044 termina con 801 controlli conformi. Con PostgREST e due identità di prova sono stati verificati una lettura autorizzata del logo, il riutilizzo condizionale della copia del browser e il rifiuto a un utente dell'altra azienda.

## Ripetere le verifiche

Con Node 22.13 o superiore e le dipendenze del lockfile:

```sh
npm ci
npm run typecheck
npm test
npm run build
```

Nel collaudo della release sono passati tutti i 157 test, il controllo TypeScript e la build Next.js di produzione. La suite applica le migrazioni su PostgreSQL tramite PGlite. Verifica paginazione, isolamento per azienda, arrotondamenti, pagamenti fuori periodo, importi manuali, giacenze e unicità dei mezzi. Le prove PWA comprendono compatibilità delle copie locali, annullamento e revoca. In fase di rilascio confrontare anche le stampe e i CSV, provare una copia installata dalla versione precedente e registrare il p75 sul dispositivo pilota.

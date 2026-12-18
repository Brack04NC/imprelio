# Archivio documentale e ricerca

## Confronto con la versione recuperata

Il backup verificato contiene il ramo `main` al commit `faf72ee`. Le migrazioni originali arrivano alla 086. Le migrazioni 087–089 sviluppate in precedenza non sono state ritrovate e i file con questi numeri sono ricostruzioni.

| Area del piano | Stato al commit recuperato | Intervento |
|---|---|---|
| Originali PDF e immagini, limite di 25 MB | Già implementata | Riutilizzo del caricamento con prenotazione, dello Storage privato e dei collegamenti ai PDF dei computi |
| PDF nativo e OCR delle scansioni | Parziale | Elaborazione separata in coda, risultati per pagina, progresso persistente |
| Word, Excel, CSV, TXT e FatturaPA | Mancante | Nuovi formati nel medesimo bucket e lettura nel worker |
| Documenti → Tutti | Mancante | Registro che collega i documenti ai record originali. Vista Caricati per le azioni dell'archivio esistente |
| Ricerca nell'archivio | Parziale | Ricerca globale in campi, testo nativo, OCR e collegamenti. Filtri ed estratti paginati |
| Metadati e correzioni | Parziale | Campi editabili separati dai risultati dell'estrazione. Le rielaborazioni preservano le correzioni |
| Registrazioni gestionali | Parziale | Registrazione dei documenti già creati nei moduli e collegamenti ai record autorizzati |
| Coda, retry e storico | Mancante | Accodamento persistente, lease, retry e pannello di amministrazione |
| Isolamento e condivisioni | Già implementata per l'archivio precedente | Visibilità del registro basata sui record sorgente e sulle loro autorizzazioni. Le condivisioni esistenti continuano a usare i file originali |
| Backup e ripristino | Parziale | Esportazione del registro, dei testi e dei collegamenti. Ripristino aggiuntivo sui record sorgente già ripristinati |

## Migrazioni

Applicare in ordine nel progetto Supabase di collaudo, dopo un backup indipendente di database, Storage e utenti. Eseguire `supabase/verifica-schema.sql` prima e dopo l'aggiornamento. Per SQL Editor, `supabase/aggiorna-schema.sql` include i passaggi in una transazione e verifica l'impronta di partenza e di arrivo. Usare un solo metodo e mantenere allineata l'eventuale cronologia Supabase CLI.

| Migrazione | Effetto |
|---|---|
| 087 | Registro, contenuti, collegamenti, regole RLS e sincronizzazione dei record sorgente |
| 088 | Ricerca paginata e indici trigramma |
| 089 | Coda persistente, elaborazione, reindicizzazione e controllo amministrativo |
| 090 | Estensione dei formati nel bucket privato esistente |
| 091 | Ripristino conservativo dell'indice e dei metadati |

La 087 registra i documenti preesistenti senza leggere i file originali. Valutare durata e spazio degli indici su una copia rappresentativa prima di applicare le migrazioni al progetto reale.

## Variabili e pianificazione

- `NEXT_PUBLIC_SUPABASE_URL` e la chiave pubblicabile già usata dal progetto per le sessioni.
- `SUPABASE_SECRET_KEY` oppure `SUPABASE_SERVICE_ROLE_KEY` per il worker. Configurarla solo sul server.
- `CRON_SECRET` per autorizzare il worker. Riutilizzare la configurazione server già adottata per i cron esistenti.

Vercel invoca `GET /api/document-index-cron` una volta al giorno come recupero. Per un intervallo di cinque minuti, configurare un job Supabase con [attiva-indicizzazione-documenti.sql](../supabase/attiva-indicizzazione-documenti.sql) e le due voci Vault già usate per i promemoria. In alternativa impostare un solo scheduler frequente con la stessa richiesta autenticata. Verificare che ogni esecuzione elabori la coda, rispetti l'intervallo e non provochi richieste sovrapposte. Le autorizzazioni per il cron sono distinte da quelle degli utenti.

L'elaborazione è locale al worker e usa risorse Node.js. Le ricerche interrogano l'indice, le corrispondenze autorizzate e i dati collegati. Le trascrizioni integrali sono disponibili in dettaglio. La PWA usa la ricerca e l'indicizzazione online. La cache pubblica conserva solo gli asset già previsti dal service worker.

Per un originale che contiene dati sanitari o informazioni riservate, selezionare **Escludi dall’indicizzazione** durante il caricamento. L'esclusione vale prima che il worker possa leggere il file. È disponibile anche nei metadati dei documenti già registrati. L'esclusione revoca le condivisioni pubbliche esistenti. La ricerca usa fonti gestionali consentite e controlla i permessi dei collegamenti. La classificazione del contenuto di un file o di un campo a testo libero resta a carico di chi lo inserisce.

Il limite è di 25 MiB per originale, 1.000 pagine o sezioni per elaborazione e 24.000 caratteri per canale di testo per pagina. Il worker salva un checkpoint, può riprendere in una chiamata successiva e contrassegna gli estratti troncati come **Da verificare**. Il ripristino documentale da ZIP usa i record sorgente della stessa azienda già presenti. I testi vengono ripristinati quando la versione dell'estrattore e l'impronta dell'originale coincidono. La ricostruzione delle fonti e degli oggetti rimane parte del ripristino di database e Storage. Il pannello mantiene i limiti esistenti di 2 GiB per lo ZIP e 64 MiB per il JSON dei dati.

## Pubblicazione su autorizzazione

1. Partire dal ramo `recovery/documenti-ocr-ricerca`. Verificare prima la build, i ruoli e i percorsi Storage in un progetto Supabase separato con dati sintetici o autorizzati.
2. Controllare il piano delle query e i tempi con una copia rappresentativa. Verificare consumo CPU e memoria con PDF multipagina e scansioni e capacità di completare la coda entro l'intervallo previsto.
3. Eseguire il backup e confermare la procedura di ripristino. Applicare e verificare lo schema sul progetto di destinazione con autorizzazione esplicita.
4. Pubblicare la build con il worker in Node.js e le variabili server. Testare ricerca, originali, dettagli, modifica dei metadati, confronto fra due aziende e visibilità nel cestino.
5. Attivare la pianificazione frequente. Usare **Impostazioni → Indicizzazione documenti** per seguire stato, errori e retry, con attenzione al primo recupero dello storico.

## Rollback conservativo

Sospendere l'elaborazione dal pannello per le aziende interessate. Sospendere la pianificazione periodica con `select cron.unschedule('imprelio-indicizzazione-documenti');` quando è gestita da Supabase e rimuovere il cron Vercel corrispondente. Usare **Documenti → Caricati** per la consultazione e il download degli originali durante il ripristino del servizio. Conservare schema, metadati, trascrizioni e file privati. Se serve ripristinare una build precedente al nuovo registro, includere il supporto ai formati della 090 nella build di ripristino, altrimenti le righe con nuovi MIME possono impedire la lettura dell'archivio.

Per tornare integralmente allo schema 086, ripristinare separatamente il backup pre-aggiornamento e riconciliare gli originali e le scritture successive prima di cambiare progetto. Evitare uno script di rimozione in produzione che cancelli contenuti acquisiti dopo l'aggiornamento.

## Esito del collaudo locale

Sono passati la build di produzione, TypeScript, 266 test automatici e 9 controlli Chromium. Le prove browser usano Supabase simulato e verificano ricerca, pagine OCR, anteprima PDF, modifica dei metadati, cambio azienda, ruoli e assenza di dati documentali privati nella cache PWA. La prova del worker compilato esegue OCR reale e confronta l'impronta SHA-256 dell'originale. I test SQL coprono RLS, cestino, ripristino, code, duplicati e bozze. Il controllo `npm audit --omit=dev` non ha segnalato vulnerabilità note. Il progetto non prevede un comando lint. Sono stati eseguiti i controlli di sintassi JavaScript e `git diff --check`.

| Documenti | Ricerca ordinaria p95 | Ricerca ampia nel testo p95 | Ricerca ampia nei metadati p95 | Risposta massima |
|---|---:|---:|---:|---:|
| 10.000 | 91 ms | 67 ms | 50 ms | 7.533 byte |
| 50.000 | 147 ms | 132 ms | 51 ms | 7.533 byte |

Il [benchmark ripetibile](../scripts/benchmark-ricerca-documenti.mjs) usa PostgreSQL 17.12 isolato, dieci sessioni simultanee, due pagine per documento e cento documenti di un’altra azienda. Le misure riguardano il database e il corpo della risposta SQL. L'elaborazione OCR è indipendente dalla ricerca. Latenza Internet, tempi e risorse su Supabase e Vercel, dati reali e Safari su dispositivi fisici richiedono il collaudo di pubblicazione.

# Imprelio

Imprelio è il gestionale operativo per i cantieri e gli interventi di ponteggio. Ogni cliente può avere più cantieri. Dalla scheda cantiere si accede ai movimenti di magazzino, al personale, ai documenti e ai computi metrici collegati.

## Avvio

Con Node.js 22.13 o superiore:

```sh
npm ci
npm run dev
```

Senza configurazione Supabase, l’app si avvia in modalità dimostrativa. Le modifiche alla demo restano nel browser. Il comando `npm run build && npm start` avvia la build di produzione.

## Dati condivisi e accessi

1. Avvia Supabase locale dalla radice del progetto con la CLI (`supabase start`) oppure usa un progetto Supabase dedicato. Per un progetto Cloud gestito con la CLI, esegui `supabase link --project-ref <project-ref>`, controlla `supabase migration list --linked` e l’anteprima `supabase db push --dry-run`. Per aggiornare, applica le migrazioni in ordine prima della distribuzione dell’app. Se hai installato da SQL Editor, usa la [verifica dello schema](#verifica-del-database-supabase) per identificare gli oggetti già presenti prima di applicare file SQL.
2. Copia `.env.example` in `.env.local`. Compila URL e chiave pubblicabile Supabase e aggiungi la chiave segreta lato server per gli inviti. In locale è possibile usare la chiave `service_role` della CLI se non è disponibile una chiave segreta. Su Vercel l’app usa automaticamente il dominio di produzione. Imposta `IMPRELIO_SITE_URL` soltanto per un dominio personalizzato o un ambiente non Vercel.
3. In Supabase Auth imposta **Site URL** allo stesso indirizzo di `IMPRELIO_SITE_URL` e aggiungi `<URL dell’app>/auth/conferma` ai redirect ammessi. Per il collaudo con l’app sul proprio computer, usa `http://localhost:3000`. Disattiva le iscrizioni pubbliche e carica i [template per inviti e link di accesso](supabase/templates/). Il servizio email predefinito di Supabase Cloud consegna solo agli indirizzi del team del progetto. Configura SMTP prima di invitare utenti esterni al team.
4. Crea il primo utente confermato con una password da **Authentication → Users**. Nel SQL Editor esegui [bootstrap-admin.sql](supabase/bootstrap-admin.sql) dopo aver impostato il suo indirizzo e il nome dell’azienda. Ripetere il comando con lo stesso amministratore è sicuro. Se esiste un’azienda omonima con altri accessi, il comando si ferma.

L’amministratore accede con email e password. Al primo invito il coordinatore sceglie e conferma la password, poi può rientrare dal login aziendale. In locale le email di invito si leggono su Mailpit, sulla porta 54324. Da **Gestione accessi**, l’amministratore invita i coordinatori e può disattivare o riattivare i relativi profili aziendali.

### Recupero password via email

Dal login seleziona **Password dimenticata?**, inserisci l’email del tuo profilo e attendi il messaggio. Apri **Scegli una nuova password** dall’email, inserisci la nuova password due volte e torna al login. Il link è monouso. È possibile aprirlo anche su un dispositivo diverso. Gli account interni con indirizzo `.local` richiedono l’assistenza dell’amministratore. Per una demo senza casella accessibile, il proprietario usa il reset da **Aziende e utenti**.

Per attivare il flusso su Supabase Cloud, verifica che **Authentication → URL Configuration → Site URL** contenga il dominio dell’app senza slash finale, per esempio `https://app.imprelio.it`. Una volta pubblicata su Vercel la pagina `/auth/reimposta-password`, aggiorna in **Authentication → Email Templates → Reset Password** l’oggetto con «Reimposta la password di Imprelio» e incolla il [template di recupero](supabase/templates/recovery.html). La consegna usa lo SMTP già configurato in Supabase Auth e la validità segue la scadenza OTP di quel progetto. Verifica l’invio su una casella aziendale di prova, l’apertura del link e il rientro con la nuova password. In locale il template viene caricato dalla CLI e la posta rimane in Mailpit.

Da **Impostazioni → Account → Cambia password**, inserisci la password attuale e conferma quella nuova. Dopo il salvataggio, accedi di nuovo. Puoi usare questo percorso anche con un account interno `.local` o senza una casella email attiva.

Con la migrazione 086, un amministratore apre **Gestione accessi → Utenti → Invia link di recupero** accanto al profilo del collaboratore attivo. Il link arriva all’indirizzo confermato in Supabase Auth. Il collaboratore sceglie la nuova password dallo stesso modulo del recupero autonomo. La password vale per tutte le aziende a cui il suo account è associato.

Dopo la [migrazione 023](supabase/migrations/202611180023_supervisione_aziende.sql), esegui [bootstrap-platform-admin.sql](supabase/bootstrap-platform-admin.sql) per abilitare il proprietario di Imprelio già confermato in Supabase Auth. Da **Gestione accessi → Aziende e utenti** il proprietario può consultare le aziende del progetto Supabase, i relativi utenti e i conteggi per sezione. La delega è personale e controllata nel database. Per usare `admin@imprelio.it`, crea e conferma quell’account in Auth e imposta il suo indirizzo nel bootstrap. Un proprietario con la sola delega di piattaforma apre direttamente **Aziende e utenti** dopo il login.

Dalla migrazione 055, **Account attivi** mostra gli accessi confermati e abilitati con l’azienda associata. Cerca per email o nome azienda. **Account demo** comprende Ponteggi SRLS e Ponteggi Tubolari con gli indirizzi demo concordati e gli utenti con `imprelio_demo: true` nei metadati applicativi di Supabase Auth. Apri una riga per consultare i conteggi dell’azienda, incluse le dotazioni del Programma e il Registro ponteggi, mantenendo l’azienda di lavoro selezionata.

Con la migrazione 085, il proprietario delegato (`admin@imprelio.local` o `admin@imprelio.it`) può preparare l’accesso di uno specifico profilo demo. In **Aziende e utenti → Account demo** apri l’account e scegli **Crea primo accesso** oppure **Reimposta password** accanto alla sua email. Conferma, copia il link e consegnalo direttamente al destinatario. Aprendo il link può scegliere e confermare la password, poi accedere con l’email della demo. Il link è monouso, dura al massimo 30 minuti e non richiede l’invio di email. Durante un reset la password precedente resta utilizzabile fino al salvataggio della nuova.

Prima del primo login, la scheda propone la creazione anche quando Supabase ha generato automaticamente una credenziale per il profilo. Se una password è già stata consegnata manualmente, l’utente può accedere subito con quella. Il comando opera sugli account demo confermati, abilitati e dedicati a una sola azienda. Un account collegato o già invitato con invito valido a un’altra azienda è escluso perché la password Supabase vale per tutta l’identità. Configura sul server `SUPABASE_SECRET_KEY` e l’indirizzo pubblico `IMPRELIO_SITE_URL`. [Migrazione 085](supabase/migrations/202611180085_password_profili_demo.sql)

Da **Gestione accessi → Utenti → Modifica profilo**, gli amministratori possono impostare un alias e un’icona per il profilo di ciascun membro della propria azienda. La personalizzazione appare in Gestione accessi e nel menu del profilo del membro. Per usare il nome predefinito lascia vuoto l’alias. Per ripristinare l’icona seleziona **Iniziali**. Il salvataggio in produzione richiede la [migrazione 032](supabase/migrations/202611180032_profili_membri.sql).

Da **Gestione accessi**, l’amministratore può assegnare i profili Gestore del personale, Gestore cantieri, Contabilità, Capo magazziniere e Capocantiere. Per il capocantiere seleziona uno o più cantieri oppure tutti. L’ufficio personale e gli amministratori possono confermare presenze e rettificare assenze. [Migrazione 058](supabase/migrations/202611180058_permessi_operativi.sql)

Le policy RLS limitano le letture all’azienda. Le scritture passano da funzioni PostgreSQL che verificano l’accesso. Le chiavi esterne composte impediscono di collegare schede di aziende diverse. I nuovi cantieri richiedono un cliente. Puoi assegnare un cliente ai cantieri precedenti che ne erano privi.

Da **Gestione accessi → Cronologia delle modifiche**, gli amministratori possono confrontare i valori precedenti e successivi di assegnazioni, listini, documenti e anagrafiche, con autore e data. Lo storico parte dall’applicazione della [migrazione 063](supabase/migrations/202611180063_cronologia_modifiche.sql).

Il magazzino calcola le giacenze dai carichi e dagli scarichi registrati. Fatture, ordini e DDT sono registri interni. Il computo calcola le quantità a partire dalle misure e gli importi dai prezzi unitari.

Da **Bilanci e conti → Consuntivo cantieri** o dalla scheda cantiere, amministratori e contabilità possono confrontare budget, importi fatturati al netto IVA e costi delle ore confermate. Imposta tariffe del personale per data di decorrenza. Le ore senza tariffa restano evidenziate. [Migrazione 061](supabase/migrations/202611180061_consuntivo_cantieri.sql)

Dalla scheda di un **Cantiere**, apri **Personale assegnato** per pianificare squadre interne o esterne, operai e dipendenti già presenti in **Personale e squadre**. In ogni assegnazione puoi salvare più periodi con date di inizio e fine incluse e aggiungerne altri in seguito da **Modifica**. Le ore effettivamente lavorate si registrano in **Presenze**. In Supabase la pianificazione richiede la [migrazione 021](supabase/migrations/202611180021_assegnazioni_personale.sql).

Dalla scheda di una squadra apri **Componenti** per registrare chi ne fa parte e le date di ingresso e uscita. L’ultimo giorno in squadra è incluso. Se la stessa persona rientra in squadra in un secondo momento, aggiungi un nuovo periodo per mantenere lo storico. Nominativi e periodi richiedono la [migrazione 057](supabase/migrations/202611180057_componenti_squadre.sql).

Apri **Operatività → Programma** per organizzare la settimana da lunedì a domenica. Scegli il cantiere e assegna personale, attrezzature o mezzi per l’intera giornata oppure per più fasce orarie. Dopo aver compilato una coppia inizio/fine, usa **Aggiungi orario** per aggiungerne un’altra. Seleziona un’assegnazione per modificarla. Le assegnazioni del personale sono condivise con **Cantieri**, quelle dei mezzi con **Magazzino**. Per un veicolo, Imprelio propone l’unico destinatario previsto oppure ti chiede di sceglierlo. Se manca il personale in programma, puoi aggiungere la persona o squadra e il mezzo nello stesso salvataggio. Gli avvisi mostrano le prenotazioni che si sovrappongono e, quando disponibile, chi le ha registrate. La disponibilità delle attrezzature è indicativa e i movimenti effettivi si registrano in **Magazzino**. Il Programma richiede una connessione e lo schema Supabase aggiornato alla 065 per il controllo con il Calendario.

In **Nuova assegnazione → Personale e squadre**, dopo aver scelto le persone o le squadre puoi abbinare più attrezzature e un veicolo per lo stesso cantiere, giorno e orari. Con più persone o squadre selezionate, indica il destinatario di ogni risorsa. Tutte le assegnazioni vengono salvate insieme. [Migrazione 064](supabase/migrations/202611180064_attrezzature_multiple_programma.sql)

In **Agenda → Calendario**, scegli persone, squadre, attrezzature e veicoli e inserisci gli orari. **Calendario** e **Programma** bloccano doppie assegnazioni di persone e veicoli, mezzi fuori uso o in manutenzione, attrezzature indisponibili e quantità insufficienti. Il Programma e un intervento dello stesso cantiere possono descrivere lo stesso impiego. Quando l’inserimento è bloccato, **Vai alla modifica** conserva la bozza e **Annulla inserimento** chiude il modulo.

Con un’assenza parziale registrata puoi correggere l’orario oppure scegliere **Continua con disponibilità ridotta**. La persona, anche se assegnata tramite squadra, è esclusa solo durante la fascia indicata. Le proposte di presenza mantengono le ore effettivamente assegnate e richiedono la conferma dell’operatore. Un’assenza che copre tutta l’assegnazione blocca il salvataggio. Il controllo completo richiede lo [schema 070](supabase/aggiorna-schema.sql).

Da **Cantieri → Registro ponteggi e noleggi**, registra una zona o facciata, la superficie e le date di montaggio e smontaggio. Per i ponteggi a noleggio indica inizio, scadenza e, se disponibile, la tariffa mensile al m². Il registro evidenzia i noleggi prossimi alla scadenza e conserva le proroghe. Dallo schema 083 il **Centro notifiche** raccoglie queste scadenze per i cantieri accessibili e apre la scheda della facciata interessata. Il canone mensile è indicativo. Le schede rimosse si recuperano dalla vista **Rimossi** del registro. Il salvataggio su Supabase richiede la migrazione 052.

In **Magazzino → Assegnazioni veicoli** puoi assegnare un veicolo a una squadra interna o esterna, a un operaio, a un dipendente o direttamente a un cantiere. Con la [migrazione 024](supabase/migrations/202611180024_fasce_orarie_veicoli.sql) puoi combinare giornate intere, intervalli continui con date e orari e fasce ripetute nei giorni scelti. I periodi salvati con le sole date occupano anche la giornata finale. Il database verifica disponibilità e manutenzione nel fuso Europe/Rome.

Nella scheda di un articolo di categoria **Veicoli**, attiva **Manutenzione (meccanico)** e imposta le date. Il mezzo risulta **Fuori uso** nei giorni del fermo e torna allo stato impostato sulla scheda il giorno successivo. Se il fermo si sovrappone a un’assegnazione già registrata, riprogramma l’assegnazione prima di salvare. Da **Assegnazioni veicoli** puoi seguire i periodi di manutenzione. Per le attività di cantiere usa **Agenda → Calendario** e aggiungi un intervento nella data o fascia oraria prevista.

Da **Magazzino → Veicoli** puoi creare un mezzo con targa, matricola, categoria, posizione e note. Apri **Scheda veicolo** per consultare scadenze, periodi di assegnazione e ultima posizione registrata. La [migrazione 016](supabase/migrations/202611180016_registro_veicoli.sql) abilita il registro di utilizzo e gli interventi ordinari e straordinari. Registra gli utilizzi effettivi con operatore, periodo e cantiere o luogo. Per riservare un periodo di fermo, usa **Manutenzione (meccanico)** nell’anagrafica del mezzo.

Ogni mezzo ha una scheda individuale. Carichi, scarichi e scorte riguardano materiali, attrezzature e altri articoli di magazzino. La [migrazione 020](supabase/migrations/202611180020_veicoli_senza_giacenza.sql) archivia gli eventuali vecchi movimenti legati a veicoli, conservandoli nello storico di **Movimenti → Archiviate**.

La [migrazione 010](supabase/migrations/202611180010_presenze.sql) abilita **Presenze** per dipendenti e operai. Dal calendario o dall’anagrafica seleziona un giorno e registra il lavoro in cantiere, magazzino o ufficio oppure un’assenza. Con la [migrazione 022](supabase/migrations/202611180022_presenze_multiple.sql) puoi selezionare più persone e aggiungere più fasce orarie nella stessa giornata. Scegli il luogo di lavoro per ciascuna fascia. Per le assenze puoi indicare fasce orarie o la giornata intera. Il salvataggio applica tutte le fasce a ogni persona selezionata e verifica eventuali sovrapposizioni prima di confermare l’intero gruppo. **Statistiche** riepiloga le ore registrate per persona e luogo.

Da **Presenze → Esporta o stampa presenze** scegli il riepilogo giornaliero, settimanale o mensile. La settimana va da lunedì a domenica. Il CSV contiene una riga per fascia e la stampa A4 raggruppa le registrazioni per persona. Il browser permette di salvare la stampa come PDF.

Con **Presenze → Verifica mese**, l’ufficio può rivedere le fasce ricavate dal Programma e dagli interventi, correggerle e confermarle anche in gruppo. Le fasce future o ancora in corso sono **Previste**. Al termine di ogni fascia, considerando l’ora italiana, le ore passano **Da confermare**. Imprelio unisce le fasce sovrapposte nello stesso cantiere, conserva le pause e chiede una verifica per ore contemporanee in cantieri diversi. Il consuntivo, le statistiche e le stampe usano le registrazioni confermate. Dalla scheda di una squadra puoi indicare i componenti e le date di appartenenza. [Proposte di presenza](supabase/migrations/202611180060_proposte_presenze.sql) · [Componenti squadre](supabase/migrations/202611180057_componenti_squadre.sql)

Una giornata senza registrazioni lascia la persona selezionabile nel Programma. Le ferie, i permessi, la malattia e le altre assenze registrate valgono anche per chi è assegnato tramite una squadra. Un turno interamente coperto dall’assenza è bloccato. Per un’assenza parziale confermata, le proposte di presenza escludono la fascia indicata. Chi gestisce il personale può rettificare le registrazioni. La rettifica di una malattia richiede una conferma aggiuntiva. [Migrazione 059](supabase/migrations/202611180059_disponibilita_personale.sql)

In un intervento puoi indicare fine e nominativi delle persone o delle squadre. Gli appuntamenti con dati mancanti restano salvabili e compaiono anche nella campanella e nel Centro notifiche, con un collegamento per completarli. [Migrazione 056](supabase/migrations/202611180056_interventi_presenze.sql)

La [migrazione 011](supabase/migrations/202611180011_scadenze_operai.sql) abilita **Personale e squadre → Operai → Scadenze**. Registra visite mediche, certificazioni o altre scadenze con la data di completamento, la scadenza o entrambe. Le voci in scadenza entro 30 giorni e quelle già scadute sono evidenziate. Puoi archiviare e ripristinare le registrazioni. Lo storico degli operai archiviati è consultabile in sola lettura.

Da **Notifiche** segui gli interventi dell’Agenda entro 7 giorni e le scadenze di fatture, ordini e operai entro 30 giorni, con i ritardi ancora aperti. Il centro mostra anche computi in bozza o in revisione, computi approvati di recente e preventivi PDF appena salvati. La [migrazione 012](supabase/migrations/202611180012_notifiche.sql) aggiunge i PDF in attesa di preventivo. Imprelio confronta il nome del file e il cantiere con i preventivi salvati e cestinati. Gli avvisi si aggiornano all’apertura della sezione e premendo **Aggiorna**.

In **Computi metrici → Preventivo da PDF** puoi salvare un listino con codice o parole nel titolo, unità di misura, tipo di prezzo e durata inclusa. Il PDF viene letto nel browser. Il lettore riconosce i due formati dei computi campione con testo selezionabile, fino a 25 MB, 100 pagine e 350 voci. Puoi correggere le voci ambigue o escluderle esplicitamente, poi salvare il preventivo per il cantiere e stamparlo in PDF. Il salvataggio conserva le voci selezionate e i prezzi applicati.

Da **Preventivi da PDF**, seleziona un cantiere e premi **Salva PDF originale** per aggiungere il documento all’**Archivio computi PDF**. Puoi salvare il file mentre stai ancora rivedendo il preventivo. La migrazione 006 crea il bucket privato e abilita l’accesso ai PDF per i membri dell’azienda.

In **Documenti → Tutti**, cerca nei documenti caricati, nelle schede gestionali e nei record collegati. Apri un risultato per consultare i metadati, l’originale e le pagine estratte. **Importa documento** accetta PDF, JPG, PNG, WebP, DOCX, XLSX, CSV, TXT e FatturaPA XML fino a 25 MB. Il salvataggio conserva l’originale nel bucket privato e la coda estrae il testo, con OCR per le scansioni e le immagini. La vista **Caricati** mantiene le funzioni dell’archivio precedente. Nella demo, l’archivio PDF e immagini funziona nel browser. Per schema, pianificazione e ripristino consulta la [guida dell’archivio documentale](docs/archivio-documenti.md).

In **Archivio documenti** e **Archivio computi PDF**, **Condividi** crea e copia un link pubblico senza scadenza all’originale. Chiunque abbia il link può aprire, scaricare e stampare il file senza un account Imprelio. Da **Condivisione avanzata → Link attivi** puoi revocare il link semplice. La funzione usa la [migrazione 030](supabase/migrations/202611180030_condivisione_documento_semplice.sql) e `SUPABASE_SECRET_KEY` lato server. In produzione, imposta `IMPRELIO_SITE_URL` sul dominio pubblico dell’app per generare link con l’indirizzo corretto. La demo conserva i file nel browser.

**Condivisione avanzata** permette di scegliere 24 ore, 7 giorni o una condivisione senza scadenza. Puoi inviare l’originale oppure mostrare un’anteprima filigranata del PDF o della foto. La verifica con codice email è obbligatoria per i link avanzati senza scadenza. Da **Link attivi** puoi revocare le condivisioni. Le catture dello schermo restano possibili. Per attivare le opzioni avanzate esegui la [migrazione 029](supabase/migrations/202611180029_condivisioni_documenti_avanzate.sql) e configura `SUPABASE_SECRET_KEY` lato server.

Per inviare i codici email configura `RESEND_API_KEY`, `IMPRELIO_SHARE_FROM_EMAIL` con un mittente verificato in Resend e `IMPRELIO_SHARE_VERIFICATION_SECRET` con un segreto casuale di almeno 32 byte. Puoi generare quest’ultimo con `openssl rand -hex 32`. Usa variabili lato server su Vercel.

Da **Impostazioni → Segnalazioni** gli utenti inviano bug e suggerimenti. Imprelio registra gli invii e avvisa `supporto@doublen.it` tramite Resend. Con la [migrazione 079](supabase/migrations/202611180079_privacy_segnalazioni.sql), l’email delle nuove segnalazioni contiene categoria e riferimento. Titolo e descrizione restano consultabili dagli amministratori della piattaforma nel gestionale. I tentativi già iniziati conservano il formato originale per permettere al provider di riconoscere i reinvii.

Su Vercel configura `RESEND_API_KEY` e un mittente verificato in `IMPRELIO_FEEDBACK_FROM_EMAIL`. Se quest’ultimo è vuoto, l’app usa `IMPRELIO_SHARE_FROM_EMAIL`. La coda usa `SUPABASE_SECRET_KEY`. Dopo aver configurato in Vault dominio e `CRON_SECRET` come per i promemoria, esegui [Attiva recupero segnalazioni](supabase/attiva-recupero-segnalazioni.sql) per ritentare ogni cinque minuti. Il cron giornaliero Vercel resta disponibile come recupero aggiuntivo. Verifica nel collaudo la consegna nella casella di supporto e che tentativi ripetuti producano una sola email. Definisci con il supporto i tempi di conservazione dei ticket e delle email nella casella condivisa.

**Statistiche** riepiloga l’operatività e gli importi delle fatture per periodo e cantiere. **Bilanci e conti** comprende il bilancio gestionale dalle fatture e il registro dei conti, abilitato dalla migrazione 007. Per ottenere un estratto conto, inserisci il saldo iniziale del conto e registra le entrate e le uscite. Il riepilogo, il resoconto fatture e l’estratto conto si possono scaricare in CSV.

Dalla migrazione 075, archiviare una fattura da saldare o saldata la mantiene nei resoconti. Per escludere una scheda registrata per errore, imposta **Annullata nel gestionale** e indica il motivo. Imprelio registra il cambio in cronologia. Per uno storno fiscale usa la procedura del tuo sistema contabile.

La campanella vicino all’account mostra il numero degli **avvisi urgenti attivi** dell’azienda. Le scadenze e gli interventi ancora aperti diventano urgenti il giorno previsto, secondo la data di Roma. Apri la campanella per vedere gli avvisi in evidenza e accedere al **Centro notifiche**. In **Cronologia** trovi gli avvisi rilevati all’apertura del pannello o del Centro e gli eventi già ricostruibili dalle schede. La [migrazione 015](supabase/migrations/202611180015_cronologia_notifiche.sql) salva la cronologia per utente e azienda. Le scadenze di assicurazione, bollo, revisione e tagliando compaiono tra gli avvisi a partire da 30 giorni prima della data indicata nella scheda del veicolo.

Su telefono i widget della **Dashboard** adattano l’altezza al contenuto. Il Calendario mostra fino a otto interventi e il collegamento al calendario completo. Da **Personalizza → Configura widget → Altezza su telefono** puoi scegliere anche **Standard** o **Doppia** per il singolo widget. La preferenza è salvata nel browser per profilo e azienda.

Con la migrazione 008, puoi eliminare un intervento dalla sua scheda in **Agenda** o **Calendario**, e un preventivo dalla lista **Preventivi salvati**. Dopo la conferma, Imprelio conserva la scheda nel cestino e mostra **Ripristina** per circa tre secondi. Il timer si ferma mentre il cursore o il focus sono sulla notifica.

Applica le migrazioni [013](supabase/migrations/202611180013_cestino_schede.sql) e [014](supabase/migrations/202611180014_cestino_controlli.sql) per usare **Elimina** su schede attive e archiviate di magazzino, personale, documenti, computi e scadenze operai, oltre a clienti, cantieri e PDF originali. Dal menu **Cestino** puoi ripristinare le schede anche dopo la chiusura dell’avviso. La [migrazione 018](supabase/migrations/202611180018_cestino_rls.sql) abilita RLS nella tabella privata del cestino. La [migrazione 019](supabase/migrations/202611180019_cestino_documenti.sql) estende eliminazione e ripristino ai nuovi documenti importati, conservando lo stesso file originale. Un cantiere eliminato conserva i collegamenti storici e i relativi interventi tornano disponibili quando lo ripristini. Prima di eliminare un cliente, riassegna o elimina i cantieri collegati. Le eliminazioni di magazzino rispettano i controlli sulle giacenze e sui movimenti attivi.

## BETA prezzario Marche

Dopo la [migrazione 026](supabase/migrations/202611180026_prezzario_regionale.sql), imposta la **Regione** del cantiere o selezionala nella revisione del preventivo. Il confronto mostra l’edizione, il codice e i prezzi per singola voce. **Applica prezzo regionale** salva anche la provenienza della scelta.

Scarica `File 4.xlsx` dal [portale ufficiale Regione Marche](https://www.regione.marche.it/Regione-Utile/Edilizia-e-Lavori-Pubblici/Prezzario-regionale-lavori-pubblici). Il comando convalida il file e genera una transazione per caricare il catalogo come bozza.

```sh
python3 scripts/importa-prezzario-marche.py '/percorso/File 4.xlsx' > /tmp/prezzario-marche.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f /tmp/prezzario-marche.sql
```

Per pubblicare la stessa edizione, ripeti il comando di generazione aggiungendo `--pubblica --riferimento-riuso '<riferimento verificato>'` e applica la transazione risultante. Il riferimento documenta le condizioni di riuso confermate per il catalogo. Abilita la BETA per l’UUID dell’azienda scelta dal SQL Editor.

```sql
insert into imprelio_private.regional_pricing_beta (organization_id)
values ('<uuid azienda>'::uuid) on conflict do nothing;
```

## Impostazioni

Dal menu principale o dal profilo, **Impostazioni** consente di scegliere tema, colori, carattere, dimensione e peso del testo. In **Scorciatoie** puoi riordinare le funzioni del dock, aggiungerle, rimuoverle o nascondere il dock. Il browser conserva queste preferenze per profilo e azienda.

Gli amministratori possono aggiornare l’**Anagrafica aziendale** dopo aver applicato la [migrazione 027](supabase/migrations/202611180027_company_settings.sql). Con la [migrazione 028](supabase/migrations/202611180028_regional_catalog_settings.sql), **Prezzari regionali** verifica il file ufficiale Marche 2026, gestisce le fonti per altre regioni e importa CSV con intestazione `codice;descrizione;unita;prezzo`. Le edizioni importate dall’azienda compaiono nella ricerca dei preventivi della stessa azienda.

In **Impostazioni → Azienda → Logo e nome del menu laterale**, un amministratore può personalizzare il riquadro in fondo al menu per tutti i membri. Il logo accetta PNG, JPG e WebP fino a 2 MB. Per attivare il salvataggio su Supabase applica la [migrazione 031](supabase/migrations/202611180031_organization_branding.sql).

**Backup** scarica uno ZIP con dati operativi, anagrafica, preferenze del browser, allegati disponibili e un manifesto. Dalla [migrazione 075](supabase/migrations/202611180075_contabilita_archivio_backup.sql) l’export da Supabase include anche budget, costi orari e decisioni sulle proposte presenze. Il manifesto elenca le sorgenti e gli allegati eventualmente assenti.

Da **Impostazioni → Backup → Verifica e ripristina backup**, l’amministratore può verificare il manifesto, i conteggi e l’integrità degli allegati direttamente nel browser. Può aggiungere clienti, cantieri e interventi assenti alla stessa azienda di origine. Dallo [schema 080](supabase/aggiorna-schema.sql), anteprima e conferma controllano duplicati, riferimenti e disponibilità. Un intervento ancora operativo che richiede risorse occupate o indisponibili resta escluso dal ripristino. La verifica supporta ZIP Imprelio fino a 2 GB. Il ripristino di queste tre categorie supporta fino a 1.000 voci per categoria e 2 MB di dati per richiesta. Per gli altri archivi e gli allegati è disponibile l’anteprima.

Per una prova di ripristino completo, recupera il backup di Supabase in un ambiente isolato e abbinalo alla copia di Storage dello stesso periodo. Controlla schema e ruoli, confronta conteggi e hash degli originali e verifica ore, budget e margine di un mese campione. Registra la data dell’ultima copia utilizzabile e il tempo richiesto per il ripristino.

## App installabile, consultazione offline e notifiche push

Apri **Impostazioni → App e dispositivi** dal dominio HTTPS. Il pulsante di installazione compare sui browser che lo supportano. Su iPhone usa **Condividi → Aggiungi alla schermata Home**. In locale prova il service worker con `npm run build` e `npm start` su localhost.

Per il pilota, applica l’aggiornamento dello schema nell’ambiente di test e verifica che la query restituisca `OK` prima di avviare l’app candidata. La consultazione offline e le notifiche push si abilitano separatamente per azienda. [Aggiornamento](supabase/aggiorna-schema.sql) · [Verifica](supabase/verifica-schema.sql)

- Per l’offline, l’utente richiede l’autorizzazione dal dispositivo personale. L’amministratore approva la richiesta in **App e dispositivi**. L’utente sceglie una passphrase e prepara la copia cifrata. La copia resta consultabile per 24 ore dall’ultima preparazione e include i moduli autorizzati. Aggiornala prima di uscire dalla copertura.
- Offline sono disponibili ricerca, filtri e dettagli in sola lettura. I PDF e le foto già aperti negli archivi restano visibili nella stessa scheda finché i file rimangono in memoria. Un ricaricamento o la chiusura della scheda svuota la memoria. Gli altri allegati appaiono disabilitati.
- Dallo schema 084, anche gestori dei cantieri e capicantiere possono richiedere l’autorizzazione per consultare offline il **Programma**. La copia raggruppa per cantiere persone, fasce, mezzi e attrezzature assegnate per i due giorni dalla data italiana di sincronizzazione. Controlla l’orario di aggiornamento nella schermata offline. Al capocantiere rimangono disponibili i soli cantieri autorizzati. Se l’amministratore cambia l’elenco, la copia viene invalidata alla successiva verifica online.
- Tornando online, Imprelio verifica sessione, azienda e autorizzazione. Una revoca può raggiungere il dispositivo al successivo contatto col server. Disattivare la funzione per l’azienda revoca tutte le autorizzazioni. Disconnettersi da Imprelio elimina le copie locali.
- Per i push, genera una coppia di chiavi con `npx web-push generate-vapid-keys --json` e un segreto con `openssl rand -hex 32`. Compila `IMPRELIO_VAPID_PUBLIC_KEY`, `IMPRELIO_VAPID_PRIVATE_KEY`, `IMPRELIO_VAPID_SUBJECT` e `CRON_SECRET` nelle variabili Vercel. Il mittente VAPID deve essere un contatto `mailto:` valido o un URL HTTPS. Conserva lato server la chiave privata e il segreto del cron.
- L’amministratore abilita il push per l’azienda e ciascun utente conferma il permesso nel browser, poi sceglie le categorie da ricevere. Su iPhone la web app deve essere installata sulla Home e iOS deve supportare Web Push (16.4 o successivo).
- Vercel verifica gli urgenti ogni giorno alle 07:00 UTC, cioè 08:00 in inverno e 09:00 in estate a Roma. Cambiare le chiavi VAPID richiede la riattivazione delle sottoscrizioni.

### Promemoria degli interventi programmati

Gli interventi **Programmati** con data e ora possono generare una push cinque minuti prima dell'inizio. Gli utenti devono attivare le notifiche sul dispositivo e selezionare **Interventi e agenda**. L'invio usa il fuso orario Europe/Rome per la data e l'ora del calendario. La ricezione dipende anche dalla connessione e dal servizio push del dispositivo.

Dallo schema 081, **Impostazioni → App e dispositivi** indica l’esito e l’ora dell’ultimo controllo del servizio promemoria. L’iscrizione del telefono ha uno stato separato. Toccare la notifica apre l’intervento in Agenda dopo l’eventuale accesso.

1. Applica l'aggiornamento dello schema e distribuisci la versione dell'app che espone l'indirizzo `/api/pwa/push/reminders`.
2. Nel progetto Supabase, esegui [verifica-promemoria-agenda.sql](supabase/verifica-promemoria-agenda.sql) per vedere quali prerequisiti mancano. In **Vault**, usa `imprelio_reminders_site_url` per il dominio di produzione, per esempio `https://app.imprelio.it`, e `imprelio_reminders_cron_secret` per il valore già presente in `CRON_SECRET` su Vercel.
3. Esegui [attiva-promemoria-agenda.sql](supabase/attiva-promemoria-agenda.sql) dall’SQL Editor di Supabase. Lo script abilita le estensioni Cron e pg_net e registra il job `imprelio-promemoria-agenda` ogni minuto. Ripeti lo script con lo stesso ruolo SQL se devi aggiornare il job. Usa il dominio HTTPS diretto per raggiungere la versione pubblicata.
4. Attendi due minuti e ripeti la verifica con lo stesso ruolo. Cerca `ACCODAMENTO_HTTP_OSSERVATO` per `imprelio-promemoria-agenda`. Se hai attivato anche il recupero delle segnalazioni, attendi fino a cinque minuti e controlla la sua riga. La query restituisce anche i tentativi falliti degli ultimi 15 minuti. Puoi consultare la cronologia in **Cron → Jobs**.
5. Nei log di Vercel, filtra per `/api/pwa/push/reminders` e controlla che arrivi una risposta `200` al minuto. Una risposta `401` richiede di verificare che Vercel e Vault abbiano lo stesso `CRON_SECRET`. Una risposta `503` va verificata insieme al messaggio nei log del server. Durante un tentativo vengono registrati solo i conteggi di notifiche esaminate, inviate, scadute e fallite. Lo stato di Supabase indica l’accodamento HTTP, mentre il conteggio `sent` indica che il provider ha accettato l’invio.
6. Dal profilo di prova, con **Interventi e agenda** attivo, crea un intervento programmato per almeno dieci minuti dopo. Chiudi la PWA e verifica il recapito vicino ai cinque minuti di anticipo, con una tolleranza fino a un minuto per il controllo periodico. Apri la notifica e verifica intervento, giorno e azienda in Agenda. Ripeti su Android e iPhone e annota eventuali ritardi separando l’accettazione del provider dalla ricezione sul dispositivo.

Se usi uno scheduler esterno al posto di Supabase Cron, fagli eseguire ogni minuto `GET /api/pwa/push/reminders` con l’header `Authorization: Bearer <CRON_SECRET>`. Mantieni un solo scheduler attivo per il promemoria. Per sospendere dal progetto Supabase il job documentato, usa `select cron.unschedule('imprelio-promemoria-agenda');` con il ruolo che lo ha attivato.

I selettori per azienda, le misure del pilota e i risultati del collaudo sono nella [guida alle prestazioni](docs/prestazioni.md).

## Verifica del database Supabase

Apri il progetto corretto in Supabase, entra in **SQL Editor → New query** ed esegui tutto il contenuto di [verifica-schema.sql](supabase/verifica-schema.sql). La query legge i cataloghi PostgreSQL e le impostazioni dei bucket. Riconosce gli schemi dalla migrazione 011 anche se hai applicato i file a mano dal SQL Editor.

- **OK** indica che lo schema corrisponde all’ultima migrazione del repository.
- **AGGIORNAMENTO_DISPONIBILE** mostra `migrazione_rilevata` e la lista `migrazioni_da_applicare` in ordine. Apri una nuova query ed esegui tutto il file [aggiorna-schema.sql](supabase/aggiorna-schema.sql). Il pacchetto verifica di nuovo lo schema, applica le sole migrazioni mancanti in una transazione e controlla il risultato prima di completare l’aggiornamento.
- **SCHEMA_DA_VERIFICARE** indica che nessuna versione nota corrisponde allo schema rilevato. La colonna `differenze` mostra gli oggetti da confrontare con la versione attesa. In questo caso il pacchetto di aggiornamento si ferma prima di applicare migrazioni.

Puoi eseguire lo stesso controllo dalla radice del repository con il client `psql`. Copia host, porta e utente da **Connect → Session pooler**. La password del database viene richiesta al terminale.

```sh
PGSSLMODE=require psql -X -W -h '<host Session pooler>' -p 5432 \
  -U 'postgres.<project-ref>' -d postgres -v ON_ERROR_STOP=1 \
  -f supabase/verifica-schema.sql
```

Il confronto copre colonne, vincoli, indici, funzioni, trigger, permessi dei ruoli applicativi, policy e configurazione dei bucket. I bootstrap degli amministratori e l’importazione dei dati di prezzario restano operazioni separate. Dopo aver aggiunto una migrazione, rigenera entrambi i file SQL con `node scripts/rigenera-verifica-schema.mjs`.

## Collaudo prima del rilascio

In **GitHub → Settings → Rulesets**, proteggi `main` e rendi obbligatorio il controllo **Test e build** sulle pull request. Il workflow installa dal lockfile, verifica il pacchetto SQL ed esegue test, build e prove Chromium su desktop e telefono emulato. Verifica che il deployment di produzione selezioni il commit che ha superato i controlli.

Prima di aggiornare la produzione, prova in staging il pacchetto SQL e controlla che [verifica-schema.sql](supabase/verifica-schema.sql) restituisca `OK`. Usa due aziende di prova e profili distinti per Contabilità, Magazzino e Personale. Verifica consuntivi con fatture archiviate, movimenti futuri, conflitti tra Magazzino e Calendario, rettifiche presenze e revoche dei link. Collauda un promemoria con PWA chiusa su iOS e Android e controlla la consegna di una segnalazione su una casella di prova.

Conserva un backup verificato di database e Storage prima della migrazione. Esegui una prova di ripristino in un progetto separato e confronta dati contabili, ruoli e hash degli allegati. Per la versione precedente dell’app verifica la compatibilità con lo schema aggiornato prima di ripristinare il deployment. Il ripristino dal gestionale copre le categorie indicate nella schermata **Backup**.

## Verifica

```sh
npm run typecheck
npm test
npm run build
npx playwright-core install chromium
npm run test:browser
```

Il [resoconto del collaudo del 21 novembre 2026](docs/verifica-gestionale.md) raccoglie la copertura dei flussi, i problemi riprodotti e la verifica online.

I test verificano ricerca, paginazione, calendario e interventi per zona. Applicano le migrazioni su PostgreSQL tramite PGlite e controllano permessi, isolamento tra aziende, inviti, collegamenti cliente-cantieri e coerenza delle giacenze.

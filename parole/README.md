# App Parole

Quali parole accomunano gli alloggi più votati di Bologna, e quali quelli votati meno.

**Installare:** scarica [`parole.apk`](https://github.com/wkisai95/bbb/raw/apk-parole/parole.apk) (Android 8 o successivo).

## Da dove prende i dati

| | |
|---|---|
| **Airbnb, descrizioni e servizi** | dati aperti di [Inside Airbnb](https://insideairbnb.com/get-the-data/) (licenza CC BY 4.0): titolo, descrizione e servizi di ogni annuncio, con il voto. Lo scan rifà l'analisi quando esce un'istantanea nuova (controlla una volta alla settimana). |
| **Airbnb, titoli** | gli annunci trovati dallo scan di ogni giorno, con il voto e le recensioni. |
| **Booking** | solo i file che importi tu (CSV, oppure righe copiate da un foglio di calcolo): Booking non permette di leggere annunci e punteggi in automatico. Servono una colonna con la descrizione e una con il punteggio; titolo e recensioni sono facoltativi. I dati restano sul telefono. Si può anche condividere un CSV con Parole da Drive, Gmail o File. |

Il risultato di Airbnb è `public/parole.json` sul ramo `data`; la corrispondenza annuncio → host
dell'ultima istantanea è in `data/parole_host.json`.

## Come si calcola

- Due gruppi: voto **oltre 4,8** su Airbnb (oltre **8** su Booking, modificabile nell'app) e fino alla soglia. Su
  Airbnb contano solo gli annunci con almeno 10 recensioni.
- Per ogni parola e frase di 2-3 parole (dentro la stessa frase del testo) si contano gli annunci che la contengono
  nei due gruppi; la differenza si misura con il logaritmo del rapporto delle probabilità con un'informazione a
  priori di Dirichlet (Monroe, Colaresi e Quinn, 2008). Restano le parole con z almeno 3 che superano anche il
  controllo dei falsi positivi di Benjamini-Hochberg (5% per le descrizioni).
- **Un host conta una volta:** ogni annuncio pesa 1/n se l'host ne ha n, così i testi copiati in serie dalle
  agenzie non diventano "le parole dei migliori". Le percentuali sono quote di host.
- Parole simili contano insieme (luminoso, luminosa, luminosi; apartment, apartments); check-in, check-out e wi-fi
  sono una parola sola. Frasi che compaiono quasi sempre insieme si mostrano una volta, con le altre tra le
  "simili".
- Descrizioni anche per lingua (italiano, inglese) e solo per interi appartamenti.

Una parola più frequente tra i migliori non è per forza la causa del voto: spesso dice che l'alloggio ha davvero
qualcosa (una terrazza, il self check-in) che piace agli ospiti.

## Cartelle

| | |
|---|---|
| `web/` | l'interfaccia (`index.html`, `parole.js`) e il motore `analisi.js`, lo stesso che lo scan esegue con node (`bnb/parole.py`); i caratteri Literata (OFL) sono in `web/fonts`, Archivo è quello di `app/web/fonts`, copiato nell'APK in compilazione |
| `android/` | il guscio Android (`com.wkisai.parole`) |

L'APK lo compila `.github/workflows/parole.yml` a ogni modifica di `parole/`.

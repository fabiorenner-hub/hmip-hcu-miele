> [ðŸ‡¬ðŸ‡§ English](README.md) | ðŸ‡©ðŸ‡ª Deutsch

<p align="center">
  <img src="icon.svg" alt="hmip-hcu-miele Symbolbild" width="128" height="128"/>
</p>

# HMIP HCU Plugin: Miele

ðŸ“¦ **[hmip-hcu-miele-1.2.1.tar.gz herunterladen](https://github.com/fabiorenner-hub/hmip-hcu-miele/releases/latest/download/hmip-hcu-miele-1.2.1.tar.gz)** â€” Installation in HCUweb Ã¼ber *Entwicklermodus â†’ Plugins â†’ Aus Datei installieren*.

GitHub: <https://github.com/fabiorenner-hub/hmip-hcu-miele>

Ein Homematic IP HCU-Plugin, das Miele-HausgerÃ¤te (Backofen, GeschirrspÃ¼ler,
Waschmaschine, Trockner, KÃ¼hlschrank, Kaffeemaschine usw.) Ã¼ber die Miele
3rd-Party Cloud API in Homematic IP einbindet. Mit Konfigurationsseite und
HTML-Debug-Dashboard.

## Spenden

Wenn dir dieses Plugin hilft, freue ich mich über eine kleine Spende — sie
hält bei mir die Lichter an, während ich weitere HCU-Plugins baue:
[Spenden via PayPal](https://www.paypal.com/donate/?hosted_button_id=JPZRATUUHRT5C).

## Auf der HCU installieren

1. `hmip-hcu-miele-<version>.tar.gz` aus den
   [Releases](https://github.com/fabiorenner-hub/hmip-hcu-miele/releases) holen.
2. In HCUweb *Entwicklermodus â†’ Plugin installieren* Ã¶ffnen und das tar.gz hochladen.
3. Die Plugin-Einstellungsseite Ã¶ffnen.
4. **Client ID** und **Client Secret** eintragen (Ã¼ber
   [developer.miele.com](https://developer.miele.com) erzeugen).
5. **Public base URL** auf `https://hcu1-XXXX.local:8765` setzen (die Adresse,
   die vom Smartphone/PC erreichbar ist).
6. Speichern, *Mit Miele autorisieren* klicken, im Browser bestÃ¤tigen.
7. Die GerÃ¤te erscheinen im HCU-Posteingang.

## Selbst bauen

```powershell
./build.ps1   # Windows
```

```bash
chmod +x build.sh
./build.sh    # macOS / Linux
```

Heraus kommt `hmip-hcu-miele-<version>.tar.gz`.

## EinschrÃ¤nkungen

- Miele bietet derzeit keine dauerhafte lokale API, daher wird eine Internetverbindung zur Miele-Cloud benÃ¶tigt.
- Welche Aktionen akzeptiert werden, hÃ¤ngt vom GerÃ¤tezustand ab. Das Plugin meldet Fehler Ã¼ber `ControlResponse.error` zurÃ¼ck.
- Lokalisierte Zustands-Strings (Programmnamen etc.) kommen von Miele und hÃ¤ngen von der konfigurierten `vg` ab.

## Herausgeber

Herausgegeben von **Fabio Renner**.

## Lizenz

Apache-2.0

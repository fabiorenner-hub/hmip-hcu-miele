> [🇬🇧 English](README.md) | 🇩🇪 Deutsch

<p align="center">
  <img src="icon.svg" alt="hmip-hcu-miele Symbolbild" width="128" height="128"/>
</p>

# HMIP HCU Plugin: Miele

📦 **[hmip-hcu-miele-1.2.0.tar.gz herunterladen](https://github.com/fabiorenner-hub/hmip-hcu-miele/releases/latest/download/hmip-hcu-miele-1.2.0.tar.gz)** — Installation in HCUweb über *Entwicklermodus → Plugins → Aus Datei installieren*.

GitHub: <https://github.com/fabiorenner-hub/hmip-hcu-miele>

Ein Homematic IP HCU-Plugin, das Miele-Hausgeräte (Backofen, Geschirrspüler,
Waschmaschine, Trockner, Kühlschrank, Kaffeemaschine usw.) über die Miele
3rd-Party Cloud API in Homematic IP einbindet. Mit Konfigurationsseite und
HTML-Debug-Dashboard.

## Spenden

Wenn dir dieses Plugin hilft, freue ich mich über eine kleine Spende — sie hilft
mir, weitere HCU-Plugins zu bauen und zu pflegen.

<form action="https://www.paypal.com/donate" method="post" target="_top"><input type="hidden" name="hosted_button_id" value="JPZRATUUHRT5C" /><input type="image" src="https://www.paypalobjects.com/de_DE/DE/i/btn/btn_donate_SM.gif" border="0" name="submit" title="PayPal - The safer, easier way to pay online!" alt="Spenden mit dem PayPal-Button" /><img alt="" border="0" src="https://www.paypal.com/de_DE/i/scr/pixel.gif" width="1" height="1" /></form>

## Auf der HCU installieren

1. `hmip-hcu-miele-<version>.tar.gz` aus den
   [Releases](https://github.com/fabiorenner-hub/hmip-hcu-miele/releases) holen.
2. In HCUweb *Entwicklermodus → Plugin installieren* öffnen und das tar.gz hochladen.
3. Die Plugin-Einstellungsseite öffnen.
4. **Client ID** und **Client Secret** eintragen (über
   [developer.miele.com](https://developer.miele.com) erzeugen).
5. **Public base URL** auf `https://hcu1-XXXX.local:8765` setzen (die Adresse,
   die vom Smartphone/PC erreichbar ist).
6. Speichern, *Mit Miele autorisieren* klicken, im Browser bestätigen.
7. Die Geräte erscheinen im HCU-Posteingang.

## Selbst bauen

```powershell
./build.ps1   # Windows
```

```bash
chmod +x build.sh
./build.sh    # macOS / Linux
```

Heraus kommt `hmip-hcu-miele-<version>.tar.gz`.

## Einschränkungen

- Miele bietet derzeit keine dauerhafte lokale API, daher wird eine Internetverbindung zur Miele-Cloud benötigt.
- Welche Aktionen akzeptiert werden, hängt vom Gerätezustand ab. Das Plugin meldet Fehler über `ControlResponse.error` zurück.
- Lokalisierte Zustands-Strings (Programmnamen etc.) kommen von Miele und hängen von der konfigurierten `vg` ab.

## Herausgeber

Herausgegeben von **Fabio Renner**.

## Lizenz

Apache-2.0

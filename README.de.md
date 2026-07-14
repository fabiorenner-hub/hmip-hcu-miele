> [🇬🇧 English](README.md) | 🇩🇪 Deutsch

<p align="center">
  <img src="icon.svg" alt="hmip-hcu-miele Symbolbild" width="128" height="128"/>
</p>

# HMIP HCU Plugin: Miele

📦 **[hmip-hcu-miele-1.3.1.tar.gz herunterladen](https://github.com/fabiorenner-hub/hmip-hcu-miele/releases/latest/download/hmip-hcu-miele-1.3.1.tar.gz)** — Installation in HCUweb über *Entwicklermodus → Plugins → Aus Datei installieren*.

GitHub: <https://github.com/fabiorenner-hub/hmip-hcu-miele>

Ein Homematic IP HCU-Plugin, das Miele-Hausgeräte (Backofen, Geschirrspüler,
Waschmaschine, Trockner, Kühlschrank, Kaffeemaschine usw.) über die Miele
3rd-Party Cloud API in Homematic IP einbindet. Mit Konfigurationsseite und
HTML-Debug-Dashboard.

## Spenden

Wenn dir dieses Plugin hilft, freue ich mich über eine kleine Spende — sie
hält bei mir die Lichter an, während ich weitere HCU-Plugins baue:
[Spenden via PayPal](https://www.paypal.com/donate/?hosted_button_id=JPZRATUUHRT5C).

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

## Automatische Updates (OTA)

Ab 1.3.0 kann sich das Plugin selbst über die Luft aktualisieren – du musst das
Image nicht mehr für jede neue Version neu bauen und hochladen.

- **Standardmäßig aktiv** im Kanal **stable**. Neue stabile Releases werden
  automatisch erkannt und mit einem Neustart installiert.
- Der **Updates**-Bereich im Debug-Dashboard zeigt die aktuelle Version, die
  neueste verfügbare Version und während der Installation einen Live-Fortschritts­balken.
  Dort lässt sich auch der Kanal **experimental** wählen oder der Modus auf
  manuell stellen.
- Updates sind abgesichert: Das Image enthält immer einen Bootstrap-Loader, der
  das heruntergeladene Paket prüft (SHA-256), gegen Crash-Loops schützt und bei
  einem Fehlstart automatisch auf die im Image enthaltene Version zurückrollt.
- Ein brandneues Gerät braucht weiterhin eine einmalige manuelle Installation der
  `.tar.gz` (die HCU hat keinen Auto-Installer); danach laufen Updates automatisch.

## Selbst bauen

```powershell
./build.ps1   # Windows
```

```bash
chmod +x build.sh
./build.sh    # macOS / Linux
```

## Konfiguration

| Feld                            | Beschreibung                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| Client ID / Client Secret       | Aus dem Miele Developer Portal.                                                           |
| Subsidiary (VG)                 | Locale der Miele-API. Default `de-DE`.                                                    |
| Public base URL                 | URL des Plugin-HTTP-Servers im LAN; Basis für den OAuth-Redirect-URI.                     |
| Redirect URI                    | Nur lesend; genauso ins Miele Developer Portal eintragen.                                 |
| Polling-Intervall (s)           | Fallback-Polling, wenn SSE nicht verfügbar ist (15..600 s).                               |
| Realtime-Events (SSE)           | Abonniert Miele's Event-Stream für sofortige Updates.                                     |
| Push: Programm fertig           | Sendet eine Push-Nachricht, wenn ein Gerät sein Programm beendet.                         |
| Push: Fehler                    | Sendet eine Push-Nachricht, wenn ein Gerät einen Fehler meldet.                           |
| Push: Tür offen                 | Sendet eine Push-Nachricht, wenn ein laufendes Gerät die Tür offen meldet.                |
| Pro Gerät: Aktiv                | Gerät auf HCU-Seite ausblenden, ohne den Miele-Account zu trennen.                        |
| Pro Gerät: Anzeigename          | Überschreibt das Gerätelabel in HCUweb und der App.                                       |
| Miele-Account trennen           | Setzt das Token-Storage zurück.                                                           |

## Einschränkungen

- Miele bietet derzeit keine dauerhafte lokale API, daher wird eine
  Internetverbindung zur Miele-Cloud benötigt.
- Welche Aktionen akzeptiert werden, hängt vom Gerätezustand ab. Das Plugin
  meldet Fehler über `ControlResponse.error` zurück.
- Lokalisierte Zustands-Strings (Programmnamen usw.) kommen von Miele und
  hängen von der konfigurierten `vg` ab.

## Herausgeber

Herausgegeben von **Fabio Renner**.

### Verwendete Drittanbieter

- Verwendet die offizielle [Miele 3rd-Party Cloud API](https://www.miele.com/developer/) per OAuth2.
- Miele und alle Geräte-Markennamen sind Marken der Miele & Cie. KG; dieses Plugin ist mit Miele nicht verbunden und wird nicht unterstützt.
- Gebaut gegen die [Homematic IP Connect API 1.0.1](https://github.com/homematicip/connect-api) von eQ-3.

## Lizenz

Apache-2.0

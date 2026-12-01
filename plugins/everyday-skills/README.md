# Everyday Skills

Optional consumer and personal workflows moved out of `codewhale-skills` so default developer sessions keep a lean system-prompt budget. Each installs as `everyday-skills:<name>`.

## Included skills

| Skill | When it helps |
| --- | --- |
| `flights` | Search and compare flight options using live web search or optional FlightAware credentials |
| `image-search` | Search the web for images with clean source links |
| `money` | Read-only personal balance lookups through a user-authorized Plaid connection |
| `photos` | Query and export from a local macOS Photos library (`osxphotos`) |
| `podcast` | Script, voice, and assemble spoken podcast episodes locally (`ffmpeg`) |
| `shopping` | Research products, prices, and buying options on the web |
| `spotify` | Control local macOS Spotify playback or search tracks |
| `tts` | Generate local speech audio using installed TTS tooling |

## Install

```text
/plugin install everyday-skills
/plugin enable everyday-skills
```

Skills contain instructions only; they do not configure accounts, external APIs, or local binaries.

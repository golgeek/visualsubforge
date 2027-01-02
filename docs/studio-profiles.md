# Offline quality and STL templates

In Quality settings, select Generic or a named template, duplicate it, name the copy and save your changes. The bundled definitions are read-only. Personal profiles are local; use profile import/export to transfer them. Selecting a quality profile does not select a delivery format or modify cues. The app does not fetch these rules. Source links below are for human review.

These are partial checks for **25 fps**, with two lines and visible UTF-16 counts. They are not publisher approvals. Review audio, cuts, line breaks, speaker identification, text in the picture and the actual delivery agreement separately. Durations and gaps are fixed for this cadence, not auto-scaled. A dash means no fixed speed rule.

| Template | Characters per line | CPS | Duration (ms) | Minimum gap (frames) |
| --- | ---: | ---: | ---: | ---: |
| Generic example | 42 | 17 | 840–7000 | 2 |
| Netflix France, adults / children | 42 | 17 / 13 | 840–7000 | 2 |
| Netflix France, SDH adults / children | 42 | 20 / 17 | 840–7000 | 2 |
| Prime Video, adults / children | 42 | 17 / 13 | 840–7000 | 2 |
| Paramount EBU STL | 37 | 18 | 800–6000 | 2 |
| TF1 VM / SDH | 36 | — | ≥600 | 4 |
| ARTE recorded / SDH | 37 | — | 1000–10000 | 5 / 2 |
| CANAL+ historical line limits | 37 | — | — | — |

## Sources and interpretation

- Netflix: [France I.4, I.19 and II.4](https://partnerhelp.netflixstudios.com/hc/en-us/articles/217351577-French-France-Timed-Text-Style-Guide), [general requirements §§1, 4](https://partnerhelp.netflixstudios.com/hc/en-us/articles/215758617-Timed-Text-Style-Guide-General-Requirements), [timing §§3, 5](https://partnerhelp.netflixstudios.com/hc/en-us/articles/360051554394-Timed-Text-Style-Guide-Subtitle-Timing-Guidelines). We round the general five-sixths minimum up to 21 frames; this is stricter than the timing guide's 20 frames. Check chaining and cuts manually.
- [Prime Video, Technical Requirements](https://videocentral.amazon.com/support/delivery-specifications/prime-video-subtitling-guidelines?language=en_US): general targets, not rejection thresholds. Check language-specific rules and exceptions.
- [Paramount, General Requirements and EBU STL](https://pop.paramount.com/timed-text-requirements/): not US linear captions. Check sync, spaces, padding and shot boundaries separately.
- [TF1 PAD v7.3, pp. 4, 7](https://tf1pro.com/sites/default/files/2023-06/Spe%CC%81cifications_techniques_groupe_tf1_v7.3_amande_harmonisation_audio_2023.pdf): review SDH lead-in and header entries. The one-hour upper bound is an implementation limit, not a TF1 rule.
- [ARTE GEIE v2-01-03, pp. 27–29, 35–38](https://corporate.arte.tv/files/consignes_techniques_globales_arte_geie_fr_868afd53-5814-4fae-b9a2-7b4d00a14f36.pdf): review the initial blank block, copyright, SDH reading table, shot crossings and justification manually. This exporter does not insert the required initial blank block. The one-second margin does not check the copyright image.
- CANAL+ PAD v7.1, December 2017, p. 14 (supplied document). Historical reference only; confirm the current agreement.

## STL delivery

In Export subtitles → EBU STL, start with the generic two-line, 37-character template or choose a technical preset. Modify a copy and save it under a local name. Presets exclude cue positions and last picture; [projects](projects.md#stl-workspace) retain them. The 40-cell teletext limit includes control codes: 37 visible characters may drop to 36 with colour. Encoded byte counts are different again. Neither Netflix nor Prime Video quality checks imply an EBU STL requirement.

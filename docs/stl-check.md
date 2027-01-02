# Check a binary EBU STL file

```sh
vsf check --subtitles captions.stl
vsf check --subtitles captions.stl --json
```

`vsf check` selects the binary checker by the final `.stl` extension, regardless
of case. For text files, use an authoring profile instead. `--encoding` is for
text only. The binary checker reads one regular file of at most
16 MiB. It inspects the original bytes without importing, converting or
rewriting subtitles. It needs no video, desktop settings or media tools.

## Reading the result

| Exit | JSON `status` | Meaning |
| --- | --- | --- |
| 0 | `passed` | No findings in the checked profile. |
| 1 | `failed` | The checker found a structural or profile error. |
| 3 | `incomplete` | The file uses features the checker cannot fully assess. Check `errors` too. |

Only `0` is a pass. Unsupported features take precedence over findings, even
if the diagnostic list is full. Invalid arguments or input limits (`2`), I/O
failures (`5`) and cancellation (`130`) are operational failures; do not rely
on a report in those cases.

`--json` writes one object to standard output (`schema_version: 1`). Use
`code`, `field` and `offset` for automation, not the human-readable `message`.
Offsets start at byte zero and can point to the end of a truncated file.
`block` is the physical TTI block number starting at one, not the subtitle
number. It is `null` for header diagnostics. For example, an `open_attribute`
at offset `1040` is at the start of the first block's text field. The first
100 diagnostics are listed. `omitted` counts the rest; `errors` and
`unsupported` include them. Counts and maxima describe only what was inspected,
not an estimate for missing or skipped data.

## Checked profile

The target is one timed group on one disk, `STL25.01` or `STL30.01`, Level-1
teletext (`DSC=1`), Latin (`CCT=00`), one non-cumulative, non-comment block
per subtitle. A pass is **not** a broadcast certification or a rendering test.

- **Framing.** The checker reads a 1,024-byte General Subtitle Information
  (GSI) header and counts complete 128-byte Text and Timing Information (TTI)
  blocks independently of the header. `blocks`, `subtitles` and `groups` count
  physical blocks, final blocks (`EBN=FF`) and distinct group numbers. It
  compares these with `TNB`, `TNS` and `TNG` on a single disk. A missing or
  partial block is a finding. More than 99,999 blocks cannot fit in `TNB`.
- **Header.** Checks include code page, format, language code, decimal fields,
  dates when supplied, disk numbering and space padding. The user-defined
  area is opaque. For `CO`, three spaces mean unused. VSF accepts ASCII case
  variants of the ISO alpha-3 codes in its [UN M49](https://unstats.un.org/unsd/methodology/m49/overview/)
  snapshot and the country entries in EBU Appendix 4. It excludes bracketed
  aliases, private-use ranges and the escape code `OOO`. The lookup is local.
- **Sequence and timing.** Subtitle numbers are read little-endian and must
  advance by one; the first number is not fixed. With `TCS=1`, GSI times are
  ASCII `HHMMSSFF`, while TTI times are four binary values. `fps` is 25 or 30
  according to the format, or `null` if unknown. The first in-cue (`TCF`)
  refers to the whole list. Only on disk one is it compared with the first
  block's start (`TCI`); later disks still get timecode range checks.
  VSF assumes one day, a programme start no later than the first in-cue,
  positive durations and no overlap. Adjacent endpoints are allowed. There is
  no midnight rollover or drop-frame inference.

## Text and layout

The 112-byte text field uses `8A` for line breaks and `8F` for termination and
all remaining padding. The following maxima are independent:

| JSON field | Measurement |
| --- | --- |
| `max_row_bytes` | Bytes before justification, including controls and margins, excluding line breaks and padding. |
| `max_row_characters` | Displayed characters including retained spaces, checked against `MNC`. A supported floating accent and base count as one. |
| `max_row_cells` | Teletext cells including spacing controls and characters outside boxes, checked against 40. |
| `max_rows` | Single-height rows occupied by a subtitle, checked against `MNR` and the space from `VP` through row 23. |

For example, `0D 03 45 74 C2 65` encodes double-height yellow **Eté**:
six bytes, three characters, five cells and two display rows. `01`–`07` select
alpha colours. `0C` and `0D` select normal and double height. `80`–`85` are
open-subtitle attributes, not teletext controls. They count as bytes, not
cells. Each still fails QC at its original byte offset.

VSF uses these presentation conventions when checking an exchange file:

- `JC=0` preserves margins. `JC=1`, `2` or `3` ignores leading and trailing
  `20` spaces on each row before measuring layout. Each row starts at normal
  height. After a double-height row, one row empty after justification can
  represent the lower half. This accommodates both one and two `8A` separators
  without guessing height from blank rows alone.
- If a subtitle contains a start-box control, each row begins outside a box.
  Only boxed text contributes to displayed characters. Controls outside a box
  can still affect its contents. VSF checks consecutive `0B 0B` and `0A 0A`
  pairs; at the right edge a box can end with one or no end control. With no
  explicit boxes, VSF measures the text as supplied, without reserving cells
  for a downstream inserter. It requires visible content somewhere in each
  subtitle; spaces, non-breaking spaces and soft hyphens alone do not qualify.

## Limits and references

Multiple disks or groups, extensions (including user data), comments,
cumulative subtitles, unused timecodes, other defined display modes or
character tables, national code pages or language assignments, and unhandled
controls such as mosaics can yield `incomplete`. VSF does not assemble these
lists, decode all ISO 6937 combinations or simulate receivers. It checks a
subset of accent/letter pairs and flags malformed pairs. It does not assess
reading speed, editorial colour choices, synchronization to video or a
broadcaster's delivery rules.

- [EBU Tech 3264-E](https://tech.ebu.ch/docs/tech/tech3264.pdf), §§4–5,
  pp. 4–14, for file structure, timing and controls; Appendix 2, pp. 19 and 24,
  for Latin text and teletext; Appendices 3–4 for language and country codes.
- [ETSI EN 300 706 V1.2.1](https://www.etsi.org/deliver/etsi_en/300700_300799/300706/01.02.01_60/en_300706v010201p.pdf),
  §12, Table 26 and §G.3.1, for spacing attributes and box visibility.
- [EBU Tech 3360](https://tech.ebu.ch/docs/tech/tech3360.pdf), pp. 17, 21 and
  56–57, for teletext output and differing line-break conventions. This is
  mapping guidance, not an additional STL file specification.

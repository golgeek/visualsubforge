//! EBU Tech 3264-E, Appendix 2 (p. 19), Latin table 00, not Latin-1.
//! Unicode assignments follow Tech 3360, Annex B (p. 67).
//! Each accepted scalar in NFC contributes exactly one display cell.
use unicode_normalization::UnicodeNormalization;

pub(super) fn encode(text: &str, output: &mut Vec<u8>) -> Result<usize, char> {
    let mut cells = 0;
    for c in text.nfc() {
        if let Some(byte) = direct(c) {
            output.push(byte);
        } else if let Some(pair) = accented(c) {
            output.extend_from_slice(&pair);
        } else {
            return Err(c);
        }
        cells += 1;
    }
    Ok(cells)
}

// Index by byte from A0. NUL denotes a reserved or non-spacing slot.
const HIGH: &str = concat!(
    "\u{a0}¡¢£$¥\0§\0‘“«←↑→↓",
    "°±²³×µ¶·÷’”»¼½¾¿",
    "\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0",
    "―¹®©™♪¬¦\0\0\0\0⅛⅜⅝⅞",
    "ΩÆÐªĦ\0ĲĿŁØŒºÞŦŊŉ",
    "ĸæđðħıĳŀłøœßþŧŋ\0",
);

fn direct(c: char) -> Option<u8> {
    match c {
        '¤' => Some(0x24),
        '$' => Some(0xa4),
        ' '..='~' => Some(c as u8),
        '\0' => None,
        _ => HIGH.chars().position(|v| v == c).map(|i| 0xa0 + i as u8),
    }
}

const ACCENTS: &[(u8, char, &str)] = &[
    (0xc1, '\u{300}', "AEIOU"),
    (0xc2, '\u{301}', "ACEILNORSUYZ"),
    (0xc3, '\u{302}', "ACEGHIJOSUWY"),
    (0xc4, '\u{303}', "AINOU"),
    (0xc5, '\u{304}', "AEIOU"),
    (0xc6, '\u{306}', "AGU"),
    (0xc7, '\u{307}', "CEGIZ"),
    (0xc8, '\u{308}', "AEIOUY"),
    (0xca, '\u{30a}', "AU"),
    (0xcb, '\u{327}', "CGKLNRST"),
    (0xcd, '\u{30b}', "OU"),
    (0xce, '\u{328}', "AEIU"),
    (0xcf, '\u{30c}', "CDELNRSTZ"),
];

fn accented(c: char) -> Option<[u8; 2]> {
    let mut parts = std::iter::once(c).nfd();
    let base = parts.next()?;
    let mark = parts.next()?;
    if !base.is_ascii_alphabetic() || parts.next().is_some() {
        return None;
    }
    let &(byte, _, letters) = ACCENTS.iter().find(|(_, m, _)| *m == mark)?;
    (letters.contains(base.to_ascii_uppercase()) && !(byte == 0xc7 && base == 'i'))
        .then_some([byte, base as u8])
}

pub(super) fn decode(bytes: &[u8]) -> Option<String> {
    let mut text = String::new();
    let mut iter = bytes.iter().copied();
    while let Some(byte) = iter.next() {
        text.push(match byte {
            0x24 => '¤',
            0x20..=0x7e => char::from(byte),
            0xc1..=0xcf => {
                let base = iter.next()?;
                let &(_, mark, _) = ACCENTS.iter().find(|(b, _, _)| *b == byte)?;
                let c = unicode_normalization::char::compose(char::from(base), mark)?;
                if accented(c)? != [byte, base] {
                    return None;
                }
                c
            }
            0xa0.. => HIGH
                .chars()
                .nth(usize::from(byte - 0xa0))
                .filter(|&c| c != '\0')?,
            _ => return None,
        });
    }
    Some(text)
}

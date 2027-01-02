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

fn direct(c: char) -> Option<u8> {
    Some(match c {
        '$' => 0xa4,
        '¤' => 0x24,
        ' '..='~' => c as u8,
        '\u{a0}'..='£' | '¥' | '§' | '«' | '°'..='³' | 'µ'..='¶' | '»'..='¿' => c as u8,
        '‘' => 0xa9,
        '“' => 0xaa,
        '←' => 0xac,
        '↑' => 0xad,
        '→' => 0xae,
        '↓' => 0xaf,
        '×' => 0xb4,
        '·' => 0xb7,
        '÷' => 0xb8,
        '’' => 0xb9,
        '”' => 0xba,
        '―' => 0xd0,
        '¹' => 0xd1,
        '®' => 0xd2,
        '©' => 0xd3,
        '™' => 0xd4,
        '♪' => 0xd5,
        '¬' => 0xd6,
        '¦' => 0xd7,
        '⅛' => 0xdc,
        '⅜' => 0xdd,
        '⅝' => 0xde,
        '⅞' => 0xdf,
        'Ω' => 0xe0,
        'Æ' => 0xe1,
        'Ð' => 0xe2,
        'ª' => 0xe3,
        'Ħ' => 0xe4,
        'Ĳ' => 0xe6,
        'Ŀ' => 0xe7,
        'Ł' => 0xe8,
        'Ø' => 0xe9,
        'Œ' => 0xea,
        'º' => 0xeb,
        'Þ' => 0xec,
        'Ŧ' => 0xed,
        'Ŋ' => 0xee,
        'ŉ' => 0xef,
        'ĸ' => 0xf0,
        'æ' => 0xf1,
        'đ' => 0xf2,
        'ð' => 0xf3,
        'ħ' => 0xf4,
        'ı' => 0xf5,
        'ĳ' => 0xf6,
        'ŀ' => 0xf7,
        'ł' => 0xf8,
        'ø' => 0xf9,
        'œ' => 0xfa,
        'ß' => 0xfb,
        'þ' => 0xfc,
        'ŧ' => 0xfd,
        'ŋ' => 0xfe,
        _ => return None,
    })
}

fn accented(c: char) -> Option<[u8; 2]> {
    // Only the assigned combinations, never an arbitrary combining sequence.
    let mut parts = std::iter::once(c).nfd();
    let base = parts.next()?;
    let mark = parts.next()?;
    if !base.is_ascii_alphabetic() || parts.next().is_some() {
        return None;
    }
    let (byte, letters) = match mark {
        '\u{300}' => (0xc1, "AEIOU"),
        '\u{301}' => (0xc2, "ACEILNORSUYZ"),
        '\u{302}' => (0xc3, "ACEGHIJOSUWY"),
        '\u{303}' => (0xc4, "AINOU"),
        '\u{304}' => (0xc5, "AEIOU"),
        '\u{306}' => (0xc6, "AGU"),
        '\u{307}' if base != 'i' => (0xc7, "CEGIZ"),
        '\u{308}' => (0xc8, "AEIOUY"),
        '\u{30a}' => (0xca, "AU"),
        '\u{327}' => (0xcb, "CGKLNRST"),
        '\u{30b}' => (0xcd, "OU"),
        '\u{328}' => (0xce, "AEIU"),
        '\u{30c}' => (0xcf, "CDELNRSTZ"),
        _ => return None,
    };
    letters
        .contains(base.to_ascii_uppercase())
        .then_some([byte, base as u8])
}

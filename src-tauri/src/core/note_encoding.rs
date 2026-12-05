//! Markdown is usually UTF-8. A UTF-16 BOM also identifies the byte order
//! unambiguously, including in an empty document.
use std::borrow::Cow;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub(crate) enum Encoding {
    #[default]
    Utf8,
    LittleEndian,
    BigEndian,
}

impl Encoding {
    pub fn detect(bytes: &[u8]) -> Self {
        match bytes {
            [0xff, 0xfe, ..] => Self::LittleEndian,
            [0xfe, 0xff, ..] => Self::BigEndian,
            _ => Self::Utf8,
        }
    }

    pub fn decode(self, bytes: Vec<u8>) -> Result<String, Vec<u8>> {
        if self == Self::Utf8 {
            return String::from_utf8(bytes).map_err(|e| e.into_bytes());
        }
        let words = bytes[2..].chunks_exact(2);
        if !words.remainder().is_empty() {
            return Err(bytes);
        }
        let chars = words.map(|w| match self {
            Self::LittleEndian => u16::from_le_bytes([w[0], w[1]]),
            _ => u16::from_be_bytes([w[0], w[1]]),
        });
        char::decode_utf16(chars).collect::<Result<String, _>>().map_err(|_| bytes)
    }

    pub fn encode(self, text: &str) -> Cow<'_, [u8]> {
        if self == Self::Utf8 {
            return Cow::Borrowed(text.as_bytes());
        }
        let mut bytes = Vec::with_capacity(text.len() + 2);
        for word in std::iter::once(0xfeff).chain(text.encode_utf16()) {
            let pair = match self {
                Self::LittleEndian => word.to_le_bytes(),
                _ => word.to_be_bytes(),
            };
            bytes.extend_from_slice(&pair);
        }
        Cow::Owned(bytes)
    }
}

pub(crate) fn for_display(bytes: Vec<u8>) -> (String, bool) {
    match Encoding::detect(&bytes).decode(bytes) {
        Ok(text) => (text, false),
        Err(bytes) => (String::from_utf8_lossy(&bytes).into_owned(), true),
    }
}

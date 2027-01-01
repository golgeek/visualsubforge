//! Serde also accepts positional structs and object-form unit variants.
//! Keep that offline compatibility, but require v1 wire shapes on upload.
//! Walk the already type-checked input without copying the attachments or
//! building a second JSON tree.
use serde::{
    Deserialize, Deserializer,
    de::{IgnoredAny, MapAccess, Visitor},
};
use std::fmt;

pub(super) fn check_shape(json: &str) -> super::Result<()> {
    serde_json::from_str::<Object<true>>(json)
        .map(|_| ())
        .map_err(|_| "Invalid review upload structure".into())
}

struct Object<const ROOT: bool>;

impl<'de, const ROOT: bool> Deserialize<'de> for Object<ROOT> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        d.deserialize_map(Self)
    }
}

impl<'de, const ROOT: bool> Visitor<'de> for Object<ROOT> {
    type Value = Self;

    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("a review object with named fields")
    }

    fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self, M::Error> {
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                // Package sides are files. Anchor sides are arrays of cues.
                "original" | "revised" if ROOT => {
                    map.next_value::<Object<false>>()?;
                }
                "options" | "anchor" => {
                    map.next_value::<Object<false>>()?;
                }
                "threads" | "messages" | "original" | "revised" => {
                    map.next_value::<Vec<Object<false>>>()?;
                }
                "codec" | "kind" | "change_kind" | "type" | "text" => {
                    map.next_value::<String>()?;
                }
                "occurrence" => {
                    map.next_value::<u32>()?;
                }
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        Ok(self)
    }
}

//! Synchronous, storage-free stage of the review service. Run in a bounded
//! worker. Only a successful render supplies anything for publication.
use serde::{Deserialize, Serialize};
use vsf_application::{comparison, review_package};

#[cfg(test)]
mod tests;

pub const CONTENT_TYPE: &str = "application/vnd.visualsubforge.review+json";
pub const MAX_BYTES: usize = review_package::MAX_BYTES;
pub const MAX_DISPLAY_BYTES: usize = 512;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lifetime {
    Day,
    Week,
    FifteenDays,
    ThirtyDays,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Mode {
    Html,
    Full,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, default)]
struct Display {
    include_unchanged: bool,
    line_limit: u32,
    offset_minutes: i16,
}
impl Default for Display {
    fn default() -> Self {
        Self {
            include_unchanged: false,
            line_limit: 42,
            offset_minutes: 0,
        }
    }
}

pub struct Upload {
    lifetime: Lifetime,
    mode: Mode,
    display: Display,
}

/// Do not expose parser errors, filenames or submitted content in responses.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Error {
    InvalidRoute,
    InvalidDisplay,
    UnsupportedMediaType,
    PackageTooLarge,
    InvalidPackage,
    ComparisonFailed,
    ReportTooLarge,
    Cancelled,
}

/// Intentionally no Debug or serialization of these private objects. The
/// full-review package can only be obtained separately from the HTML.
pub struct Rendered {
    pub lifetime: Lifetime,
    pub html: String,
    pub package: Option<Vec<u8>>,
}

impl Upload {
    /// Exact POST request target, media type and optional VSF-Review-Display
    /// header. The transport must reject duplicate headers and bound the body
    /// while receiving it, before allocating the complete Vec.
    pub fn parse(path: &str, content_type: &str, display: Option<&str>) -> Result<Self, Error> {
        let (tier, mode) = path
            .strip_prefix("/v1/reviews/")
            .and_then(|s| s.split_once('/'))
            .ok_or(Error::InvalidRoute)?;
        let lifetime = match tier {
            "1d" => Lifetime::Day,
            "7d" => Lifetime::Week,
            "15d" => Lifetime::FifteenDays,
            "30d" => Lifetime::ThirtyDays,
            _ => return Err(Error::InvalidRoute),
        };
        let mode = match mode {
            "html" => Mode::Html,
            "full" => Mode::Full,
            _ => return Err(Error::InvalidRoute),
        };
        if !content_type.eq_ignore_ascii_case(CONTENT_TYPE) {
            return Err(Error::UnsupportedMediaType);
        }
        let display = match display {
            None => Display::default(),
            Some(value)
                if value.len() <= MAX_DISPLAY_BYTES
                    && value.bytes().all(|b| (b' '..=b'~').contains(&b))
                    && value.trim_start().starts_with('{') =>
            {
                serde_json::from_str(value).map_err(|_| Error::InvalidDisplay)?
            }
            Some(_) => return Err(Error::InvalidDisplay),
        };
        if !(1..=10_000).contains(&display.line_limit)
            || !(-840..=840).contains(&display.offset_minutes)
        {
            return Err(Error::InvalidDisplay);
        }
        Ok(Self {
            lifetime,
            mode,
            display,
        })
    }

    /// Takes ownership even in HTML-only mode. Neither failures nor a
    /// readable-only result return the uploaded data to the caller.
    pub fn render(
        self,
        bytes: Vec<u8>,
        cancelled: impl FnMut() -> bool,
    ) -> Result<Rendered, Error> {
        self.render_with_limit(bytes, cancelled, MAX_BYTES)
    }

    fn render_with_limit(
        self,
        bytes: Vec<u8>,
        mut cancelled: impl FnMut() -> bool,
        limit: usize,
    ) -> Result<Rendered, Error> {
        if bytes.len() > MAX_BYTES {
            return Err(Error::PackageTooLarge);
        }
        if cancelled() {
            return Err(Error::Cancelled);
        }
        let (package, a, b) =
            review_package::read_upload(&bytes).map_err(|_| Error::InvalidPackage)?;
        drop(bytes);
        let mut interrupted = false;
        let mut check = || {
            if cancelled() {
                interrupted = true;
                return Err(String::new());
            }
            Ok(())
        };
        let display = self.display;
        let prepared = (|| {
            check()?;
            let comparison = comparison::compare_sources(
                a.document.cues(),
                &a.source,
                b.document.cues(),
                &b.source,
                package.options.clone(),
                &mut check,
            )?;
            let mut extra = review_package::sections_with_checkpoint(
                &package,
                &comparison,
                false,
                display.offset_minutes,
                &mut check,
            )?;
            extra.line_limit = Some(display.line_limit);
            let date = review_package::report_date(package.exported_at_ms, display.offset_minutes)?;
            Ok::<_, String>((comparison, extra, date))
        })();
        let (comparison, extra, date) = prepared.map_err(|_| {
            if interrupted {
                Error::Cancelled
            } else {
                Error::ComparisonFailed
            }
        })?;
        let opts = comparison::ReportOptions {
            original_name: &package.original.name,
            revised_name: &package.revised.name,
            original_format: a.source.format(),
            revised_format: b.source.format(),
            date: &date,
            include_unchanged: display.include_unchanged,
        };
        drop((a, b));
        let html = comparison::html_checked(&comparison, &opts, &extra, |size| {
            if cancelled() {
                Err(Error::Cancelled)
            } else if size > limit {
                Err(Error::ReportTooLarge)
            } else {
                Ok(())
            }
        })?;
        drop((comparison, extra));
        // Serialize only the validated, name-sanitized package. This keeps
        // both attachment byte sequences and discards the original envelope.
        let package = match self.mode {
            Mode::Html => None,
            Mode::Full => {
                let data = serde_json::to_vec(&package).map_err(|_| Error::InvalidPackage)?;
                if data.len() > MAX_BYTES {
                    return Err(Error::PackageTooLarge);
                }
                Some(data)
            }
        };
        if cancelled() {
            return Err(Error::Cancelled);
        }
        Ok(Rendered {
            lifetime: self.lifetime,
            html,
            package,
        })
    }
}

//! Read the user's formatting region and ordered UI languages independently.
use std::sync::OnceLock;

#[tauri::command]
#[specta::specta]
pub(crate) async fn system_languages() -> Vec<String> {
    #[cfg(target_os = "macos")]
    {
        objc2_foundation::NSLocale::preferredLanguages()
            .to_vec()
            .into_iter()
            .map(|language| language.to_string())
            .collect()
    }
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Globalization::{GetUserPreferredUILanguages, MUI_LANGUAGE_NAME};
        let mut count = 0;
        let mut length = 0;
        // SAFETY: null with zero capacity queries the required UTF-16 length.
        // Both output pointers stay valid for the duration of each call.
        #[allow(unsafe_code)]
        let ok = unsafe {
            GetUserPreferredUILanguages(
                MUI_LANGUAGE_NAME,
                &mut count,
                std::ptr::null_mut(),
                &mut length,
            )
        };
        if ok == 0 || length == 0 {
            return Vec::new();
        }
        let mut names = vec![0u16; length as usize];
        // SAFETY: length is the writable capacity in UTF-16 code units.
        // Discard the result if the list grew between calls.
        #[allow(unsafe_code)]
        let ok = unsafe {
            GetUserPreferredUILanguages(
                MUI_LANGUAGE_NAME,
                &mut count,
                names.as_mut_ptr(),
                &mut length,
            )
        };
        if ok == 0 {
            return Vec::new();
        }
        language_names(&names)
    }
    // WebKitGTK supplies the desktop's language preferences on Linux.
    #[cfg(target_os = "linux")]
    Vec::new()
}

#[cfg(any(target_os = "windows", test))]
fn language_names(names: &[u16]) -> Vec<String> {
    names
        .split(|&unit| unit == 0)
        .take_while(|name| !name.is_empty())
        .filter_map(|name| String::from_utf16(name).ok())
        .collect()
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn system_region() -> Option<String> {
    static REGION: OnceLock<Option<String>> = OnceLock::new();
    REGION.get_or_init(read_region).clone()
}

#[cfg(target_os = "macos")]
fn read_region() -> Option<String> {
    let locale = objc2_foundation::NSLocale::currentLocale();
    let region = if objc2::available!(macos = 14.0) {
        locale.regionCode()
    } else {
        // The desktop also runs on macOS 11–13.
        #[allow(deprecated)]
        locale.countryCode()
    };
    region.map(|code| code.to_string())
}

#[cfg(target_os = "windows")]
fn read_region() -> Option<String> {
    use windows_sys::Win32::Globalization::{GetLocaleInfoEx, LOCALE_SISO3166CTRYNAME};
    let mut code = [0u16; 4];
    // SAFETY: null selects LOCALE_NAME_USER_DEFAULT and the writable length
    // is the buffer's UTF-16 capacity. Windows includes the terminating NUL.
    #[allow(unsafe_code)]
    let len = unsafe {
        GetLocaleInfoEx(
            std::ptr::null(),
            LOCALE_SISO3166CTRYNAME,
            code.as_mut_ptr(),
            code.len() as i32,
        )
    };
    (len > 1).then(|| String::from_utf16_lossy(&code[..len as usize - 1]))
}

#[cfg(target_os = "linux")]
fn read_region() -> Option<String> {
    let locale = ["LC_ALL", "LC_TIME", "LANG"]
        .into_iter()
        .filter_map(|name| std::env::var(name).ok())
        .find(|value| !value.is_empty())?;
    posix_region(&locale)
}

#[cfg(any(target_os = "linux", test))]
fn posix_region(locale: &str) -> Option<String> {
    let base = locale.split(['.', '@']).next()?;
    let (_, region) = base.split_once('_')?;
    (region.len() == 2 && region.bytes().all(|c| c.is_ascii_alphabetic()))
        .then(|| region.to_ascii_uppercase())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn windows_language_list_preserves_priority_and_stops_at_double_nul() {
        let names: Vec<_> = "fr-CA\0en-US\0\0extra".encode_utf16().collect();
        assert_eq!(language_names(&names), ["fr-CA", "en-US"]);
        assert!(language_names(&[]).is_empty());
    }

    #[test]
    fn posix_time_locale_needs_an_explicit_territory() {
        assert_eq!(posix_region("fr_CH.UTF-8@euro").as_deref(), Some("CH"));
        for neutral in ["en", "C.UTF-8", "POSIX"] {
            assert_eq!(posix_region(neutral), None);
        }
    }
}

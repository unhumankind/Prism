//! Links of the app's own scheme. Any web page or program on the machine can write one, so a link is read by what is allowed: whatever
//! this file does not name shows Prism's start page.

use crate::Event;
use std::ffi::OsString;
use url::form_urlencoded::byte_serialize;

// The build reads this line, so it stays one line of this form.
pub const LINK_SCHEME: &str = "prism";

const MOST_BYTES: usize = 2048;
const WORKSPACE_DIGITS: usize = 16;

/// The place that a link names, written anew from its decoded parts, or `None` for a link that shows Prism's start page.
/// It reads the text itself, because a URL parser repairs what it is given: it drops line breaks and resolves dot segments.
pub fn link_place(link: &str) -> Option<String> {
    if link.len() > MOST_BYTES || link.contains('#') {
        return None;
    }
    let page = after_scheme(link)?.strip_prefix("//open/w/")?;
    let (path, query) = match page.split_once('?') {
        Some((path, query)) => (path, Some(query)),
        None => (page, None),
    };
    let workspace = path.strip_suffix('/').unwrap_or(path);
    if workspace.len() != WORKSPACE_DIGITS || !workspace.bytes().all(|digit| matches!(digit, b'0'..=b'9' | b'a'..=b'f')) {
        return None;
    }
    let (mut artifact, mut item) = (None, None);
    for parameter in query.into_iter().flat_map(|query| query.split('&')) {
        let (name, value) = parameter.split_once('=')?;
        let known = match name {
            "artifact" => &mut artifact,
            "item" => &mut item,
            _ => return None,
        };
        if known.replace(decoded(value)?).is_some() {
            return None;
        }
    }
    let place = format!("w/{workspace}/");
    match (artifact, item) {
        (None, None) => Some(place),
        (Some(artifact), None) => Some(format!("{place}?artifact={}", encoded(&artifact))),
        (Some(artifact), Some(item)) if artifact == "attention" => Some(format!("{place}?artifact=attention&item={}", encoded(&item))),
        _ => None,
    }
}

/// What the app was started with.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Arguments {
    pub check: bool,
    pub hidden: bool,
    pub link: Option<String>,
}

impl Arguments {
    /// Reads the process's arguments, the program first. A link leaves every other argument out, because text that breaks out of its quotes
    /// becomes arguments of its own.
    pub fn read<Argument: Into<OsString>>(arguments: impl IntoIterator<Item = Argument>) -> Arguments {
        let mut read = Arguments::default();
        for argument in arguments.into_iter().skip(1).map(Into::into) {
            if after_scheme(&argument.to_string_lossy()).is_some() {
                // A link that is not UTF-8 names no page, and replacing its bytes could make it name one.
                let link = argument.into_string().unwrap_or_else(|_| format!("{LINK_SCHEME}:"));
                return Arguments { link: Some(link), ..Arguments::default() };
            }
            read.check |= argument == "--check";
            read.hidden |= argument == crate::shell::HIDDEN;
        }
        read
    }

    /// What a second start with these arguments asks of the app that runs.
    pub fn second_start(self) -> Event {
        match self.link {
            Some(link) => Event::LinkOpened { link },
            None => Event::SecondInstance,
        }
    }
}

/// What follows the scheme and its colon, for a text of the app's scheme.
fn after_scheme(text: &str) -> Option<&str> {
    let (scheme, rest) = text.split_once(':')?;
    scheme.eq_ignore_ascii_case(LINK_SCHEME).then_some(rest)
}

/// The text of a parameter's value, where `+` is a space as in the review app's own addresses. An empty value, a percent sign without its
/// two digits, bytes that are not UTF-8, and a control character make it no value.
fn decoded(value: &str) -> Option<String> {
    let mut bytes = Vec::with_capacity(value.len());
    let mut rest = value.bytes();
    while let Some(byte) = rest.next() {
        bytes.push(match byte {
            b'%' => hex(rest.next()?)? << 4 | hex(rest.next()?)?,
            b'+' => b' ',
            _ => byte,
        });
    }
    String::from_utf8(bytes).ok().filter(|text| !text.is_empty() && !text.contains(char::is_control))
}

fn hex(digit: u8) -> Option<u8> {
    char::from(digit).to_digit(16).and_then(|digit| u8::try_from(digit).ok())
}

fn encoded(value: &str) -> String {
    byte_serialize(value.as_bytes()).collect()
}

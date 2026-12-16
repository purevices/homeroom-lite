//! Teams meeting link validation (same rules as links.ts).

const HOSTS: [&str; 3] = ["teams.microsoft.com", "teams.cloud.microsoft", "teams.live.com"];

/// A Teams meeting join link: https, default port, no user info, a known host and path.
pub fn valid(url: &str) -> bool {
    let Some(rest) = strip_prefix_ignore_case(url, "https://") else { return false };
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..end];
    if authority.contains('@') || authority.contains(':') {
        return false;
    }
    let host = authority.to_ascii_lowercase();
    if !HOSTS.contains(&host.as_str()) {
        return false;
    }
    let path_end = rest[end..].find(['?', '#']).map_or(rest.len(), |i| end + i);
    let path = &rest[end..path_end];
    path.starts_with("/l/meetup-join/") || path.starts_with("/meet/")
}

fn strip_prefix_ignore_case<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    if text.len() >= prefix.len() && text.is_char_boundary(prefix.len()) && text[..prefix.len()].eq_ignore_ascii_case(prefix) {
        Some(&text[prefix.len()..])
    } else {
        None
    }
}

/// The Teams app protocol version of a meeting link. The passcode stays case-sensitive.
pub fn desktop_link(url: &str) -> Option<String> {
    valid(url).then(|| format!("msteams://{}", &url["https://".len()..]))
}

/// Enough of a saved link to recognise it, without showing the whole meeting id.
pub fn hint(url: &str) -> Option<String> {
    let rest = strip_prefix_ignore_case(url, "https://")?;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let host = &rest[..end];
    let path_end = rest[end..].find(['?', '#']).map_or(rest.len(), |i| end + i);
    let path = percent_decode(&rest[end..path_end]);
    let tail: String = path.trim_end_matches('/').chars().filter(|c| c.is_alphanumeric()).collect();
    let chars: Vec<char> = tail.chars().collect();
    let last: String = chars[chars.len().saturating_sub(6)..].iter().collect();
    Some(format!("{host}/…{last}"))
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = |b: u8| (b as char).to_digit(16);
            if let (Some(high), Some(low)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push((high * 16 + low) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

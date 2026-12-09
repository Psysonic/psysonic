// ── Bandsintown ──────────────────────────────────────────────────────────────
// Public REST API: https://rest.bandsintown.com/artists/{name}/events?app_id=…
// Bandsintown whitelists app IDs — arbitrary strings now return 403 Forbidden.
// `js_app_id` is the ID their own embeddable widget uses. With it the events
// endpoint can answer `200 []` while the artist endpoint still counts upcoming
// events, so an empty list is only trusted once the artist endpoint confirms
// zero upcoming events. Anything else is reported as unavailable, never empty.
pub const BANDSINTOWN_APP_ID: &str = "js_app_id";

#[derive(serde::Serialize, Default, specta::Type)]
pub struct BandsintownEvent {
    datetime: String, // ISO 8601 (e.g. "2026-04-23T20:30:00")
    venue_name: String,
    venue_city: String,
    venue_region: String,
    venue_country: String,
    url: String,
    on_sale_datetime: String,
    lineup: Vec<String>,
}

/// Why the tour-date source gave no usable answer. Distinct from an empty
/// list, which means the artist really has no upcoming shows.
#[derive(Debug, PartialEq, Eq)]
pub enum EventsUnavailable {
    /// Request could not be sent or the connection failed.
    Network,
    /// The server answered with a non-2xx status (e.g. 403 for a rejected app id).
    Status(u16),
    /// The body did not have the expected JSON shape.
    Body,
    /// The event list was empty although the artist reports this many
    /// upcoming events: the list is being withheld from this app id.
    Withheld(u64),
}

impl std::fmt::Display for EventsUnavailable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Network => write!(f, "unavailable: network error"),
            Self::Status(code) => write!(f, "unavailable: HTTP {code}"),
            Self::Body => write!(f, "unavailable: unexpected response body"),
            Self::Withheld(count) => {
                write!(f, "unavailable: {count} upcoming events withheld")
            }
        }
    }
}

/// Turn a Bandsintown events response into events. Only a 2xx answer whose
/// body is a JSON array counts as data; everything else is unavailable.
pub fn parse_events_response(
    status: u16,
    body: &str,
) -> Result<Vec<BandsintownEvent>, EventsUnavailable> {
    if !(200..300).contains(&status) {
        return Err(EventsUnavailable::Status(status));
    }
    let raw: serde_json::Value = serde_json::from_str(body).map_err(|_| EventsUnavailable::Body)?;
    let arr = raw.as_array().ok_or(EventsUnavailable::Body)?;
    Ok(arr.iter().take(20).map(event_from_json).collect())
}

/// Decide whether an empty event list can be trusted, from the artist
/// endpoint's answer: only an artist that reports zero upcoming events
/// really has no shows.
pub fn confirm_no_upcoming_events(status: u16, body: &str) -> Result<(), EventsUnavailable> {
    if !(200..300).contains(&status) {
        return Err(EventsUnavailable::Status(status));
    }
    let raw: serde_json::Value = serde_json::from_str(body).map_err(|_| EventsUnavailable::Body)?;
    match raw.get("upcoming_event_count").and_then(|v| v.as_u64()) {
        Some(0) => Ok(()),
        Some(count) => Err(EventsUnavailable::Withheld(count)),
        None => Err(EventsUnavailable::Body),
    }
}

async fn get_text(client: &reqwest::Client, url: &str) -> Result<(u16, String), EventsUnavailable> {
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|_| EventsUnavailable::Network)?;
    let status = resp.status().as_u16();
    let body = resp.text().await.map_err(|_| EventsUnavailable::Network)?;
    Ok((status, body))
}

async fn fetch_events(artist_name: &str) -> Result<Vec<BandsintownEvent>, EventsUnavailable> {
    // Bandsintown expects the artist name URL-encoded; their API treats `/` as a
    // path separator (so e.g. AC/DC must be encoded as AC%252FDC).
    let encoded: String = url::form_urlencoded::byte_serialize(artist_name.as_bytes()).collect();
    let artist_url = format!(
        "https://rest.bandsintown.com/artists/{}?app_id={}",
        encoded, BANDSINTOWN_APP_ID
    );
    let events_url = format!(
        "https://rest.bandsintown.com/artists/{}/events?app_id={}",
        encoded, BANDSINTOWN_APP_ID
    );
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|_| EventsUnavailable::Network)?;
    let (status, body) = get_text(&client, &events_url).await?;
    let events = parse_events_response(status, &body)?;
    if events.is_empty() {
        let (status, body) = get_text(&client, &artist_url).await?;
        confirm_no_upcoming_events(status, &body)?;
    }
    Ok(events)
}

fn str_field(value: &serde_json::Value, key: &str) -> String {
    value
        .get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

fn event_from_json(item: &serde_json::Value) -> BandsintownEvent {
    let venue = item
        .get("venue")
        .cloned()
        .unwrap_or(serde_json::Value::Null);
    let lineup = item
        .get("lineup")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|s| s.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    BandsintownEvent {
        datetime: str_field(item, "datetime"),
        venue_name: str_field(&venue, "name"),
        venue_city: str_field(&venue, "city"),
        venue_region: str_field(&venue, "region"),
        venue_country: str_field(&venue, "country"),
        url: str_field(item, "url"),
        on_sale_datetime: str_field(item, "on_sale_datetime"),
        lineup,
    }
}

/// Fetch upcoming Bandsintown events for an artist by name.
/// `Ok(vec![])` means the artist has no upcoming shows. Any failure (network,
/// non-2xx status, unexpected body, withheld list) is an error, so the UI can
/// hide the tour section instead of claiming there are no shows.
#[tauri::command]
#[specta::specta]
pub async fn fetch_bandsintown_events(
    artist_name: String,
) -> Result<Vec<BandsintownEvent>, String> {
    let trimmed = artist_name.trim();
    if trimmed.is_empty() {
        return Ok(vec![]);
    }
    fetch_events(trimmed).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forbidden_status_is_unavailable() {
        let body = r#"{"errorMessage":"Forbidden"}"#;
        assert_eq!(
            parse_events_response(403, body).err(),
            Some(EventsUnavailable::Status(403))
        );
    }

    #[test]
    fn non_array_body_is_unavailable() {
        let body = r#"{"errorMessage":"[NotFound] The artist was not found"}"#;
        assert_eq!(
            parse_events_response(200, body).err(),
            Some(EventsUnavailable::Body)
        );
    }

    #[test]
    fn invalid_json_is_unavailable() {
        assert_eq!(
            parse_events_response(200, "<html>oops</html>").err(),
            Some(EventsUnavailable::Body)
        );
    }

    #[test]
    fn empty_list_with_upcoming_count_is_withheld() {
        // The events endpoint answered `200 []`, but the artist reports shows.
        let artist = r#"{"name":"Band","upcoming_event_count":24}"#;
        assert_eq!(
            confirm_no_upcoming_events(200, artist).err(),
            Some(EventsUnavailable::Withheld(24))
        );
    }

    #[test]
    fn empty_list_confirmed_by_zero_count_is_no_shows() {
        let artist = r#"{"name":"Band","upcoming_event_count":0}"#;
        assert_eq!(confirm_no_upcoming_events(200, artist), Ok(()));
    }

    #[test]
    fn unconfirmable_empty_list_is_unavailable() {
        assert_eq!(
            confirm_no_upcoming_events(200, r#"{"name":"Band"}"#).err(),
            Some(EventsUnavailable::Body)
        );
        assert_eq!(
            confirm_no_upcoming_events(403, "{}").err(),
            Some(EventsUnavailable::Status(403))
        );
    }

    #[test]
    fn empty_array_is_no_shows() {
        let events = parse_events_response(200, "[]").expect("empty array is data");
        assert!(events.is_empty());
    }

    #[test]
    fn events_are_mapped_and_capped_at_twenty() {
        let one = r#"{"datetime":"2027-04-23T20:30:00","url":"https://example.invalid/e",
            "on_sale_datetime":"","lineup":["Band","Opener"],
            "venue":{"name":"Hall","city":"City","region":"","country":"Country"}}"#;
        let body = format!("[{}]", vec![one; 25].join(","));
        let events = parse_events_response(200, &body).expect("array is data");
        assert_eq!(events.len(), 20);
        let first = &events[0];
        assert_eq!(first.datetime, "2027-04-23T20:30:00");
        assert_eq!(first.venue_name, "Hall");
        assert_eq!(first.venue_city, "City");
        assert_eq!(first.venue_country, "Country");
        assert_eq!(first.lineup, vec!["Band".to_string(), "Opener".to_string()]);
    }
}

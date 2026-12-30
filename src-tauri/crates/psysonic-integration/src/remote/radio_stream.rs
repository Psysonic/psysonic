//! Raw bytes of a live radio station for the webview.
//!
//! Some stations, or a redirect in front of them, send no CORS headers, so the
//! page cannot read them itself. The webview pulls chunk by chunk: when it stops
//! asking (paused, enough buffered), the connection is not read any further.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use psysonic_core::log_sanitize::reqwest_error_text;
use psysonic_core::user_agent::subsonic_wire_user_agent;
use tauri::ipc::Response as RawResponse;
use tauri::State;

const OPEN_TIMEOUT: Duration = Duration::from_secs(10);
const READ_TIMEOUT: Duration = Duration::from_secs(10);
/// Stations send a dozen small packets per second. Collect them for this long,
/// or until there is this much, so the webview needs only a few calls.
const BATCH_TIME: Duration = Duration::from_millis(400);
const BATCH_BYTES: usize = 16 * 1024;

/// The station being read. There is one at most: opening another one drops it,
/// so a reloaded page cannot leave connections behind.
#[derive(Default)]
pub struct RadioStreamState {
    slot: Mutex<Slot>,
}

#[derive(Default)]
struct Slot {
    /// Id of the newest open request.
    latest: u32,
    stream: Option<Arc<tokio::sync::Mutex<reqwest::Response>>>,
}

/// An open station. The headers are passed on as sent.
#[derive(Debug, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RadioStreamInfo {
    pub(super) id: u32,
    pub(super) content_type: Option<String>,
    pub(super) content_length: Option<String>,
}

impl RadioStreamState {
    pub(super) async fn open(&self, url: &str) -> Result<RadioStreamInfo, String> {
        let id = {
            let mut slot = self.slot.lock().unwrap();
            slot.latest = slot.latest.wrapping_add(1);
            slot.stream = None;
            slot.latest
        };

        let client = reqwest::Client::builder()
            .user_agent(subsonic_wire_user_agent())
            .read_timeout(READ_TIMEOUT)
            .build()
            .map_err(|e| e.to_string())?;
        let response = tokio::time::timeout(OPEN_TIMEOUT, client.get(url).send())
            .await
            .map_err(|_| "radio stream: connection timed out".to_string())?
            .and_then(reqwest::Response::error_for_status)
            .map_err(reqwest_error_text)?;

        let header = |name| {
            let value = response.headers().get(name)?;
            value.to_str().ok().map(str::to_string)
        };
        let info = RadioStreamInfo {
            id,
            content_type: header(reqwest::header::CONTENT_TYPE),
            content_length: header(reqwest::header::CONTENT_LENGTH),
        };

        let mut slot = self.slot.lock().unwrap();
        if slot.latest != id {
            return Err("radio stream: replaced by a newer station".to_string());
        }
        slot.stream = Some(Arc::new(tokio::sync::Mutex::new(response)));
        Ok(info)
    }

    /// The next bytes, or an empty vector once the server has ended the stream.
    pub(super) async fn read(&self, id: u32) -> Result<Vec<u8>, String> {
        let stream = self.current(id)?;
        let mut response = stream.lock().await;
        let first = response.chunk().await.map_err(reqwest_error_text)?;
        let Some(first) = first else {
            return Ok(Vec::new());
        };
        let mut batch = first.to_vec();
        let deadline = tokio::time::Instant::now() + BATCH_TIME;
        while batch.len() < BATCH_BYTES {
            match tokio::time::timeout_at(deadline, response.chunk()).await {
                Ok(Ok(Some(bytes))) => batch.extend_from_slice(&bytes),
                // An ended response reports its end again on the next read.
                Ok(Ok(None)) | Err(_) => break,
                Ok(Err(e)) => return Err(reqwest_error_text(e)),
            }
        }
        self.current(id)?;
        Ok(batch)
    }

    pub(super) fn close(&self, id: u32) {
        let mut slot = self.slot.lock().unwrap();
        if slot.latest == id {
            slot.stream = None;
        }
    }

    fn current(&self, id: u32) -> Result<Arc<tokio::sync::Mutex<reqwest::Response>>, String> {
        let slot = self.slot.lock().unwrap();
        slot.stream
            .clone()
            .filter(|_| slot.latest == id)
            .ok_or_else(|| "radio stream: closed".to_string())
    }
}

/// Connect to a station. Replaces the one that is currently open.
#[tauri::command]
#[specta::specta]
pub async fn radio_stream_open(
    url: String,
    state: State<'_, RadioStreamState>,
) -> Result<RadioStreamInfo, String> {
    state.open(&url).await
}

/// Wait for the next bytes of an open station. An empty body means the end.
// NOT specta-collected: raw binary body, which specta cannot describe. Stays hand-written on generate_handler!.
#[tauri::command]
pub async fn radio_stream_read(
    id: u32,
    state: State<'_, RadioStreamState>,
) -> Result<RawResponse, String> {
    state.read(id).await.map(RawResponse::new)
}

/// Disconnect. Does nothing when another station has been opened since.
#[tauri::command]
#[specta::specta]
pub fn radio_stream_close(id: u32, state: State<'_, RadioStreamState>) {
    state.close(id);
}

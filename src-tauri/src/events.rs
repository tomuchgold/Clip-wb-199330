use crate::library::types::LibraryItem;
use serde::Serialize;

pub const CLIPBOARD_CAPTURED: &str = "clipboard://captured";
pub const CAPTURE_STATE_CHANGED: &str = "capture://state-changed";
pub const LIBRARY_CHANGED: &str = "library://changed";
pub const COMPOSE_CHANGED: &str = "compose://changed";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardCapturedPayload {
    pub item: LibraryItem,
    pub duplicate: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureStatePayload {
    pub running: bool,
    pub paused: bool,
}

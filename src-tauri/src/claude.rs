//! Verbindung zu Claude Desktop (Erweiterung "NerdShelf").
//!
//! NerdShelf hält den Arbeitsordner der Erweiterung aktuell
//! (Dokumente\NerdShelf\Claude):
//!   Kit\        Anleitung, Formate, Prüfregeln, Werkzeuge — bei jedem Start auf
//!               den Stand dieser Version gebracht (claude_sync_kit)
//!   Abenteuer\  Bibeln, schreibt die Erweiterung
//!   Eingang\    Dateien, die Claude an NerdShelf schickt; nach dem Import → erledigt\
//!   Bilder\     eigene Kartenbilder
//!   Kampagnen\  Stand der eigenen Kampagnen (kampagnen.json) und exportierte
//!               Karten, schreibt NerdShelf
//!   Anfragen\   Fragen der Erweiterung an NerdShelf (<id>.json) und die
//!               Antworten (<id>.antwort.json)
//! Dazu ~/.nerdshelf/claude.json mit dem tatsächlichen Ordner, damit die
//! Erweiterung ihn auch bei verschobenen Dokumenten findet, und nerdshelf.json:
//! läuft NerdShelf gerade, wer ist angemeldet, welcher Spieltisch ist offen.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;

const KIT: &str = "Kit";
const INBOX: &str = "Eingang";
const DONE: &str = "erledigt";
const FAILED: &str = "fehler";
const CAMPAIGNS: &str = "Kampagnen";
const REQUESTS: &str = "Anfragen";
const SUBDIRS: [&str; 6] = [KIT, "Abenteuer", INBOX, "Bilder", CAMPAIGNS, REQUESTS];
/// Unbeantwortete Anfragen und nicht abgeholte Antworten räumt NerdShelf weg.
const STALE_MS: u64 = 10 * 60 * 1000;

fn base_dir(app: &AppHandle) -> Result<PathBuf, String> {
  let docs = app.path().document_dir().map_err(|e| e.to_string())?;
  Ok(docs.join("NerdShelf").join("Claude"))
}

fn ensure_dirs_in(base: &Path) -> Result<(), String> {
  for sub in SUBDIRS {
    fs::create_dir_all(base.join(sub)).map_err(|e| format!("{}: {e}", base.join(sub).display()))?;
  }
  Ok(())
}

fn ensure_dirs(app: &AppHandle) -> Result<PathBuf, String> {
  let base = base_dir(app)?;
  ensure_dirs_in(&base)?;
  // Wegweiser für die Erweiterung (best effort).
  if let Ok(home) = app.path().home_dir() {
    let dir = home.join(".nerdshelf");
    let _ = fs::create_dir_all(&dir);
    let body = serde_json::json!({ "ordner": base.to_string_lossy() }).to_string();
    let _ = fs::write(dir.join("claude.json"), body);
  }
  Ok(base)
}

/// Nur ein Dateiname, kein Pfad.
fn file_name_ok(name: &str) -> bool {
  !name.is_empty()
    && name.len() <= 120
    && !name.starts_with('.')
    && !name.contains("..")
    && !name.chars().any(|c| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
}

fn is_inbox_file(name: &str) -> bool {
  let n = name.to_ascii_lowercase();
  n.ends_with(".nsbrew") || n.ends_with(".nsmap")
}

#[derive(Serialize)]
pub struct ClaudeInfo {
  ordner: String,
  kit: Option<serde_json::Value>,
  verbindung: Option<serde_json::Value>,
}

fn read_json(path: &Path) -> Option<serde_json::Value> {
  fs::read_to_string(path).ok().and_then(|s| serde_json::from_str(&s).ok())
}

/// Ordner, installiertes Kit und letzter Start der Erweiterung.
#[tauri::command]
pub fn claude_info(app: AppHandle) -> Result<ClaudeInfo, String> {
  let base = base_dir(&app)?;
  Ok(ClaudeInfo {
    ordner: base.to_string_lossy().into_owned(),
    kit: read_json(&base.join(KIT).join("index.json")),
    verbindung: read_json(&base.join("verbindung.json")),
  })
}

#[derive(Deserialize)]
pub struct KitFile {
  name: String,
  data: Vec<u8>,
}

/// Kit-Ordner auf den Stand dieser Version bringen. `index` ist der Inhalt von
/// index.json; ist er schon da, passiert nichts (Rückgabe false).
#[tauri::command]
pub fn claude_sync_kit(app: AppHandle, index: String, files: Vec<KitFile>) -> Result<bool, String> {
  let base = ensure_dirs(&app)?;
  sync_kit_in(&base, &index, &files)
}

fn sync_kit_in(base: &Path, index: &str, files: &[KitFile]) -> Result<bool, String> {
  let kit = base.join(KIT);
  let index_path = kit.join("index.json");
  if fs::read_to_string(&index_path).map(|s| s == index).unwrap_or(false) {
    return Ok(false);
  }
  let mut keep: Vec<String> = vec!["index.json".into()];
  for f in files {
    if !file_name_ok(&f.name) {
      return Err(format!("Ungültiger Dateiname: {}", f.name));
    }
    fs::write(kit.join(&f.name), &f.data).map_err(|e| format!("{}: {e}", f.name))?;
    keep.push(f.name.to_ascii_lowercase());
  }
  // Was die neue Version nicht mehr hat, kommt weg.
  if let Ok(entries) = fs::read_dir(&kit) {
    for entry in entries.flatten() {
      let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
      if entry.path().is_file() && !keep.contains(&name) {
        let _ = fs::remove_file(entry.path());
      }
    }
  }
  // index.json zuletzt: erst dann gilt das Kit als vollständig.
  fs::write(&index_path, index).map_err(|e| e.to_string())?;
  Ok(true)
}

/// Erweiterung (.mcpb) speichern und mit dem zuständigen Programm öffnen —
/// Claude Desktop zeigt dann den Installationsdialog.
#[tauri::command]
pub fn claude_open_extension(app: AppHandle, data: Vec<u8>) -> Result<String, String> {
  let dir = app.path().temp_dir().map_err(|e| e.to_string())?.join("NerdShelf");
  fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  let path = dir.join("NerdShelf.mcpb");
  fs::write(&path, data).map_err(|e| e.to_string())?;
  let shown = path.to_string_lossy().into_owned();
  app.opener().open_path(shown.clone(), None::<&str>).map_err(|e| e.to_string())?;
  Ok(shown)
}

/// Arbeitsordner (oder einen Unterordner) im Explorer öffnen.
#[tauri::command]
pub fn claude_open_folder(app: AppHandle, sub: Option<String>) -> Result<(), String> {
  let base = ensure_dirs(&app)?;
  let dir = match sub.as_deref() {
    Some(s) if SUBDIRS.contains(&s) => base.join(s),
    _ => base,
  };
  app.opener().open_path(dir.to_string_lossy().into_owned(), None::<&str>).map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct InboxFile {
  name: String,
  size: u64,
  modified: u64,
  /// Wohin die Datei gehört (Kampagne, ggf. Karte) — steht als erstes Feld in
  /// der Datei; gelesen wird nur der Anfang.
  ziel: Option<serde_json::Value>,
}

fn now_ms() -> u64 {
  SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn modified_ms(meta: &fs::Metadata) -> u64 {
  meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// `{"ziel": {...}, ...}` → das Ziel-Objekt, ohne die (evtl. große) Datei ganz zu lesen.
fn peek_ziel(path: &Path) -> Option<serde_json::Value> {
  use std::io::Read;
  let mut head = Vec::with_capacity(16 * 1024);
  fs::File::open(path).ok()?.take(16 * 1024).read_to_end(&mut head).ok()?;
  let mut s: &[u8] = &head;
  if s.starts_with(&[0xEF, 0xBB, 0xBF]) {
    s = &s[3..];
  }
  let skip_ws = |s: &[u8]| -> usize { s.iter().take_while(|c| c.is_ascii_whitespace()).count() };
  s = &s[skip_ws(s)..];
  s = s.strip_prefix(b"{")?;
  s = &s[skip_ws(s)..];
  s = s.strip_prefix(b"\"ziel\"")?;
  s = &s[skip_ws(s)..];
  s = s.strip_prefix(b":")?;
  let mut values = serde_json::Deserializer::from_slice(s).into_iter::<serde_json::Value>();
  match values.next() {
    Some(Ok(v)) if v.is_object() => Some(v),
    _ => None,
  }
}

/// Dateien im Eingang, neueste zuerst.
#[tauri::command]
pub fn claude_inbox(app: AppHandle) -> Result<Vec<InboxFile>, String> {
  Ok(inbox_in(&base_dir(&app)?))
}

fn inbox_in(base: &Path) -> Vec<InboxFile> {
  let dir = base.join(INBOX);
  let mut out = Vec::new();
  if let Ok(entries) = fs::read_dir(&dir) {
    for entry in entries.flatten() {
      let name = entry.file_name().to_string_lossy().into_owned();
      let Ok(meta) = entry.metadata() else { continue };
      if !meta.is_file() || !is_inbox_file(&name) {
        continue;
      }
      let modified = modified_ms(&meta);
      let ziel = peek_ziel(&entry.path());
      out.push(InboxFile { name, size: meta.len(), modified, ziel });
    }
  }
  out.sort_by(|a, b| b.modified.cmp(&a.modified));
  out
}

fn inbox_path(base: &Path, name: &str) -> Result<PathBuf, String> {
  if !file_name_ok(name) || !is_inbox_file(name) {
    return Err(format!("Ungültiger Dateiname: {name}"));
  }
  Ok(base.join(INBOX).join(name))
}

#[tauri::command]
pub fn claude_inbox_read(app: AppHandle, name: String) -> Result<String, String> {
  fs::read_to_string(inbox_path(&base_dir(&app)?, &name)?).map_err(|e| e.to_string())
}

/// Nach dem Import: Datei nach Eingang\erledigt verschieben (gleichnamige
/// ersetzen), bei `fehler` nach Eingang\fehler. `ergebnis` (JSON-Text) landet
/// daneben als <name>.ergebnis.json — die Erweiterung meldet es Claude.
#[tauri::command]
pub fn claude_inbox_done(app: AppHandle, name: String, ergebnis: Option<String>, fehler: Option<bool>) -> Result<(), String> {
  inbox_done_in(&base_dir(&app)?, &name, ergebnis.as_deref(), fehler.unwrap_or(false))
}

fn inbox_done_in(base: &Path, name: &str, ergebnis: Option<&str>, failed: bool) -> Result<(), String> {
  let from = inbox_path(base, name)?;
  let inbox = base.join(INBOX);
  let result_name = format!("{name}.ergebnis.json");
  // Veraltete Ergebnisse derselben Datei weg, damit niemand ein altes liest.
  for sub in [DONE, FAILED] {
    let _ = fs::remove_file(inbox.join(sub).join(&result_name));
  }
  let dir = inbox.join(if failed { FAILED } else { DONE });
  fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  let to = dir.join(name);
  if to.exists() {
    let _ = fs::remove_file(&to);
  }
  fs::rename(&from, &to).map_err(|e| e.to_string())?;
  if let Some(body) = ergebnis {
    write_atomic(&dir.join(&result_name), body.as_bytes())?;
  }
  Ok(())
}

/// Erst in eine Nebendatei schreiben, dann umbenennen: Leser sehen nie eine halbe Datei.
fn write_atomic(path: &Path, data: &[u8]) -> Result<(), String> {
  if let Some(dir) = path.parent() {
    fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
  }
  let tmp = path.with_extension("tmp-ns");
  fs::write(&tmp, data).map_err(|e| format!("{}: {e}", path.display()))?;
  if path.exists() {
    let _ = fs::remove_file(path);
  }
  fs::rename(&tmp, path).map_err(|e| format!("{}: {e}", path.display()))
}

// ── Anfragen der Erweiterung ────────────────────────────────────────────

#[derive(Serialize)]
pub struct ClaudeRequest {
  id: String,
  body: String,
}

fn request_id_ok(id: &str) -> bool {
  file_name_ok(id) && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Offene Anfragen (Anfragen\<id>.json), älteste zuerst. Liegengebliebenes wird aufgeräumt.
#[tauri::command]
pub fn claude_requests(app: AppHandle) -> Result<Vec<ClaudeRequest>, String> {
  Ok(requests_in(&base_dir(&app)?))
}

fn requests_in(base: &Path) -> Vec<ClaudeRequest> {
  let dir = base.join(REQUESTS);
  let now = now_ms();
  let mut found: Vec<(u64, ClaudeRequest)> = Vec::new();
  let Ok(entries) = fs::read_dir(&dir) else { return Vec::new() };
  for entry in entries.flatten() {
    let name = entry.file_name().to_string_lossy().into_owned();
    let Ok(meta) = entry.metadata() else { continue };
    if !meta.is_file() {
      continue;
    }
    let age = now.saturating_sub(modified_ms(&meta));
    if name.ends_with(".antwort.json") || name.ends_with(".tmp-ns") || !name.ends_with(".json") {
      if age > STALE_MS {
        let _ = fs::remove_file(entry.path());
      }
      continue;
    }
    if age > STALE_MS || meta.len() > 1024 * 1024 {
      let _ = fs::remove_file(entry.path());
      continue;
    }
    let id = name.trim_end_matches(".json").to_string();
    if !request_id_ok(&id) {
      continue;
    }
    if let Ok(body) = fs::read_to_string(entry.path()) {
      found.push((modified_ms(&meta), ClaudeRequest { id, body }));
    }
  }
  found.sort_by_key(|(t, _)| *t);
  found.into_iter().map(|(_, r)| r).collect()
}

/// Antwort schreiben (Anfragen\<id>.antwort.json) und die Anfrage entfernen.
#[tauri::command]
pub fn claude_answer(app: AppHandle, id: String, body: String) -> Result<(), String> {
  answer_in(&base_dir(&app)?, &id, &body)
}

fn answer_in(base: &Path, id: &str, body: &str) -> Result<(), String> {
  if !request_id_ok(id) {
    return Err(format!("Ungültige Anfrage: {id}"));
  }
  let dir = base.join(REQUESTS);
  write_atomic(&dir.join(format!("{id}.antwort.json")), body.as_bytes())?;
  let _ = fs::remove_file(dir.join(format!("{id}.json")));
  Ok(())
}

// ── Dateien für Claude (Kampagnen-Stand, exportierte Karten) ───────────

/// "Kampagnen/<...>/<datei>" (höchstens drei Ebenen darunter) → Pfad im Arbeitsordner.
fn write_target(base: &Path, path: &str) -> Result<PathBuf, String> {
  let parts: Vec<&str> = path.split('/').collect();
  if parts.len() < 2 || parts.len() > 4 || parts[0] != CAMPAIGNS || !parts[1..].iter().all(|p| file_name_ok(p)) {
    return Err(format!("Ungültiger Pfad: {path}"));
  }
  Ok(parts.iter().fold(base.to_path_buf(), |acc, p| acc.join(p)))
}

/// Text oder Bytes in den Kampagnen-Ordner schreiben; liefert den vollen Pfad.
#[tauri::command]
pub fn claude_write(app: AppHandle, path: String, text: Option<String>, data: Option<Vec<u8>>) -> Result<String, String> {
  let target = write_target(&ensure_dirs(&app)?, &path)?;
  let bytes = match (text, data) {
    (Some(t), _) => t.into_bytes(),
    (None, Some(d)) => d,
    (None, None) => return Err("Kein Inhalt.".into()),
  };
  write_atomic(&target, &bytes)?;
  Ok(target.to_string_lossy().into_owned())
}

// ── Lebenszeichen und Wächter ───────────────────────────────────────────

/// Was die Oberfläche über sich meldet (angemeldet, offener Spieltisch …).
#[derive(Default)]
pub struct ClaudeState(Mutex<serde_json::Value>);

fn write_heartbeat(base: &Path, state: &serde_json::Value) -> Result<(), String> {
  // Erst, wenn die Erweiterung sich einmal gemeldet hat: ohne Claude schreibt
  // die App hier nichts.
  if !base.join("verbindung.json").exists() {
    return Ok(());
  }
  let mut v = if state.is_object() { state.clone() } else { serde_json::json!({}) };
  v["zeit"] = serde_json::json!(now_ms());
  write_atomic(&base.join("nerdshelf.json"), v.to_string().as_bytes())
}

#[tauri::command]
pub fn claude_set_state(app: AppHandle, state: tauri::State<ClaudeState>, data: serde_json::Value) -> Result<(), String> {
  if let Ok(mut cur) = state.0.lock() {
    *cur = data.clone();
  }
  write_heartbeat(&base_dir(&app)?, &data)
}

/// Kennung von Eingang und Anfragen: ändert sie sich, gibt es etwas zu tun.
fn folder_signature(base: &Path) -> String {
  let mut sig = String::new();
  for (sub, keep) in [(INBOX, is_inbox_file as fn(&str) -> bool), (REQUESTS, |n: &str| n.ends_with(".json") && !n.ends_with(".antwort.json"))] {
    let Ok(entries) = fs::read_dir(base.join(sub)) else { continue };
    let mut names: Vec<String> = entries
      .flatten()
      .filter_map(|e| {
        let name = e.file_name().to_string_lossy().into_owned();
        let meta = e.metadata().ok()?;
        (meta.is_file() && keep(&name)).then(|| format!("{sub}/{name}:{}:{}", meta.len(), modified_ms(&meta)))
      })
      .collect();
    names.sort();
    sig.push_str(&names.join("|"));
    sig.push(';');
  }
  sig
}

/// Läuft im Hintergrund, solange NerdShelf offen ist: meldet neue Dateien im
/// Eingang und neue Anfragen sofort an die Oberfläche (Ereignis
/// "claude-changed" — auch wenn das Fenster verdeckt ist) und hält
/// nerdshelf.json frisch, sobald die Oberfläche ihren Stand gemeldet hat.
pub fn start_watcher(app: AppHandle) {
  std::thread::spawn(move || {
    let Ok(base) = base_dir(&app) else { return };
    let mut last = String::new();
    let mut tick: u32 = 0;
    loop {
      std::thread::sleep(Duration::from_millis(1000));
      let sig = folder_signature(&base);
      if sig != last {
        last = sig;
        let _ = app.emit("claude-changed", ());
      }
      tick = tick.wrapping_add(1);
      if tick % 10 == 0 {
        let state = app.try_state::<ClaudeState>().and_then(|s| s.0.lock().ok().map(|g| g.clone()));
        if let Some(v) = state.filter(|v| !v.is_null()) {
          let _ = write_heartbeat(&base, &v);
        }
      }
    }
  });
}

#[cfg(test)]
mod tests {
  use super::*;

  fn temp_base(tag: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    let base = std::env::temp_dir().join(format!("ns-claude-{tag}-{nanos}"));
    ensure_dirs_in(&base).unwrap();
    base
  }
  fn file(name: &str, body: &str) -> KitFile {
    KitFile { name: name.into(), data: body.as_bytes().to_vec() }
  }

  #[test]
  fn names_must_be_plain_file_names() {
    assert!(file_name_ok("karte.nsmap"));
    assert!(file_name_ok("Folterkeller Homebrew.nsbrew"));
    for bad in ["", "../x.nsbrew", "a/b.nsmap", "a\\b.nsmap", "C:x.nsmap", ".versteckt", "a..b"] {
      assert!(!file_name_ok(bad), "{bad}");
    }
    assert!(is_inbox_file("X.NSBREW") && is_inbox_file("y.nsmap") && !is_inbox_file("z.json"));
  }

  #[test]
  fn sync_writes_once_and_removes_stale_files() {
    let base = temp_base("sync");
    let kit = base.join(KIT);
    fs::write(kit.join("alt.md"), "weg damit").unwrap();
    let files = vec![file("anleitung.md", "A"), file("server.mjs", "S")];
    assert!(sync_kit_in(&base, "{\"version\":\"1\"}", &files).unwrap());
    assert_eq!(fs::read_to_string(kit.join("anleitung.md")).unwrap(), "A");
    assert!(!kit.join("alt.md").exists());
    assert_eq!(fs::read_to_string(kit.join("index.json")).unwrap(), "{\"version\":\"1\"}");
    // Gleicher Index: nichts zu tun.
    assert!(!sync_kit_in(&base, "{\"version\":\"1\"}", &[file("anleitung.md", "B")]).unwrap());
    assert_eq!(fs::read_to_string(kit.join("anleitung.md")).unwrap(), "A");
    // Neuer Index: neu geschrieben.
    assert!(sync_kit_in(&base, "{\"version\":\"2\"}", &[file("anleitung.md", "B")]).unwrap());
    assert_eq!(fs::read_to_string(kit.join("anleitung.md")).unwrap(), "B");
    assert!(!kit.join("server.mjs").exists());
    assert!(sync_kit_in(&base, "{}", &[file("../boese.md", "x")]).is_err());
    let _ = fs::remove_dir_all(&base);
  }

  #[test]
  fn inbox_lists_and_moves_files() {
    let base = temp_base("inbox");
    let inbox = base.join(INBOX);
    fs::write(inbox.join("a.nsbrew"), "{}").unwrap();
    fs::write(inbox.join("b.nsmap"), "{}").unwrap();
    fs::write(inbox.join("notiz.txt"), "nein").unwrap();
    let names: Vec<String> = inbox_in(&base).into_iter().map(|f| f.name).collect();
    assert_eq!(names.len(), 2);
    assert!(names.contains(&"a.nsbrew".to_string()) && names.contains(&"b.nsmap".to_string()));
    inbox_done_in(&base, "a.nsbrew", None, false).unwrap();
    assert!(inbox.join(DONE).join("a.nsbrew").exists());
    // Gleichnamige erledigte Datei wird ersetzt.
    fs::write(inbox.join("a.nsbrew"), "{\"neu\":1}").unwrap();
    inbox_done_in(&base, "a.nsbrew", None, false).unwrap();
    assert_eq!(fs::read_to_string(inbox.join(DONE).join("a.nsbrew")).unwrap(), "{\"neu\":1}");
    assert_eq!(inbox_in(&base).len(), 1);
    assert!(inbox_done_in(&base, "../b.nsmap", None, false).is_err());
    assert!(inbox_path(&base, "x.json").is_err());
    let _ = fs::remove_dir_all(&base);
  }

  #[test]
  fn inbox_reads_target_and_writes_results() {
    let base = temp_base("ziel");
    let inbox = base.join(INBOX);
    fs::write(inbox.join("k.nsmap"), "{\"ziel\":{\"kampagne\":\"c1\",\"karte\":\"m1\"},\"format\":\"nerdshelf-map\"}").unwrap();
    fs::write(inbox.join("p.nsmap"), "{\n  \"ziel\": {\"kampagne\": \"c2\"},\n  \"levels\": []\n}").unwrap();
    fs::write(inbox.join("o.nsbrew"), "{\"format\":\"nerdshelf-homebrew\",\"ziel\":{\"kampagne\":\"c3\"}}").unwrap();
    let list = inbox_in(&base);
    let ziel = |n: &str| list.iter().find(|f| f.name == n).unwrap().ziel.clone();
    assert_eq!(ziel("k.nsmap").unwrap()["karte"], "m1");
    assert_eq!(ziel("p.nsmap").unwrap()["kampagne"], "c2");
    assert!(ziel("o.nsbrew").is_none(), "Ziel nur als erstes Feld");
    inbox_done_in(&base, "k.nsmap", Some("{\"ok\":true}"), false).unwrap();
    assert_eq!(fs::read_to_string(inbox.join(DONE).join("k.nsmap.ergebnis.json")).unwrap(), "{\"ok\":true}");
    // Erneut geschickt und gescheitert: altes Ergebnis weg, neues unter fehler.
    fs::write(inbox.join("k.nsmap"), "{}").unwrap();
    inbox_done_in(&base, "k.nsmap", Some("{\"ok\":false}"), true).unwrap();
    assert!(!inbox.join(DONE).join("k.nsmap.ergebnis.json").exists());
    assert!(inbox.join(FAILED).join("k.nsmap").exists());
    assert_eq!(fs::read_to_string(inbox.join(FAILED).join("k.nsmap.ergebnis.json")).unwrap(), "{\"ok\":false}");
    let _ = fs::remove_dir_all(&base);
  }

  #[test]
  fn requests_are_listed_answered_and_checked() {
    let base = temp_base("anfragen");
    let dir = base.join(REQUESTS);
    fs::write(dir.join("a1.json"), "{\"art\":\"kampagnen\"}").unwrap();
    fs::write(dir.join("x.antwort.json"), "{}").unwrap();
    fs::write(dir.join("böse.id.json"), "{}").unwrap();
    let list = requests_in(&base);
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].id, "a1");
    answer_in(&base, "a1", "{\"ok\":true}").unwrap();
    assert!(!dir.join("a1.json").exists());
    assert_eq!(fs::read_to_string(dir.join("a1.antwort.json")).unwrap(), "{\"ok\":true}");
    assert!(answer_in(&base, "../x", "{}").is_err());
    assert!(requests_in(&base).is_empty());
    let _ = fs::remove_dir_all(&base);
  }

  #[test]
  fn writes_only_below_campaigns() {
    let base = temp_base("schreiben");
    assert!(write_target(&base, "Kampagnen/kampagnen.json").is_ok());
    assert!(write_target(&base, "Kampagnen/folterkeller/vorschau/keller.jpg").is_ok());
    for bad in ["kampagnen.json", "Kit/server.mjs", "Kampagnen/../Kit/x", "Kampagnen/a/b/c/d.json", "Kampagnen/", "Kampagnen/a\\b"] {
      assert!(write_target(&base, bad).is_err(), "{bad}");
    }
    let p = write_target(&base, "Kampagnen/x/y.json").unwrap();
    write_atomic(&p, b"{}").unwrap();
    assert_eq!(fs::read_to_string(&p).unwrap(), "{}");
    let sig = folder_signature(&base);
    fs::write(base.join(INBOX).join("neu.nsbrew"), "{}").unwrap();
    assert_ne!(sig, folder_signature(&base));
    let _ = fs::remove_dir_all(&base);
  }
}

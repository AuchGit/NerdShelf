//! Verbindung zu Claude Desktop (Erweiterung "NerdShelf").
//!
//! NerdShelf hält den Arbeitsordner der Erweiterung aktuell
//! (Dokumente\NerdShelf\Claude):
//!   Kit\        Anleitung, Formate, Prüfregeln, Werkzeuge — bei jedem Start auf
//!               den Stand dieser Version gebracht (claude_sync_kit)
//!   Abenteuer\  Bibeln, schreibt die Erweiterung
//!   Eingang\    Dateien, die Claude an NerdShelf schickt; nach dem Import → erledigt\
//!   Bilder\     Kartenbilder und Bilder für Homebrew; Bilder, die Claude
//!               bestellt, erzeugt die App (.warteschlange.json, schreibt nur sie)
//!   Kampagnen\  Stand der eigenen Kampagnen (kampagnen.json) und exportierte
//!               Karten, schreibt NerdShelf
//!   Anfragen\   Fragen der Erweiterung an NerdShelf (<id>.json) und die
//!               Antworten (<id>.antwort.json)
//! Verweise "bild:<name>" in Dateien aus dem Eingang löst claude_inbox_read
//! mit den Bildern aus Bilder\ auf. Auf Wunsch holt der Wächter neue
//! NerdShelf-Dateien aus dem Download-Ordner in den Eingang (downloads.json).
//! Dazu ~/.nerdshelf/claude.json mit dem tatsächlichen Ordner, damit die
//! Erweiterung ihn auch bei verschobenen Dokumenten findet, und nerdshelf.json:
//! läuft NerdShelf gerade, wer ist angemeldet, welcher Spieltisch ist offen.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;

const KIT: &str = "Kit";
const INBOX: &str = "Eingang";
const DONE: &str = "erledigt";
const FAILED: &str = "fehler";
const CAMPAIGNS: &str = "Kampagnen";
const REQUESTS: &str = "Anfragen";
const IMAGES: &str = "Bilder";
const SUBDIRS: [&str; 6] = [KIT, "Abenteuer", INBOX, IMAGES, CAMPAIGNS, REQUESTS];
/// Bilder, die Claude bestellt hat und die App noch erzeugt (liegt in Bilder\).
const QUEUE: &str = ".warteschlange.json";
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

fn is_image_file(name: &str) -> bool {
  let n = name.to_ascii_lowercase();
  [".png", ".jpg", ".jpeg", ".webp"].iter().any(|e| n.ends_with(e))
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
  /// Bilder, auf die die Datei mit "bild:<name>" verweist und die in Bilder\
  /// (noch) fehlen — die App wartet damit, solange sie sie gerade erzeugt.
  bilder: Vec<String>,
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
      let bilder = missing_images(&entry.path(), meta.len(), modified, &base.join(IMAGES));
      out.push(InboxFile { name, size: meta.len(), modified, ziel, bilder });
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

/// Inhalt einer Datei aus dem Eingang; "bild:<name>" wird durch das Bild aus
/// Bilder\ ersetzt (data:-URL), soweit es dort liegt.
#[tauri::command]
pub fn claude_inbox_read(app: AppHandle, name: String) -> Result<String, String> {
  let base = base_dir(&app)?;
  let text = fs::read_to_string(inbox_path(&base, &name)?).map_err(|e| e.to_string())?;
  Ok(resolve_image_refs(&text, &base.join(IMAGES)))
}

// ── Bilder ──────────────────────────────────────────────────────────────

/// "bild:keller.jpg" → "keller.jpg" (nur ein Dateiname mit Bild-Endung).
fn image_ref_name(s: &str) -> Option<String> {
  let t = s.trim();
  t.get(..5).filter(|p| p.eq_ignore_ascii_case("bild:"))?;
  let name = t[5..].trim();
  (file_name_ok(name) && is_image_file(name)).then(|| name.to_string())
}

/// Alle "bild:<name>"-Zeichenketten eines JSON-Texts: (Anfang, Ende) des
/// Tokens samt Anführungszeichen und der Dateiname.
fn image_refs(text: &str) -> Vec<(usize, usize, String)> {
  let b = text.as_bytes();
  let mut out = Vec::new();
  let mut i = 0;
  while i < b.len() {
    if b[i] != b'"' {
      i += 1;
      continue;
    }
    let start = i;
    i += 1;
    while i < b.len() && b[i] != b'"' {
      if b[i] == b'\\' {
        i += 1;
      }
      i += 1;
    }
    if i >= b.len() {
      break;
    }
    i += 1;
    // '"' und '\' kommen in UTF-8 nie mitten in einem Zeichen vor: Grenzen passen.
    let tok = &text[start..i];
    if tok.len() > 7 && tok.as_bytes()[1..6].eq_ignore_ascii_case(b"bild:") {
      if let Some(name) = serde_json::from_str::<String>(tok).ok().and_then(|s| image_ref_name(&s)) {
        out.push((start, i, name));
      }
    }
  }
  out
}

fn base64(data: &[u8]) -> String {
  const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
  for c in data.chunks(3) {
    let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
    out.push(T[(n >> 18 & 63) as usize] as char);
    out.push(T[(n >> 12 & 63) as usize] as char);
    out.push(if c.len() > 1 { T[(n >> 6 & 63) as usize] as char } else { '=' });
    out.push(if c.len() > 2 { T[(n & 63) as usize] as char } else { '=' });
  }
  out
}

fn image_mime(name: &str, data: &[u8]) -> &'static str {
  if data.starts_with(&[0x89, b'P', b'N', b'G']) {
    "image/png"
  } else if data.starts_with(&[0xFF, 0xD8]) {
    "image/jpeg"
  } else if data.len() > 12 && &data[0..4] == b"RIFF" && &data[8..12] == b"WEBP" {
    "image/webp"
  } else {
    let n = name.to_ascii_lowercase();
    if n.ends_with(".png") {
      "image/png"
    } else if n.ends_with(".webp") {
      "image/webp"
    } else {
      "image/jpeg"
    }
  }
}

fn resolve_image_refs(text: &str, dir: &Path) -> String {
  let refs = image_refs(text);
  if refs.is_empty() {
    return text.to_string();
  }
  let mut urls: HashMap<String, Option<String>> = HashMap::new();
  let mut out = String::with_capacity(text.len());
  let mut last = 0;
  for (start, end, name) in refs {
    let url = urls.entry(name.to_ascii_lowercase()).or_insert_with(|| {
      let data = fs::read(dir.join(&name)).ok().filter(|d| d.len() > 32)?;
      Some(format!("\"data:{};base64,{}\"", image_mime(&name, &data), base64(&data)))
    });
    if let Some(u) = url {
      out.push_str(&text[last..start]);
      out.push_str(u);
      last = end;
    }
  }
  out.push_str(&text[last..]);
  out
}

/// Verweise einer Eingangsdatei, deren Bild in Bilder\ fehlt. Die Verweise
/// selbst merkt sich der Wächter je Datei (Größe + Änderungszeit).
fn missing_images(path: &Path, size: u64, modified: u64, dir: &Path) -> Vec<String> {
  static REFS: OnceLock<Mutex<HashMap<PathBuf, (u64, u64, Vec<String>)>>> = OnceLock::new();
  let cache = REFS.get_or_init(|| Mutex::new(HashMap::new()));
  let cached = cache.lock().ok().and_then(|c| c.get(path).filter(|(s, m, _)| *s == size && *m == modified).map(|(_, _, r)| r.clone()));
  let names = match cached {
    Some(r) => r,
    None => {
      let mut names: Vec<String> = Vec::new();
      if size <= 48 * 1024 * 1024 {
        if let Ok(text) = fs::read_to_string(path) {
          for (_, _, n) in image_refs(&text) {
            if !names.iter().any(|x| x.eq_ignore_ascii_case(&n)) {
              names.push(n);
            }
          }
        }
      }
      if let Ok(mut c) = cache.lock() {
        if c.len() > 200 {
          c.clear();
        }
        c.insert(path.to_path_buf(), (size, modified, names.clone()));
      }
      names
    }
  };
  names.into_iter().filter(|n| !dir.join(n).is_file()).collect()
}

/// Erzeugtes Bild in Bilder\ ablegen; liefert den vollen Pfad.
#[tauri::command]
pub fn claude_image_save(app: AppHandle, name: String, data: Vec<u8>) -> Result<String, String> {
  image_save_in(&ensure_dirs(&app)?, &name, &data)
}

fn image_save_in(base: &Path, name: &str, data: &[u8]) -> Result<String, String> {
  if !file_name_ok(name) || !is_image_file(name) {
    return Err(format!("Ungültiger Bildname: {name}"));
  }
  if data.len() < 100 || data.len() > 16 * 1024 * 1024 {
    return Err("Bild ist leer oder zu groß.".into());
  }
  let path = base.join(IMAGES).join(name);
  write_atomic(&path, data)?;
  Ok(path.to_string_lossy().into_owned())
}

/// Warteschlange der bestellten Bilder lesen und (mit `text`) vorher ersetzen.
#[tauri::command]
pub fn claude_image_queue(app: AppHandle, text: Option<String>) -> Result<String, String> {
  let path = ensure_dirs(&app)?.join(IMAGES).join(QUEUE);
  if let Some(t) = text {
    write_atomic(&path, t.as_bytes())?;
  }
  Ok(fs::read_to_string(&path).unwrap_or_default())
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

/// Kennung von Eingang, Anfragen und Bildern: ändert sie sich, gibt es etwas zu tun.
fn folder_signature(base: &Path) -> String {
  let mut sig = String::new();
  for (sub, keep) in [
    (INBOX, is_inbox_file as fn(&str) -> bool),
    (REQUESTS, |n: &str| n.ends_with(".json") && !n.ends_with(".antwort.json")),
    (IMAGES, is_image_file),
  ] {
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

// ── Download-Ordner ─────────────────────────────────────────────────────
// Dateien, die man sich von Claude im Browser oder am Handy herunterlädt,
// landen im Download-Ordner. Ist das Abholen an, kopiert der Wächter neue
// NerdShelf-Dateien von dort in den Eingang; die Datei im Download-Ordner
// bleibt liegen. Standard: an, sobald die Claude-Erweiterung verbunden ist.

const DOWNLOADS: &str = "downloads.json";
/// Nur Dateien, die seit dem Einschalten und in den letzten 6 Stunden kamen.
const DL_MAX_AGE: u64 = 6 * 60 * 60 * 1000;
/// Erst abholen, wenn die Datei 2 s nicht mehr geändert wurde.
const DL_SETTLE: u64 = 2000;
const DL_MAX_SIZE: u64 = 64 * 1024 * 1024;

#[derive(Serialize, Deserialize, Default)]
struct DownloadsState {
  #[serde(default, skip_serializing_if = "Option::is_none")]
  an: Option<bool>,
  #[serde(default)]
  seit: u64,
  /// Schon angesehene Dateien: Name → Änderungszeit.
  #[serde(default)]
  gesehen: BTreeMap<String, u64>,
}

fn downloads_state(base: &Path) -> DownloadsState {
  fs::read_to_string(base.join(DOWNLOADS)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn save_downloads_state(base: &Path, st: &DownloadsState) -> Result<(), String> {
  write_atomic(&base.join(DOWNLOADS), serde_json::to_string(st).map_err(|e| e.to_string())?.as_bytes())
}

fn downloads_on(base: &Path, st: &DownloadsState) -> bool {
  st.an.unwrap_or_else(|| base.join("verbindung.json").exists())
}

/// `"format": "nerdshelf-map"` bzw. `"nerdshelf-homebrew"` im Dateianfang → Endung.
fn format_ext(head: &str) -> Option<&'static str> {
  let mut rest = head;
  while let Some(i) = rest.find("\"format\"") {
    rest = &rest[i + 8..];
    let v = rest.trim_start().strip_prefix(':').map(str::trim_start).unwrap_or("");
    if v.starts_with("\"nerdshelf-map\"") {
      return Some(".nsmap");
    }
    if v.starts_with("\"nerdshelf-homebrew\"") {
      return Some(".nsbrew");
    }
  }
  None
}

/// Endung, unter der die Datei in den Eingang kommt; None = keine NerdShelf-Datei.
fn download_kind(path: &Path, name: &str) -> Option<&'static str> {
  use std::io::Read;
  let n = name.to_ascii_lowercase();
  if n.ends_with(".nsmap") {
    return Some(".nsmap");
  }
  if n.ends_with(".nsbrew") {
    return Some(".nsbrew");
  }
  let mut head = Vec::with_capacity(16 * 1024);
  fs::File::open(path).ok()?.take(16 * 1024).read_to_end(&mut head).ok()?;
  format_ext(&String::from_utf8_lossy(&head))
}

/// "karte.nsmap.json" → "karte.nsmap", "karte.json" (Karte) → "karte.nsmap".
fn download_target_name(name: &str, ext: &str) -> Option<String> {
  let mut stem = name.to_string();
  let lower = name.to_ascii_lowercase();
  if !lower.ends_with(ext) {
    for suffix in [".json", ".txt"] {
      if lower.ends_with(suffix) {
        stem.truncate(stem.len() - suffix.len());
        break;
      }
    }
    if !stem.to_ascii_lowercase().ends_with(ext) {
      stem.push_str(ext);
    }
  }
  file_name_ok(&stem).then_some(stem)
}

/// Neue NerdShelf-Dateien aus `dl` in den Eingang kopieren; liefert ihre Namen.
fn pick_downloads_in(base: &Path, dl: &Path, now: u64) -> Vec<String> {
  let mut st = downloads_state(base);
  if !downloads_on(base, &st) {
    return Vec::new();
  }
  if st.seit == 0 {
    // Gerade erst an: was schon da liegt, bleibt liegen.
    st.seit = now;
    let _ = save_downloads_state(base, &st);
    return Vec::new();
  }
  let mut taken = Vec::new();
  let mut changed = false;
  if let Ok(entries) = fs::read_dir(dl) {
    for entry in entries.flatten() {
      let name = entry.file_name().to_string_lossy().into_owned();
      let lower = name.to_ascii_lowercase();
      if ![".nsmap", ".nsbrew", ".json", ".txt"].iter().any(|e| lower.ends_with(e)) {
        continue;
      }
      let Ok(meta) = entry.metadata() else { continue };
      let m = modified_ms(&meta);
      let age = now.saturating_sub(m);
      if !meta.is_file() || meta.len() == 0 || meta.len() > DL_MAX_SIZE || m < st.seit || age > DL_MAX_AGE || age < DL_SETTLE {
        continue;
      }
      if st.gesehen.get(&name) == Some(&m) {
        continue;
      }
      st.gesehen.insert(name.clone(), m);
      changed = true;
      let Some(target) = download_kind(&entry.path(), &name).and_then(|ext| download_target_name(&name, ext)) else { continue };
      if let Ok(data) = fs::read(entry.path()) {
        if write_atomic(&base.join(INBOX).join(&target), &data).is_ok() {
          taken.push(target);
        }
      }
    }
  }
  let before = st.gesehen.len();
  st.gesehen.retain(|_, m| now.saturating_sub(*m) <= DL_MAX_AGE + 60 * 60 * 1000);
  if changed || st.gesehen.len() != before {
    let _ = save_downloads_state(base, &st);
  }
  taken
}

#[derive(Serialize)]
pub struct DownloadsInfo {
  an: bool,
  ordner: Option<String>,
}

/// Abholen aus dem Download-Ordner abfragen bzw. (mit `an`) ein- oder ausschalten.
#[tauri::command]
pub fn claude_downloads(app: AppHandle, an: Option<bool>) -> Result<DownloadsInfo, String> {
  let base = base_dir(&app)?;
  let mut st = downloads_state(&base);
  if let Some(v) = an {
    ensure_dirs(&app)?;
    if v && !downloads_on(&base, &st) {
      st.seit = now_ms();
    }
    st.an = Some(v);
    save_downloads_state(&base, &st)?;
  }
  Ok(DownloadsInfo {
    an: downloads_on(&base, &st),
    ordner: app.path().download_dir().ok().map(|p| p.to_string_lossy().into_owned()),
  })
}

/// Läuft im Hintergrund, solange NerdShelf offen ist: meldet neue Dateien im
/// Eingang, neue Anfragen und neue Bilder sofort an die Oberfläche (Ereignis
/// "claude-changed" — auch wenn das Fenster verdeckt ist), holt auf Wunsch
/// Dateien aus dem Download-Ordner ("claude-downloads") und hält
/// nerdshelf.json frisch, sobald die Oberfläche ihren Stand gemeldet hat.
pub fn start_watcher(app: AppHandle) {
  std::thread::spawn(move || {
    let Ok(base) = base_dir(&app) else { return };
    let downloads = app.path().download_dir().ok();
    let mut last = String::new();
    let mut tick: u32 = 0;
    loop {
      std::thread::sleep(Duration::from_millis(1000));
      if tick % 3 == 0 {
        if let Some(dl) = &downloads {
          let taken = pick_downloads_in(&base, dl, now_ms());
          if !taken.is_empty() {
            let _ = app.emit("claude-downloads", taken);
          }
        }
      }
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
    let sig = folder_signature(&base);
    fs::write(base.join(IMAGES).join("neu.jpg"), "x").unwrap();
    assert_ne!(sig, folder_signature(&base), "neue Bilder melden sich auch");
    let _ = fs::remove_dir_all(&base);
  }

  #[test]
  fn base64_matches_the_standard() {
    assert_eq!(base64(b"Man"), "TWFu");
    assert_eq!(base64(b"Ma"), "TWE=");
    assert_eq!(base64(b"M"), "TQ==");
    assert_eq!(base64(b""), "");
    assert_eq!(base64(&[0xFF, 0xD8, 0xFF, 0xE0]), "/9j/4A==");
  }

  #[test]
  fn image_refs_are_found_and_resolved() {
    let base = temp_base("bilder");
    let jpg: Vec<u8> = [&[0xFF, 0xD8, 0xFF][..], &[7u8; 60][..]].concat();
    fs::write(base.join(IMAGES).join("hexe.jpg"), &jpg).unwrap();
    // Python schreibt Umlaute als \u-Folgen; Gross-/Kleinschreibung egal.
    let text = r#"{"token": "bild:hexe.jpg", "image": "Bild: Krähe.png", "x": "bild:fehlt.webp", "note": "kein bild:hexe.jpg", "esc": "a\"b", "pfad": "bild:../x.jpg"}"#;
    let refs: Vec<String> = image_refs(text).into_iter().map(|r| r.2).collect();
    assert_eq!(refs, vec!["hexe.jpg", "Krähe.png", "fehlt.webp"]);
    let escaped = "{\"a\": \"bild:Kr\\u00e4he.png\"}";
    assert_eq!(image_refs(escaped)[0].2, "Krähe.png");
    let out = resolve_image_refs(text, &base.join(IMAGES));
    let v: serde_json::Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["token"], format!("data:image/jpeg;base64,{}", base64(&jpg)));
    assert_eq!(v["image"], "Bild: Krähe.png", "fehlende Bilder bleiben als Verweis");
    assert_eq!(v["note"], "kein bild:hexe.jpg");
    assert_eq!(v["esc"], "a\"b");
    assert_eq!(resolve_image_refs("{\"a\": 1}", &base.join(IMAGES)), "{\"a\": 1}");
    // Eingang meldet die fehlenden Bilder je Datei.
    fs::write(base.join(INBOX).join("npc.nsbrew"), text).unwrap();
    let list = inbox_in(&base);
    assert_eq!(list[0].bilder, vec!["Krähe.png", "fehlt.webp"]);
    fs::write(base.join(IMAGES).join("fehlt.webp"), b"RIFF0000WEBPxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx").unwrap();
    assert_eq!(inbox_in(&base)[0].bilder, vec!["Krähe.png"]);
    let _ = fs::remove_dir_all(&base);
  }

  #[test]
  fn images_are_saved_only_with_plain_names() {
    let base = temp_base("speichern");
    let data = vec![1u8; 200];
    assert!(image_save_in(&base, "wirt.jpg", &data).is_ok());
    assert_eq!(fs::read(base.join(IMAGES).join("wirt.jpg")).unwrap(), data);
    for bad in ["../wirt.jpg", "wirt.exe", ".warteschlange.json", "a/b.png"] {
      assert!(image_save_in(&base, bad, &data).is_err(), "{bad}");
    }
    assert!(image_save_in(&base, "leer.jpg", &[1, 2]).is_err());
    let _ = fs::remove_dir_all(&base);
  }

  #[test]
  fn downloads_are_recognised_and_renamed() {
    assert_eq!(format_ext(r#"{"ziel":{"kampagne":"x"},"format" : "nerdshelf-map"}"#), Some(".nsmap"));
    assert_eq!(format_ext(r#"{"format":"nerdshelf-homebrew"}"#), Some(".nsbrew"));
    assert_eq!(format_ext(r#"{"format":"anderes","name":"nerdshelf-map"}"#), None);
    assert_eq!(download_target_name("karte.nsmap", ".nsmap").as_deref(), Some("karte.nsmap"));
    assert_eq!(download_target_name("karte.nsmap.json", ".nsmap").as_deref(), Some("karte.nsmap"));
    assert_eq!(download_target_name("Hexe (1).json", ".nsbrew").as_deref(), Some("Hexe (1).nsbrew"));
    assert_eq!(download_target_name("notiz.txt", ".nsmap").as_deref(), Some("notiz.nsmap"));
  }

  #[test]
  fn downloads_are_picked_once_and_only_when_on() {
    let base = temp_base("downloads");
    let dl = base.join("dl");
    fs::create_dir_all(&dl).unwrap();
    let later = now_ms() + 60_000; // so tun, als wäre eine Minute vergangen
    // Aus (keine Verbindung, nichts eingeschaltet): nichts passiert, nichts geschrieben.
    fs::write(dl.join("a.nsmap"), "{}").unwrap();
    assert!(pick_downloads_in(&base, &dl, later).is_empty());
    assert!(!base.join(DOWNLOADS).exists());
    // Eingeschaltet: erst ab jetzt; was schon da lag, bleibt liegen.
    save_downloads_state(&base, &DownloadsState { an: Some(true), ..Default::default() }).unwrap();
    assert!(pick_downloads_in(&base, &dl, now_ms()).is_empty());
    let seit = downloads_state(&base).seit;
    assert!(seit > 0);
    let mut st = downloads_state(&base);
    st.seit = seit - 10_000; // die folgenden Dateien kamen „danach"
    save_downloads_state(&base, &st).unwrap();
    fs::write(dl.join("b.nsbrew"), r#"{"format":"nerdshelf-homebrew"}"#).unwrap();
    fs::write(dl.join("c.nsmap.json"), r#"{"format":"nerdshelf-map"}"#).unwrap();
    fs::write(dl.join("d.json"), r#"{"anderes":1}"#).unwrap();
    fs::write(dl.join("e.pdf"), "x").unwrap();
    let mut got = pick_downloads_in(&base, &dl, later);
    got.sort();
    assert_eq!(got, vec!["a.nsmap", "b.nsbrew", "c.nsmap"]);
    assert!(base.join(INBOX).join("c.nsmap").exists());
    assert!(dl.join("c.nsmap.json").exists(), "Original bleibt liegen");
    // Kein zweites Mal.
    assert!(pick_downloads_in(&base, &dl, later).is_empty());
    // Ausgeschaltet: nichts mehr.
    let mut st = downloads_state(&base);
    st.an = Some(false);
    st.gesehen.clear();
    save_downloads_state(&base, &st).unwrap();
    assert!(pick_downloads_in(&base, &dl, later).is_empty());
    // Zu frisch (wird noch geschrieben) oder zu alt: nicht abholen.
    let mut st = downloads_state(&base);
    st.an = Some(true);
    save_downloads_state(&base, &st).unwrap();
    assert!(pick_downloads_in(&base, &dl, now_ms()).is_empty(), "jünger als 2 s");
    assert!(pick_downloads_in(&base, &dl, later + DL_MAX_AGE).is_empty(), "älter als 6 h");
    let _ = fs::remove_dir_all(&base);
  }
}

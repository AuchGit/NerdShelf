//! Verbindung zu Claude Desktop (Erweiterung "NerdShelf").
//!
//! NerdShelf hält den Arbeitsordner der Erweiterung aktuell
//! (Dokumente\NerdShelf\Claude):
//!   Kit\        Anleitung, Formate, Prüfregeln, Werkzeuge — bei jedem Start auf
//!               den Stand dieser Version gebracht (claude_sync_kit)
//!   Abenteuer\  Bibeln, schreibt die Erweiterung
//!   Eingang\    Dateien, die Claude an NerdShelf schickt; nach dem Import → erledigt\
//!   Bilder\     eigene Kartenbilder
//! Dazu ~/.nerdshelf/claude.json mit dem tatsächlichen Ordner, damit die
//! Erweiterung ihn auch bei verschobenen Dokumenten findet.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

const KIT: &str = "Kit";
const INBOX: &str = "Eingang";
const DONE: &str = "erledigt";
const SUBDIRS: [&str; 4] = [KIT, "Abenteuer", INBOX, "Bilder"];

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
      let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
      out.push(InboxFile { name, size: meta.len(), modified });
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

/// Nach dem Import: Datei nach Eingang\erledigt verschieben (gleichnamige ersetzen).
#[tauri::command]
pub fn claude_inbox_done(app: AppHandle, name: String) -> Result<(), String> {
  inbox_done_in(&base_dir(&app)?, &name)
}

fn inbox_done_in(base: &Path, name: &str) -> Result<(), String> {
  let from = inbox_path(base, name)?;
  let done = base.join(INBOX).join(DONE);
  fs::create_dir_all(&done).map_err(|e| e.to_string())?;
  let to = done.join(name);
  if to.exists() {
    let _ = fs::remove_file(&to);
  }
  fs::rename(&from, &to).map_err(|e| e.to_string())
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
    inbox_done_in(&base, "a.nsbrew").unwrap();
    assert!(inbox.join(DONE).join("a.nsbrew").exists());
    // Gleichnamige erledigte Datei wird ersetzt.
    fs::write(inbox.join("a.nsbrew"), "{\"neu\":1}").unwrap();
    inbox_done_in(&base, "a.nsbrew").unwrap();
    assert_eq!(fs::read_to_string(inbox.join(DONE).join("a.nsbrew")).unwrap(), "{\"neu\":1}");
    assert_eq!(inbox_in(&base).len(), 1);
    assert!(inbox_done_in(&base, "../b.nsmap").is_err());
    assert!(inbox_path(&base, "x.json").is_err());
    let _ = fs::remove_dir_all(&base);
  }
}

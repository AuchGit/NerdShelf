mod claude;
mod relay;

/// Sign-in from AuchLauncher: started from there, the app gets a one-time code
/// for the account signed in in the launcher (AUCH_HANDOFF). Handed out once;
/// the frontend redeems it only when nobody is signed in yet.
#[tauri::command]
fn take_handoff() -> Option<String> {
  use std::sync::atomic::{AtomicBool, Ordering};
  static TAKEN: AtomicBool = AtomicBool::new(false);
  if TAKEN.swap(true, Ordering::Relaxed) {
    return None;
  }
  std::env::var("AUCH_HANDOFF").ok().filter(|c| !c.trim().is_empty() && c.len() < 200)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let mut builder = tauri::Builder::default();

  // Single instance (desktop): opening a nerdshelf:// link while the app runs
  // hands the link to this window (deep-link feature) and brings it to the
  // front instead of launching a second copy. Must be the first plugin.
  #[cfg(desktop)]
  {
    builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
      use tauri::Manager;
      if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
      }
    }));
  }

  builder = builder
    // nerdshelf:// links; the frontend turns them into routes.
    .plugin(tauri_plugin_deep_link::init())
    // Embedded VTT relay: hosted by the GM's app, auto-started on session start.
    .manage(relay::RelayState::default())
    .manage(claude::ClaudeState::default())
    .invoke_handler(tauri::generate_handler![
      relay::start_relay,
      relay::stop_relay,
      relay::list_local_ips,
      take_handoff,
      // Claude-Desktop-Erweiterung: Kit-Ordner, Installation, Eingang, Bilder, Downloads.
      claude::claude_info,
      claude::claude_sync_kit,
      claude::claude_open_extension,
      claude::claude_open_folder,
      claude::claude_inbox,
      claude::claude_inbox_read,
      claude::claude_inbox_done,
      claude::claude_requests,
      claude::claude_answer,
      claude::claude_write,
      claude::claude_set_state,
      claude::claude_image_save,
      claude::claude_image_queue,
      claude::claude_downloads
    ]);

  // Setup (log plugin nur im Debug)
  builder = builder.setup(|app| {
    // Make sure the scheme points at this installation (the installer
    // registers it too; this also covers dev builds and moved installs).
    #[cfg(any(windows, target_os = "linux"))]
    {
      use tauri_plugin_deep_link::DeepLinkExt;
      let _ = app.deep_link().register_all();
    }
    // Claude-Arbeitsordner beobachten (Eingang, Anfragen der Erweiterung).
    #[cfg(desktop)]
    claude::start_watcher(app.handle().clone());
    if cfg!(debug_assertions) {
      app.handle().plugin(
        tauri_plugin_log::Builder::default()
          .level(log::LevelFilter::Info)
          .build(),
      )?;
    }
    Ok(())
  });

  // Core plugins (plattformunabhängig)
  builder = builder
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_updater::Builder::new().build())
    .plugin(tauri_plugin_process::init())
    .plugin(tauri_plugin_dialog::init())
    // Used by FiveEToolsLink (and any future external-link UI) to open
    // a URL in the user's default browser. Without this plugin, anchor
    // tags inside the Tauri webview do nothing for http(s) targets.
    .plugin(tauri_plugin_opener::init())
    // CORS-free HTTP for fetching remote images (e.g. 5e.tools token art that
    // the webview can't use as a WebGL texture due to missing CORS headers).
    .plugin(tauri_plugin_http::init());

  // Desktop-only plugin (Android-safe)
  #[cfg(not(target_os = "android"))]
  {
    builder = builder.plugin(tauri_plugin_window_state::Builder::default().build());
  }

  builder
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
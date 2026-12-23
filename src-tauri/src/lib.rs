mod ai;
#[cfg(target_os = "macos")]
mod panel;
mod phone;
mod store;

use std::{path::PathBuf, sync::atomic::{AtomicBool, Ordering}};

use base64::{Engine, engine::general_purpose::STANDARD as BASE64};
use serde_json::Value;
use tauri::{
    AppHandle, Emitter, Manager, State, Theme, WebviewUrl, WebviewWindowBuilder, WindowEvent,
    ipc::{InvokeBody, Request, Response},
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    utils::config::BackgroundThrottlingPolicy,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const KEYCHAIN_SERVICE: &str = "local.financial-planner.desktop";

fn data_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("finances.json"))
}

/// Whether the owner has shown who they are since the app opened or locked itself.
struct Unlocked(AtomicBool);

/// Answers "locked" when the user asked for a lock and has not opened it yet.
#[tauri::command]
fn load(app: AppHandle, unlocked: State<Unlocked>) -> Result<Option<Value>, String> {
    let file = data_file(&app)?;
    let data = store::load(&file)?;
    if data.as_ref().is_some_and(|d| d["lock"] == true) && !unlocked.0.load(Ordering::Relaxed) {
        return Err("locked".into());
    }
    if data.is_some() {
        // The file was readable, so keep a copy from the start of this session. Best effort: it must not block opening.
        let _ = std::fs::copy(&file, file.with_file_name("finances.backup.json"));
    }
    Ok(data)
}

// Not async: saves then run one after another on the main thread, in the order they were made.
#[tauri::command]
fn save(app: AppHandle, data: Value) -> Result<(), String> {
    store::save(&data_file(&app)?, &data)
}

/// Touch ID, or the Mac's password where there is none.
#[tauri::command]
async fn unlock(unlocked: State<'_, Unlocked>, reason: String) -> Result<(), String> {
    owner(&reason).await?;
    unlocked.0.store(true, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
fn lock(unlocked: State<Unlocked>) {
    unlocked.0.store(false, Ordering::Relaxed);
}

/// What macOS calls with the user's answer, and where that answer arrives. "held" lives until then.
#[cfg(target_os = "macos")]
type Reply = block2::RcBlock<dyn Fn(objc2::runtime::Bool, *mut objc2_foundation::NSError)>;
#[cfg(target_os = "macos")]
fn yes_or_no(held: impl Sized + 'static) -> (Reply, tokio::sync::oneshot::Receiver<bool>) {
    let (done, answer) = tokio::sync::oneshot::channel();
    let done = std::cell::Cell::new(Some(done));
    let reply = block2::RcBlock::new(move |ok: objc2::runtime::Bool, _: *mut objc2_foundation::NSError| {
        let _ = &held;
        if let Some(done) = done.take() {
            let _ = done.send(ok.as_bool());
        }
    });
    (reply, answer)
}

#[cfg(target_os = "macos")]
async fn owner(reason: &str) -> Result<(), String> {
    use objc2_local_authentication::{LAContext, LAPolicy};
    let answer = {
        let context = unsafe { LAContext::new() };
        // The question is withdrawn when its context goes away, so the reply holds on to it.
        let (reply, answer) = yes_or_no(context.clone());
        let reason = objc2_foundation::NSString::from_str(reason);
        unsafe { context.evaluatePolicy_localizedReason_reply(LAPolicy::DeviceOwnerAuthentication, &reason, &reply) };
        answer
    };
    if answer.await == Ok(true) { Ok(()) } else { Err("It was not unlocked. Try again.".into()) }
}

#[cfg(not(target_os = "macos"))]
async fn owner(_: &str) -> Result<(), String> {
    Err("The lock works on a Mac only.".into())
}

/// Asks where to put it, then says where it went. Nothing when the user changed their mind.
#[tauri::command]
async fn back_up(app: AppHandle, name: String) -> Result<Option<String>, String> {
    let Some(to) = app.dialog().file().set_file_name(name).add_filter("Daysworth backup", &["daysworth"]).blocking_save_file() else { return Ok(None) };
    let to = to.into_path().map_err(|e| e.to_string())?;
    store::back_up(&data_file(&app)?, &photos(&app)?, &to)?;
    Ok(Some(to.display().to_string()))
}

/// Asks for a folder, for the daily copies or for what the phone sends. Starts in iCloud Drive, where both are most use.
#[tauri::command]
async fn pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    let mut panel = app.dialog().file().set_can_create_directories(true);
    if cfg!(target_os = "macos") && let Ok(home) = app.path().home_dir() {
        panel = panel.set_directory(home.join("Library/Mobile Documents/com~apple~CloudDocs"));
    }
    let Some(folder) = panel.blocking_pick_folder() else { return Ok(None) };
    Ok(Some(folder.into_path().map_err(|e| e.to_string())?.display().to_string()))
}

#[tauri::command(async)]
fn back_up_daily(app: AppHandle, folder: PathBuf, weekday: String) -> Result<(), String> {
    store::back_up_daily(&data_file(&app)?, &photos(&app)?, &folder, &weekday)
}

#[tauri::command(async)]
fn phone_look(folder: PathBuf) -> Result<phone::Folder, String> {
    phone::look(&folder)
}

#[tauri::command(async)]
fn phone_read(folder: PathBuf, name: String) -> Result<Response, String> {
    Ok(Response::new(phone::read(&folder, &name)?))
}

#[tauri::command(async)]
fn phone_done(folder: PathBuf, name: String) -> Result<(), String> {
    phone::done(&folder, &name)
}

#[tauri::command(async)]
fn phone_shortcut(app: AppHandle, folder: PathBuf) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return phone::open_shortcut(&folder, &app.path().home_dir().map_err(|e| e.to_string())?, &empty_dir(&app)?);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, folder);
        Err("The iPhone shortcut can be made on a Mac only.".into())
    }
}

#[tauri::command]
async fn restore(app: AppHandle) -> Result<bool, String> {
    let Some(from) = app.dialog().file().add_filter("Daysworth backup", &["daysworth"]).blocking_pick_file() else { return Ok(false) };
    store::restore(&from.into_path().map_err(|e| e.to_string())?, &data_file(&app)?, &photos(&app)?)?;
    Ok(true)
}

/// Whether notices can be shown. The first time, macOS asks the user; after that it answers for them.
#[tauri::command]
async fn may_remind() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use objc2_user_notifications::{UNAuthorizationOptions, UNUserNotificationCenter};
        // macOS ends the program if one outside an app bundle, such as a development run, asks for this.
        if objc2_foundation::NSBundle::mainBundle().bundleIdentifier().is_none() {
            return Err("Notices work in the built app only.".into());
        }
        let answer = {
            let (reply, answer) = yes_or_no(());
            UNUserNotificationCenter::currentNotificationCenter().requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert, &reply);
            answer
        };
        if answer.await != Ok(true) {
            return Err("macOS is not showing notices from Daysworth. Allow them in System Settings, under Notifications.".into());
        }
    }
    Ok(())
}

#[tauri::command]
async fn remind(app: AppHandle, title: String, body: String) -> Result<(), String> {
    may_remind().await?;
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::NSString;
        use objc2_user_notifications::{UNMutableNotificationContent, UNNotificationRequest, UNUserNotificationCenter};
        let _ = app;
        let (content, body) = (UNMutableNotificationContent::new(), NSString::from_str(&body));
        content.setTitle(&NSString::from_str(&title));
        content.setBody(&body);
        // The words are also its name, so saying the same thing again replaces the first notice.
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&body, &content, None);
        UNUserNotificationCenter::currentNotificationCenter().addNotificationRequest_withCompletionHandler(&request, None);
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri_plugin_notification::NotificationExt;
        app.notification().builder().title(title).body(body).show().map_err(|e| e.to_string())
    }
}

/// Whether macOS opens the app at login. macOS keeps the choice, so one made in System Settings shows here too.
#[cfg(target_os = "macos")]
#[tauri::command(async)]
fn at_login() -> bool {
    use objc2_service_management::{SMAppService, SMAppServiceStatus};
    unsafe { SMAppService::mainAppService().status() == SMAppServiceStatus::Enabled }
}

#[cfg(target_os = "macos")]
#[tauri::command(async)]
fn set_at_login(on: bool) -> Result<(), String> {
    use objc2_service_management::{SMAppService, SMAppServiceStatus};
    let service = unsafe { SMAppService::mainAppService() };
    let done = unsafe { if on { service.registerAndReturnError() } else { service.unregisterAndReturnError() } };
    if on && unsafe { service.status() } == SMAppServiceStatus::RequiresApproval {
        return Err("macOS is not letting Daysworth open at login. Allow it in System Settings, under General, Login Items.".into());
    }
    done.map_err(|e| format!("macOS did not accept that: {}", e.localizedDescription()))
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn at_login() -> bool {
    false
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn set_at_login(_on: bool) -> Result<(), String> {
    Err("Opening at login works on a Mac only.".into())
}

/// macOS says so in the event that opens the app. It then stays in the menu bar until it is wanted.
#[cfg(target_os = "macos")]
fn opened_at_login() -> bool {
    const PROPERTY: u32 = u32::from_be_bytes(*b"prdt");
    const AS_LOGIN_ITEM: u32 = u32::from_be_bytes(*b"lgit");
    objc2_foundation::NSAppleEventManager::sharedAppleEventManager()
        .currentAppleEvent()
        .and_then(|event| event.paramDescriptorForKeyword(PROPERTY))
        .is_some_and(|property| property.enumCodeValue() == AS_LOGIN_ITEM)
}

#[cfg(not(target_os = "macos"))]
fn opened_at_login() -> bool {
    false
}

#[tauri::command]
fn theme(app: AppHandle, name: &str) {
    app.set_theme(match name { "auto" => None, "dark" => Some(Theme::Dark), _ => Some(Theme::Light) });
}

// Quick add: a small window over whatever the user is doing. The main window does the work.

fn show_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

fn show_quick(app: &AppHandle) {
    if let Some(quick) = app.get_webview_window("quick") {
        #[cfg(target_os = "macos")]
        panel::show();
        #[cfg(not(target_os = "macos"))]
        {
            let _ = quick.show();
            let _ = quick.set_focus();
        }
        let _ = quick.emit("quick-open", ());
    }
}

#[tauri::command]
fn quick_hide(app: AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        panel::hide();
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(quick) = app.get_webview_window("quick") {
        let _ = quick.hide();
    }
}

#[tauri::command]
fn quick_height(app: AppHandle, height: f64) {
    let height = height.clamp(60.0, 520.0);
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        panel::set_height(height);
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(quick) = app.get_webview_window("quick") {
        let _ = quick.set_size(tauri::LogicalSize::new(QUICK_WIDTH, height));
    }
}

#[tauri::command]
fn open_main(app: AppHandle) {
    show_main(&app);
}

/// Changes the keys that open quick add from any app. Empty turns them off.
#[tauri::command]
fn quick_keys(app: AppHandle, keys: String) -> Result<(), String> {
    let shortcuts = app.global_shortcut();
    shortcuts.unregister_all().map_err(|e| e.to_string())?;
    if keys.is_empty() {
        return Ok(());
    }
    shortcuts.register(keys.as_str()).map_err(|_| "Another app already uses those keys. Pick others.".into())
}

const QUICK_WIDTH: f64 = 600.0;

fn set_up(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // Before the window has drawn anything, so it never flashes in the wrong colours.
    let data = store::load(&data_file(app.handle())?).ok().flatten().unwrap_or_default();
    theme(app.handle().clone(), data["theme"].as_str().unwrap_or_default());
    let quick = WebviewWindowBuilder::new(app, "quick", WebviewUrl::App("quick.html".into()))
        .title("Quick add")
        .inner_size(QUICK_WIDTH, 76.0)
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .visible(false)
        .center()
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .build()?;
    #[cfg(target_os = "macos")]
    quick.with_webview(|view| unsafe { panel::set_up(view.inner(), QUICK_WIDTH, 76.0) })?;
    #[cfg(not(target_os = "macos"))]
    let _ = quick;
    let quick = MenuItem::with_id(app, "quick", "Quick add", true, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", "Open Daysworth", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Daysworth", true, None::<&str>)?;
    TrayIconBuilder::new()
        .icon_templated(tauri::include_image!("icons/tray.png"))
        .tooltip("Daysworth")
        .menu(&Menu::with_items(app, &[&quick, &open, &quit])?)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "quick" => show_quick(app),
            "open" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    if !opened_at_login() {
        show_main(app.handle());
    }
    Ok(())
}

fn photos(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_file(app)?.with_file_name("photos"))
}

/// The photo comes as raw bytes; as JSON it would be several times larger.
#[tauri::command]
fn add_photo(app: AppHandle, request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("That is not a photo this app can keep.".into()) };
    store::add_photo(&photos(&app)?, bytes)
}

#[tauri::command(async)]
fn photo(app: AppHandle, name: String) -> Result<Response, String> {
    Ok(Response::new(store::photo(&photos(&app)?, &name)?))
}

#[tauri::command(async)]
fn remove_photo(app: AppHandle, name: String) -> Result<(), String> {
    store::remove_photo(&photos(&app)?, &name)
}

/// Keys are filed under the endpoint address, so a key never goes to a different service.
fn key_entry(url: &str) -> Result<keyring::Entry, String> {
    let address = ai::chat_url(url)?;
    keyring::Entry::new(KEYCHAIN_SERVICE, address.as_str()).map_err(|e| format!("Could not open the keychain: {e}"))
}

fn read_key(url: &str) -> Result<Option<String>, String> {
    match key_entry(url)?.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("Could not read the key from the keychain: {e}")),
    }
}

#[tauri::command(async)]
fn has_key(url: String) -> Result<bool, String> {
    Ok(read_key(&url)?.is_some())
}

/// An empty key removes the saved one.
#[tauri::command(async)]
fn set_key(url: String, key: String) -> Result<(), String> {
    let entry = key_entry(&url)?;
    let result = if key.trim().is_empty() { entry.delete_credential() } else { entry.set_password(key.trim()) };
    match result {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Could not update the keychain: {e}")),
    }
}

/// The CLIs start in an empty folder, away from the finances file and any project.
fn empty_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("advisor");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    Ok(dir)
}

#[tauri::command]
async fn signed_in(app: AppHandle, provider: String) -> Result<bool, String> {
    ai::signed_in(&provider, &empty_dir(&app)?).await
}

#[tauri::command]
async fn sign_in(app: AppHandle, provider: String) -> Result<(), String> {
    ai::sign_in(&provider, &empty_dir(&app)?).await
}

/// A key typed but not saved yet is used too, so the list can be seen before saving.
#[tauri::command]
async fn models(app: AppHandle, provider: String, url: String, key: String) -> Result<Vec<ai::Model>, String> {
    let dir = empty_dir(&app)?;
    match provider.as_str() {
        "claude" => ai::claude_models(&dir).await,
        "codex" => ai::codex_models(&dir).await,
        _ => {
            let key = if key.trim().is_empty() { read_key(&url)? } else { Some(key.trim().into()) };
            ai::endpoint_models(&url, key).await
        }
    }
}

#[tauri::command]
async fn ask(
    app: AppHandle, provider: String, url: String, model: String,
    system: String, context: String, messages: Vec<ai::Message>, picture: Option<String>,
) -> Result<String, String> {
    let dir = empty_dir(&app)?;
    let shown = picture.as_deref();
    match provider.as_str() {
        "claude" => ai::claude(&model, &system, &context, &messages, shown, &dir).await,
        "codex" => {
            // Codex only takes pictures as files. This one is gone again as soon as it has answered.
            let file = dir.join("picture.jpg");
            if let Some(picture) = shown {
                let bytes = BASE64.decode(picture).map_err(|_| "That photo could not be read.")?;
                std::fs::write(&file, bytes).map_err(|e| format!("Could not hand over the photo: {e}"))?;
            }
            let answer = ai::codex(&model, &system, &context, &messages, shown.map(|_| file.as_path()), &dir).await;
            let _ = std::fs::remove_file(file);
            answer
        }
        "custom" => ai::endpoint(&url, &model, read_key(&url)?, &system, &context, &messages, shown).await,
        _ => Err("Pick an AI in Settings.".into()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default();
    #[cfg(not(target_os = "macos"))]
    let app = app.plugin(tauri_plugin_notification::init());
    app.plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(|app, _, event| {
            if event.state() == ShortcutState::Pressed {
                show_quick(app);
            }
        }).build())
        .manage(Unlocked(AtomicBool::new(false)))
        .setup(set_up)
        // Closing the window keeps the app in the menu bar, so quick add and reminders go on working.
        .on_window_event(|window, event| if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = window.hide();
        })
        .invoke_handler(tauri::generate_handler![
            load, save, unlock, lock, back_up, back_up_daily, pick_folder, phone_look, phone_read, phone_done, phone_shortcut, restore, at_login, set_at_login, may_remind, remind, theme, quick_hide, quick_height, quick_keys, open_main,
            add_photo, photo, remove_photo, has_key, set_key, signed_in, sign_in, models, ask,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                show_main(_app);
            }
        });
}

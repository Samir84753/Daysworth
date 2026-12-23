//! The user's finances, in one JSON file, and their journal photos in a folder beside it.

use std::{fs, io::{ErrorKind, Write}, path::{Path, PathBuf}, time::{SystemTime, UNIX_EPOCH}};

use base64::{Engine, engine::general_purpose::STANDARD as BASE64};
use serde_json::{Map, Value, json};

pub fn load(file: &Path) -> Result<Option<Value>, String> {
    let text = match fs::read_to_string(file) {
        Ok(text) => text,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("Could not read {}: {e}", file.display())),
    };
    serde_json::from_str(&text)
        .map(Some)
        .map_err(|e| format!("{} is damaged ({e}).", file.display()))
}

pub fn save(file: &Path, data: &Value) -> Result<(), String> {
    write(file, &serde_json::to_vec_pretty(data).map_err(|e| e.to_string())?)
}

/// Writes a new file, then swaps it in, so a crash cannot leave half a file behind.
fn write(file: &Path, bytes: &[u8]) -> Result<(), String> {
    let write = || -> std::io::Result<()> {
        fs::create_dir_all(file.parent().expect("file is inside a folder"))?;
        let temp = file.with_extension("tmp");
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut out = options.open(&temp)?;
        out.write_all(bytes)?;
        out.sync_all()?;
        fs::rename(temp, file)
    };
    write().map_err(|e| format!("Could not save to {}: {e}", file.display()))
}

const JPEG: [u8; 3] = [0xff, 0xd8, 0xff];

/// Keeps a JPEG and returns the name to find it by.
pub fn add_photo(dir: &Path, bytes: &[u8]) -> Result<String, String> {
    if !bytes.starts_with(&JPEG) || bytes.len() > 10_000_000 {
        return Err("That is not a photo this app can keep.".into());
    }
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos();
    let name = format!("{now}.jpg");
    write(&dir.join(&name), bytes)?;
    Ok(name)
}

/// Only names that add_photo makes, so a name can never point outside the folder.
fn photo_file(dir: &Path, name: &str) -> Result<PathBuf, String> {
    match name.strip_suffix(".jpg") {
        Some(digits) if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) => Ok(dir.join(name)),
        _ => Err("That is not one of your photos.".into()),
    }
}

pub fn photo(dir: &Path, name: &str) -> Result<Vec<u8>, String> {
    fs::read(photo_file(dir, name)?).map_err(|e| format!("Could not open the photo: {e}"))
}

pub fn remove_photo(dir: &Path, name: &str) -> Result<(), String> {
    match fs::remove_file(photo_file(dir, name)?) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(format!("Could not delete the photo: {e}")),
        _ => Ok(()),
    }
}

/// Everything in one file: the entries as they are, and each photo.
pub fn back_up(file: &Path, photos: &Path, to: &Path) -> Result<(), String> {
    let data = load(file)?.ok_or("There is nothing to back up yet.")?;
    let mut kept = Map::new();
    // Photos the entries still name. One that is missing here is missing in the app too.
    for name in data["journal"].as_array().into_iter().flatten().flat_map(|day| day["photos"].as_array().into_iter().flatten()) {
        if let Some(name) = name.as_str() && let Ok(bytes) = photo(photos, name) {
            kept.insert(name.into(), BASE64.encode(bytes).into());
        }
    }
    let all = json!({"app": "Daysworth", "version": 1, "data": data, "photos": kept});
    write(to, &serde_json::to_vec(&all).map_err(|e| e.to_string())?)
}

/// The day's copy, in a folder the user chose. Named after the weekday, so a week of them is kept and none has to be deleted.
pub fn back_up_daily(file: &Path, photos: &Path, folder: &Path, weekday: &str) -> Result<(), String> {
    if weekday.is_empty() || !weekday.bytes().all(|b| b.is_ascii_alphabetic()) {
        return Err("That is not a day of the week.".into());
    }
    // Checked first: a missing folder, such as one on a disk that is not plugged in, is not made anew somewhere else.
    if !folder.is_dir() {
        return Err(format!("The folder {} is not there.", folder.display()));
    }
    back_up(file, photos, &folder.join(format!("Daysworth {weekday}.daysworth")))
}

/// Puts a backup in place of what is here. What was here stays beside it as finances.before-restore.json.
pub fn restore(from: &Path, file: &Path, photos: &Path) -> Result<(), String> {
    let wrong = || "That file is not a Daysworth backup.".to_string();
    let text = fs::read_to_string(from).map_err(|_| wrong())?;
    let all: Value = serde_json::from_str(&text).map_err(|_| wrong())?;
    if all["app"] != "Daysworth" || !all["data"]["journal"].is_array() || !all["data"]["spending"].is_array() {
        return Err(wrong());
    }
    // Everything is checked before anything is written.
    let mut pictures = Vec::new();
    for (name, bytes) in all["photos"].as_object().into_iter().flatten() {
        let bytes = bytes.as_str().and_then(|b| BASE64.decode(b).ok()).filter(|b| b.starts_with(&JPEG)).ok_or_else(wrong)?;
        pictures.push((photo_file(photos, name)?, bytes));
    }
    for (path, bytes) in pictures {
        write(&path, &bytes)?;
    }
    if file.exists() {
        fs::copy(file, file.with_file_name("finances.before-restore.json")).map_err(|e| format!("Could not keep a copy of what is here: {e}"))?;
    }
    save(file, &all["data"])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn saves_loads_and_reports_a_damaged_file() {
        let dir = std::env::temp_dir().join(format!("fp-store-{}", std::process::id()));
        let file = dir.join("finances.json");
        assert_eq!(load(&file), Ok(None));
        save(&file, &json!({"income": [1]})).unwrap();
        save(&file, &json!({"income": [2]})).unwrap();
        assert_eq!(load(&file), Ok(Some(json!({"income": [2]}))));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        fs::write(&file, "{ half").unwrap();
        assert!(load(&file).unwrap_err().contains("damaged"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn keeps_photos_and_refuses_anything_else() {
        let dir = std::env::temp_dir().join(format!("fp-photos-{}", std::process::id()));
        let jpeg = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3];
        let name = add_photo(&dir, &jpeg).unwrap();
        assert_eq!(photo(&dir, &name).unwrap(), jpeg);
        assert!(add_photo(&dir, b"<html>").is_err());
        for bad in ["../finances.json", "/etc/hosts", ".jpg", "1/2.jpg", "1.jpg.txt", ""] {
            assert!(photo(&dir, bad).is_err() && remove_photo(&dir, bad).is_err(), "{bad}");
        }
        remove_photo(&dir, &name).unwrap();
        remove_photo(&dir, &name).unwrap();
        assert!(photo(&dir, &name).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_backup_brings_back_entries_and_photos_and_nothing_else_is_accepted() {
        let dir = std::env::temp_dir().join(format!("fp-backup-{}", std::process::id()));
        let (file, photos, backup) = (dir.join("a/finances.json"), dir.join("a/photos"), dir.join("all.daysworth"));
        assert!(back_up(&file, &photos, &backup).is_err());
        let jpeg = [0xff, 0xd8, 0xff, 0xe0, 9];
        let name = add_photo(&photos, &jpeg).unwrap();
        let data = json!({"journal": [{"date": "2026-12-23", "photos": [name, "1.jpg"]}], "spending": []});
        save(&file, &data).unwrap();
        back_up(&file, &photos, &backup).unwrap();

        let (other, other_photos) = (dir.join("b/finances.json"), dir.join("b/photos"));
        save(&other, &json!({"old": true})).unwrap();
        restore(&backup, &other, &other_photos).unwrap();
        assert_eq!(load(&other), Ok(Some(data)));
        assert_eq!(photo(&other_photos, &name).unwrap(), jpeg);
        assert_eq!(load(&other.with_file_name("finances.before-restore.json")), Ok(Some(json!({"old": true}))));

        // The daily copy: one file for each weekday, and nothing where the folder is gone.
        let folder = dir.join("daily");
        assert!(back_up_daily(&file, &photos, &folder, "Monday").unwrap_err().contains("is not there") && !folder.exists());
        fs::create_dir(&folder).unwrap();
        for day in ["Monday", "Tuesday", "Monday"] {
            back_up_daily(&file, &photos, &folder, day).unwrap();
        }
        assert!(back_up_daily(&file, &photos, &folder, "../x").is_err());
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 2);
        restore(&folder.join("Daysworth Monday.daysworth"), &other, &other_photos).unwrap();
        // A damaged file never takes the place of a good copy.
        fs::write(&file, "{ half").unwrap();
        assert!(back_up_daily(&file, &photos, &folder, "Monday").is_err());
        restore(&folder.join("Daysworth Monday.daysworth"), &other, &other_photos).unwrap();

        let bad = |text: String| { fs::write(&backup, text).unwrap(); restore(&backup, &other, &other_photos).unwrap_err() };
        for text in ["", "{}", r#"{"app":"Other","data":{"journal":[],"spending":[]}}"#] {
            assert!(bad(text.into()).contains("not a Daysworth backup"), "{text}");
        }
        for (name, bytes) in [("../x.jpg", "/9j/4Ak="), ("2.jpg", "PGh0bWw+")] {
            bad(json!({"app": "Daysworth", "data": {"journal": [], "spending": []}, "photos": {name: bytes}}).to_string());
        }
        assert!(load(&other).unwrap().unwrap()["journal"][0]["date"] == "2026-12-23" && !dir.join("b/x.jpg").exists());
        fs::remove_dir_all(dir).unwrap();
    }
}

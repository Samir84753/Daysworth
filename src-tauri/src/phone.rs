//! What was sent from the phone: lines of text and photos, each a file in a folder the user chose, such as one in iCloud Drive.

use std::{fs, path::{Path, PathBuf}, time::UNIX_EPOCH};

use serde::Serialize;

const KINDS: [&str; 6] = ["txt", "jpg", "jpeg", "png", "heic", "webp"];
const MOST: u64 = 40_000_000;
/// Where each one goes once it is in. Nothing is deleted.
const DONE: &str = "Done";

#[derive(Serialize)]
pub struct Sent {
    name: String,
    /// Milliseconds since 1970.
    modified: u64,
}

#[derive(Serialize)]
pub struct Folder {
    sent: Vec<Sent>,
    /// Files that are neither a line of text nor a photo. They stay where they are.
    others: usize,
}

/// Only a plain name of a kind the app takes, so a name can never point outside the folder.
fn takes(name: &str) -> bool {
    !name.starts_with('.') && !name.contains(['/', '\\']) && Path::new(name).extension().and_then(|e| e.to_str()).is_some_and(|e| KINDS.contains(&e.to_lowercase().as_str()))
}

fn file_in(folder: &Path, name: &str) -> Result<PathBuf, String> {
    let file = folder.join(name);
    if !takes(name) || !file.symlink_metadata().is_ok_and(|m| m.is_file()) {
        return Err(format!("{name} is not in the folder any more."));
    }
    Ok(file)
}

/// What waits in the folder, oldest first.
/// shortcut: macOS 13 shows a file that is still in the cloud under a hidden name, which is passed over. Ask for its download if that turns out to matter.
pub fn look(folder: &Path) -> Result<Folder, String> {
    let entries = fs::read_dir(folder).map_err(|e| format!("The folder for your phone could not be opened: {e}."))?;
    let (mut sent, mut others) = (Vec::new(), 0);
    for entry in entries.flatten() {
        let (Ok(name), Ok(about)) = (entry.file_name().into_string(), entry.metadata()) else { continue };
        if !about.is_file() || name.starts_with('.') {
            continue;
        }
        if !takes(&name) {
            others += 1;
            continue;
        }
        let modified = about.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
        sent.push(Sent { name, modified });
    }
    sent.sort_by(|a, b| (a.modified, &a.name).cmp(&(b.modified, &b.name)));
    Ok(Folder { sent, others })
}

pub fn read(folder: &Path, name: &str) -> Result<Vec<u8>, String> {
    let file = file_in(folder, name)?;
    if file.metadata().is_ok_and(|m| m.len() > MOST) {
        return Err(format!("{name} is too large to read."));
    }
    fs::read(file).map_err(|e| format!("{name} could not be opened: {e}."))
}

/// Puts it aside. One that is already there under the same name stays too.
pub fn done(folder: &Path, name: &str) -> Result<(), String> {
    let file = file_in(folder, name)?;
    let aside = folder.join(DONE);
    let put = || -> std::io::Result<()> {
        fs::create_dir_all(&aside)?;
        let to = (1..).map(|n| aside.join(if n == 1 { name.to_string() } else { format!("{n} {name}") })).find(|to| !to.exists()).expect("some number is free");
        fs::rename(&file, to)
    };
    put().map_err(|e| format!("{name} could not be moved to {}: {e}.", aside.display()))
}

/// The shortcut for the iPhone: it saves a line you type or say, or a photo you share, into the folder. Unsigned.
#[cfg(any(target_os = "macos", test))]
fn shortcut(folder: &Path, home: &Path) -> Result<String, String> {
    let inside = folder.strip_prefix(home.join("Library/Mobile Documents")).ok().and_then(Path::to_str).filter(|p| !p.is_empty());
    let (Some(inside), Some(name)) = (inside, folder.file_name().and_then(|n| n.to_str())) else {
        return Err("The iPhone shortcut needs a folder in iCloud Drive. Choose one there first.".into());
    };
    let plain = |text: &str| text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    Ok(include_str!("phone.shortcut.xml").replace(">FOLDER<", &format!(">{}<", plain(inside))).replace(">NAME<", &format!(">{}<", plain(name))))
}

/// Makes the shortcut and has macOS open it, where the user decides whether to add it.
/// It is signed on this computer by Apple's own tool. Shortcuts opens no others.
#[cfg(target_os = "macos")]
pub fn open_shortcut(folder: &Path, home: &Path, work: &Path) -> Result<(), String> {
    use std::process::Command;
    let text = shortcut(folder, home)?;
    let failed = |e: String| format!("The shortcut could not be made. {e}");
    // Shortcuts names it after the file.
    let (draft, ready) = (work.join("draft.shortcut"), work.join("Daysworth.shortcut"));
    fs::write(&draft, text).map_err(|e| failed(e.to_string()))?;
    let _ = fs::remove_file(&ready);
    let signed = Command::new("/usr/bin/shortcuts").args(["sign", "--mode", "people-who-know-me", "--input"]).arg(&draft).arg("--output").arg(&ready).output().map_err(|e| failed(e.to_string()))?;
    let _ = fs::remove_file(&draft);
    if !signed.status.success() || !ready.exists() {
        return Err(failed("macOS did not sign it. Check that you are signed in to iCloud on this Mac.".into()));
    }
    let opened = Command::new("/usr/bin/open").arg(&ready).status().map_err(|e| failed(e.to_string()))?;
    if opened.success() { Ok(()) } else { Err(failed("Shortcuts did not open it.".into())) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_text_and_photos_in_order_and_puts_them_aside() {
        let dir = std::env::temp_dir().join(format!("fp-phone-{}", std::process::id()));
        assert!(look(&dir).is_err());
        fs::create_dir_all(dir.join("a folder.txt")).unwrap();
        for (name, words) in [("b.txt", "tea 20"), ("A.HEIC", "x"), ("bank.pdf", "x"), (".hidden.txt", "x"), ("noend", "x")] {
            fs::write(dir.join(name), words).unwrap();
        }
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(60);
        fs::File::options().write(true).open(dir.join("b.txt")).unwrap().set_modified(old).unwrap();
        let found = look(&dir).unwrap();
        assert_eq!(found.sent.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["b.txt", "A.HEIC"]);
        assert_eq!(found.others, 2);
        assert_eq!(read(&dir, "b.txt").unwrap(), b"tea 20");
        for bad in ["../b.txt", "/etc/hosts", "bank.pdf", ".hidden.txt", "a folder.txt", "gone.txt", ""] {
            assert!(read(&dir, bad).is_err() && done(&dir, bad).is_err(), "{bad}");
        }
        #[cfg(unix)]
        {
            // A link could lead anywhere.
            std::os::unix::fs::symlink("/etc/hosts", dir.join("link.txt")).unwrap();
            assert!(read(&dir, "link.txt").is_err());
            fs::remove_file(dir.join("link.txt")).unwrap();
        }
        // The same name twice: both are kept.
        done(&dir, "b.txt").unwrap();
        fs::write(dir.join("b.txt"), "bus 30").unwrap();
        done(&dir, "b.txt").unwrap();
        assert_eq!(fs::read(dir.join("Done/b.txt")).unwrap(), b"tea 20");
        assert_eq!(fs::read(dir.join("Done/2 b.txt")).unwrap(), b"bus 30");
        assert_eq!(look(&dir).unwrap().sent.len(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_shortcut_saves_into_the_folder_the_user_chose() {
        let home = Path::new("/Users/someone");
        let made = shortcut(&home.join("Library/Mobile Documents/com~apple~CloudDocs/Money & <me>"), home).unwrap();
        assert_eq!(made.matches("<string>com~apple~CloudDocs/Money &amp; &lt;me&gt;</string>").count(), 2);
        assert!(!made.contains(">FOLDER<") && !made.contains(">NAME<"));
        for elsewhere in ["/Users/someone/Dropbox/Daysworth", "/Users/someone/Library/Mobile Documents"] {
            assert!(shortcut(Path::new(elsewhere), home).unwrap_err().contains("iCloud Drive"));
        }
    }
}

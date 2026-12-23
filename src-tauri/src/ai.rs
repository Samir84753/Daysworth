//! Sends a question to Claude Code, Codex, or an OpenAI-compatible endpoint.

use std::{io::ErrorKind, net::IpAddr, path::Path, process::Stdio, time::Duration};

use reqwest::{StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::{io::AsyncWriteExt, process::{Child, Command}, sync::{Notify, OnceCell}, time::timeout};

const ANSWER_TIMEOUT: Duration = Duration::from_secs(300);
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(600);
const LIST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Deserialize, Serialize, Clone)]
pub struct Message {
    /// "user" or "assistant"
    pub role: String,
    pub content: String,
}

/// A model to choose from. An empty id means the AI's own default.
#[derive(Serialize, Debug, PartialEq)]
pub struct Model {
    id: String,
    name: String,
    about: String,
}

/// Claude Code with every tool, plugin, hook and MCP server off: it can only answer.
const CLAUDE: [&str; 6] = ["-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--no-session-persistence"];

/// Pictures only go in through the streaming format, so the answer comes back that way too.
const CLAUDE_STREAM: [&str; 5] = ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"];

/// "picture" is a JPEG in base64.
pub async fn claude(model: &str, system: &str, context: &str, messages: &[Message], picture: Option<&str>, dir: &Path) -> Result<String, String> {
    let mut args = CLAUDE.to_vec();
    args.extend(["--system-prompt", system]);
    if !model.is_empty() {
        args.extend(["--model", model]);
    }
    let Some(picture) = picture else {
        return run_cli("claude", "Claude Code", &args, transcript(context, messages), dir, &search_path().await).await;
    };
    args.extend(CLAUDE_STREAM);
    let source = json!({"type": "base64", "media_type": "image/jpeg", "data": picture});
    let content = json!([{"type": "image", "source": source}, {"type": "text", "text": transcript(context, messages)}]);
    let input = json!({"type": "user", "message": {"role": "user", "content": content}});
    read_claude_result(&run_cli("claude", "Claude Code", &args, format!("{input}\n"), dir, &search_path().await).await?)
}

fn read_claude_result(stream: &str) -> Result<String, String> {
    let last = stream.lines().filter_map(|line| serde_json::from_str::<Value>(line).ok()).find(|v| v["type"] == "result");
    match last {
        Some(v) if v["is_error"] != true && !text(&v["result"]).is_empty() => Ok(text(&v["result"])),
        Some(v) => Err(format!("Claude Code could not answer. {}", shorten(&text(&v["result"])))),
        None => Err("Claude Code gave no answer.".into()),
    }
}

/// Opens a session the way the Agent SDK does, because its greeting lists the account's models. No question is sent.
pub async fn claude_models(dir: &Path) -> Result<Vec<Model>, String> {
    let mut args = CLAUDE.to_vec();
    args.extend(CLAUDE_STREAM);
    let hello = json!({"type": "control_request", "request_id": "models", "request": {"subtype": "initialize"}});
    let path = search_path().await;
    let greeting = run_cli("claude", "Claude Code", &args, format!("{hello}\n"), dir, &path);
    read_claude_models(&timeout(LIST_TIMEOUT, greeting).await.map_err(|_| "Claude Code took too long.")??)
}

/// The greeting also names the account; only the models are taken from it.
fn read_claude_models(greeting: &str) -> Result<Vec<Model>, String> {
    let reply = greeting.lines().filter_map(|line| serde_json::from_str::<Value>(line).ok());
    let models = reply.filter_map(|r| r["response"]["response"]["models"].as_array().cloned()).flatten();
    listed(models.map(|m| {
        let id = text(&m["value"]);
        Model { id: if id == "default" { String::new() } else { id }, name: text(&m["displayName"]), about: text(&m["description"]) }
    }))
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().trim().to_string()
}

fn listed(models: impl Iterator<Item = Model>) -> Result<Vec<Model>, String> {
    let models: Vec<_> = models.filter(|m| !m.name.is_empty()).collect();
    if models.is_empty() { Err("It did not list any models.".into()) } else { Ok(models) }
}

/// Codex without its shell tool or web search, in a read-only sandbox as a second barrier.
pub async fn codex(model: &str, system: &str, context: &str, messages: &[Message], picture: Option<&Path>, dir: &Path) -> Result<String, String> {
    let mut args = vec![
        "exec", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules",
        "--sandbox", "read-only", "--color", "never",
        "-c", "features.shell_tool=false", "-c", "web_search=\"disabled\"",
    ];
    if !model.is_empty() {
        args.extend(["--model", model]);
    }
    let picture = picture.map(|p| format!("--image={}", p.display()));
    args.extend(picture.as_deref());
    args.push("-");
    let input = format!("{system}\n\n{}", transcript(context, messages));
    run_cli("codex", "Codex", &args, input, dir, &search_path().await).await
}

pub async fn codex_models(dir: &Path) -> Result<Vec<Model>, String> {
    let path = search_path().await;
    let list = run_cli("codex", "Codex", &["debug", "models"], String::new(), dir, &path);
    read_codex_models(&timeout(LIST_TIMEOUT, list).await.map_err(|_| "Codex took too long.")??)
}

fn read_codex_models(list: &str) -> Result<Vec<Model>, String> {
    let list: Value = serde_json::from_str(list).map_err(|e| e.to_string())?;
    // The others are not offered in Codex's own picker either.
    let mut models: Vec<_> = list["models"].as_array().into_iter().flatten().filter(|m| m["visibility"] == "list").collect();
    models.sort_by_key(|m| m["priority"].as_i64());
    let mut models = listed(models.into_iter().map(|m| {
        Model { id: text(&m["slug"]), name: text(&m["display_name"]), about: text(&m["description"]) }
    }))?;
    models.insert(0, Model { id: String::new(), name: "Default".into(), about: "Codex picks the model.".into() });
    Ok(models)
}

/// Program, name, how it signs in, and how it says whether it is (exit code 0 means yes).
type Account = (&'static str, &'static str, &'static [&'static str], &'static [&'static str]);

fn account(provider: &str) -> Result<Account, String> {
    match provider {
        "claude" => Ok(("claude", "Claude Code", &["auth", "login"], &["auth", "status"])),
        "codex" => Ok(("codex", "Codex", &["login"], &["login", "status"])),
        _ => Err("This AI has no sign-in.".into()),
    }
}

pub async fn signed_in(provider: &str, dir: &Path) -> Result<bool, String> {
    let (program, label, _, status) = account(provider)?;
    let child = start(program, label, status, dir, &search_path().await)?;
    match timeout(Duration::from_secs(20), child.wait_with_output()).await {
        Ok(Ok(output)) => Ok(output.status.success()),
        _ => Err(format!("{label} did not say whether it is signed in.")),
    }
}

/// Runs the program's own sign-in, which opens the browser. This app never sees the password or the token.
pub async fn sign_in(provider: &str, dir: &Path) -> Result<(), String> {
    let (program, label, login, _) = account(provider)?;
    browser_sign_in(program, label, login, dir, &search_path().await).await
}

// shortcut: quitting the app mid sign-in leaves the program waiting for the browser, stop it on exit if that causes trouble.
async fn browser_sign_in(program: &str, label: &str, args: &[&str], dir: &Path, path: &str) -> Result<(), String> {
    // A closed browser page never reports back, so asking again replaces the attempt still waiting.
    static ASKED_AGAIN: Notify = Notify::const_new();
    ASKED_AGAIN.notify_waiters();
    let child = start(program, label, args, dir, path)?;
    let output = tokio::select! {
        done = timeout(SIGN_IN_TIMEOUT, child.wait_with_output()) => done
            .map_err(|_| "The sign-in page was not finished within 10 minutes. Try again.".to_string())?
            .map_err(|e| format!("{label} stopped unexpectedly: {e}"))?,
        () = ASKED_AGAIN.notified() => return Err("Another sign-in was started.".into()),
    };
    if output.status.success() {
        return Ok(());
    }
    Err(format!("{label} could not sign in. {}", shorten(&String::from_utf8_lossy(&output.stderr))))
}

pub async fn endpoint(
    base: &str, model: &str, key: Option<String>, system: &str, context: &str, messages: &[Message], picture: Option<&str>,
) -> Result<String, String> {
    let url = chat_url(base)?;
    if model.trim().is_empty() {
        return Err("Enter a model name in Settings.".into());
    }
    let mut all = vec![json!({"role": "system", "content": format!("{system}\n\nFinances:\n{context}")})];
    all.extend(messages.iter().map(|m| json!(m)));
    if let (Some(picture), Some(last)) = (picture, all.last_mut()) {
        let url = json!({"url": format!("data:image/jpeg;base64,{picture}")});
        last["content"] = json!([{"type": "text", "text": last["content"]}, {"type": "image_url", "image_url": url}]);
    }
    let (status, body) = call(&url, key, Some(json!({"model": model.trim(), "messages": all, "stream": false}))).await?;
    if !status.is_success() {
        return Err(format!("The endpoint answered {status}: {}", shorten(&body)));
    }
    serde_json::from_str::<Value>(&body)
        .ok()
        .map(|v| text(&v["choices"][0]["message"]["content"]))
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("The endpoint's answer was not in the OpenAI chat format: {}", shorten(&body)))
}

pub async fn endpoint_models(base: &str, key: Option<String>) -> Result<Vec<Model>, String> {
    let url = service_url(base, "models")?;
    let (status, body) = timeout(LIST_TIMEOUT, call(&url, key, None)).await.map_err(|_| "This service took too long to list its models.")??;
    if !status.is_success() {
        return Err(format!("This service did not list its models ({status})."));
    }
    let list: Value = serde_json::from_str(&body).unwrap_or_default();
    let mut names: Vec<_> = list["data"].as_array().into_iter().flatten().map(|m| text(&m["id"])).collect();
    names.sort();
    listed(names.into_iter().map(|id| Model { name: id.clone(), id, about: String::new() }))
        .map_err(|_| "This service did not list any models.".into())
}

/// Posts the body, or only reads the address when there is none.
async fn call(url: &Url, key: Option<String>, body: Option<Value>) -> Result<(StatusCode, String), String> {
    let client = reqwest::Client::builder()
        .timeout(ANSWER_TIMEOUT)
        // A redirect could carry the figures to an address the user never chose.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let mut request = match body {
        Some(body) => client.post(url.clone()).json(&body),
        None => client.get(url.clone()),
    };
    if let Some(key) = key {
        request = request.bearer_auth(key);
    }
    let response = request.send().await.map_err(|e| {
        if e.is_timeout() { "The endpoint took longer than 5 minutes to answer.".to_string() }
        else { format!("Could not reach {url}. Check the address in Settings and that the service is running.") }
    })?;
    let status = response.status();
    let body = response.text().await.map_err(|e| format!("The answer was cut off: {e}"))?;
    Ok((status, body))
}

/// Turns the base (".../v1") into the chat URL.
pub fn chat_url(base: &str) -> Result<Url, String> {
    service_url(base, "chat/completions")
}

/// Checks the address before anything is sent to it.
fn service_url(base: &str, page: &str) -> Result<Url, String> {
    let base = base.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("Enter the endpoint address in Settings.".into());
    }
    let url = Url::parse(&format!("{base}/{page}"))
        .map_err(|_| "The endpoint address is not valid. It should look like https://example.com/v1.".to_string())?;
    let host = url.host_str().unwrap_or("").trim_matches(['[', ']']);
    let local = host == "localhost" || host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback());
    match url.scheme() {
        "https" => Ok(url),
        "http" if local => Ok(url),
        "http" => Err("Use an https:// address. Plain http:// would send your finances unencrypted, so it is only allowed for this computer (localhost).".into()),
        _ => Err("The endpoint address must start with https:// or http://localhost.".into()),
    }
}

fn transcript(context: &str, messages: &[Message]) -> String {
    let mut text = format!("Finances:\n{context}\n\nConversation so far. Answer the last user message.\n");
    for m in messages {
        let who = if m.role == "user" { "User" } else { "Advisor" };
        text.push_str(&format!("\n{who}: {}\n", m.content));
    }
    text
}

fn start(program: &str, label: &str, args: &[&str], dir: &Path, path: &str) -> Result<Child, String> {
    let missing = || format!("{label} was not found on this computer. Install it, or pick another AI in Settings.");
    // The full path matters: given a bare name and its own PATH, Rust forks, which now and then crashes on macOS
    // in an app with several threads.
    let name = format!("{program}{}", std::env::consts::EXE_SUFFIX);
    let file = std::env::split_paths(path)
        .map(|folder| folder.join(&name))
        .find(|file| file.is_absolute() && file.is_file())
        .ok_or_else(missing)?;
    Command::new(file)
        .args(args)
        .current_dir(dir)
        .env("PATH", path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| match e.kind() {
            ErrorKind::NotFound => missing(),
            _ => format!("Could not start {label}: {e}"),
        })
}

async fn run_cli(
    program: &str, label: &str, args: &[&str], input: String, dir: &Path, path: &str,
) -> Result<String, String> {
    let mut child = start(program, label, args, dir, path)?;
    let mut stdin = child.stdin.take().expect("stdin is piped");
    // Write and read together, so a full pipe on either side cannot stall the other.
    let write = async move {
        // A write error means the program quit early; its own output explains why.
        let _ = stdin.write_all(input.as_bytes()).await;
    };
    let (_, output) = timeout(ANSWER_TIMEOUT, async { tokio::join!(write, child.wait_with_output()) })
        .await
        .map_err(|_| format!("{label} took longer than 5 minutes to answer."))?;
    let output = output.map_err(|e| format!("{label} stopped unexpectedly: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if output.status.success() && !stdout.is_empty() {
        return Ok(stdout);
    }
    let mut detail = [stderr, stdout].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n");
    if detail.is_empty() {
        detail = format!("It gave no reason ({}).", output.status);
    }
    Err(format!("{label} could not answer. {}", shorten(&detail)))
}

/// Apps opened from Finder get a bare PATH, so ask the user's login shell for theirs.
async fn search_path() -> String {
    static PATH: OnceCell<String> = OnceCell::const_new();
    PATH.get_or_init(|| async {
        let mut path = std::env::var("PATH").unwrap_or_default();
        // shortcut: on Windows only the inherited PATH and .exe installs work, extend when Windows is supported.
        if cfg!(unix) {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
            let ask = Command::new(shell)
                .args(["-ilc", "printf '\\n__PATH__%s\\n' \"$PATH\""])
                .stdin(Stdio::null())
                .kill_on_drop(true)
                .output();
            if let Ok(Ok(out)) = timeout(Duration::from_secs(5), ask).await {
                let text = String::from_utf8_lossy(&out.stdout).into_owned();
                if let Some(found) = text.lines().find_map(|l| l.strip_prefix("__PATH__")) {
                    path = found.to_string();
                }
            }
            let home = std::env::var("HOME").unwrap_or_default();
            path.push_str(&format!(":{home}/.local/bin:/opt/homebrew/bin:/usr/local/bin"));
        }
        path
    })
    .await
    .clone()
}

fn shorten(text: &str) -> String {
    let text = text.trim();
    if text.chars().count() <= 600 { text.into() } else { text.chars().take(600).chain("…".chars()).collect() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::{Read, Write}, net::TcpListener, thread};

    fn question() -> Vec<Message> {
        vec![Message { role: "user".into(), content: "Can I save more?".into() }]
    }

    /// Answers one request with `response` and returns what was received.
    fn serve(response: &'static str) -> (String, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1/", listener.local_addr().unwrap());
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut got = String::new();
            let mut buf = [0; 4096];
            // A question ends with its body, a request for the model list with a blank line.
            while !got.contains("\"stream\":false") && !(got.starts_with("GET") && got.ends_with("\r\n\r\n")) {
                let n = stream.read(&mut buf).unwrap();
                if n == 0 { break; }
                got.push_str(&String::from_utf8_lossy(&buf[..n]));
            }
            stream.write_all(response.as_bytes()).unwrap();
            got
        });
        (base, handle)
    }

    #[test]
    fn endpoint_address_rules() {
        assert_eq!(chat_url("https://ai.example/v1/").unwrap().as_str(), "https://ai.example/v1/chat/completions");
        for ok in ["http://localhost:11434/v1", "http://127.0.0.1:1234/v1", "http://[::1]:1234/v1"] {
            assert!(chat_url(ok).is_ok(), "{ok}");
        }
        for bad in ["", "ai.example/v1", "http://ai.example/v1", "http://localhost.evil.example/v1", "http://192.168.1.5/v1", "file:///etc"] {
            assert!(chat_url(bad).is_err(), "{bad}");
        }
    }

    #[tokio::test]
    async fn endpoint_sends_key_finances_and_question_and_reads_the_answer() {
        let (base, server) = serve("HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n{\"choices\":[{\"message\":{\"content\":\" Yes. \"}}]}");
        let answer = endpoint(&base, "m1", Some("k-123".into()), "Be brief.", "{\"left\":850}", &question(), None).await;
        assert_eq!(answer.unwrap(), "Yes.");
        let got = server.join().unwrap();
        assert!(got.starts_with("POST /v1/chat/completions"));
        assert!(got.to_lowercase().contains("authorization: bearer k-123"));
        assert!(got.contains("850") && got.contains("Can I save more?") && got.contains("\"m1\""));
    }

    #[tokio::test]
    async fn endpoint_reports_errors_and_refuses_redirects() {
        let (base, _s) = serve("HTTP/1.1 401 Unauthorized\r\nconnection: close\r\n\r\nbad key");
        assert!(endpoint(&base, "m", None, "", "", &question(), None).await.unwrap_err().contains("bad key"));
        let (base, _s) = serve("HTTP/1.1 307 Temporary Redirect\r\nlocation: http://127.0.0.1:1/\r\nconnection: close\r\n\r\n");
        assert!(endpoint(&base, "m", None, "", "", &question(), None).await.unwrap_err().contains("307"));
        let (base, _s) = serve("HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n<html>");
        assert!(endpoint(&base, "m", None, "", "", &question(), None).await.unwrap_err().contains("OpenAI chat format"));
    }

    #[tokio::test]
    async fn a_picture_goes_with_the_last_message_only() {
        let (base, server) = serve("HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n{\"choices\":[{\"message\":{\"content\":\"Tea.\"}}]}");
        assert_eq!(endpoint(&base, "m", None, "", "", &question(), Some("QUJD")).await.unwrap(), "Tea.");
        let got = server.join().unwrap();
        assert!(got.contains("data:image/jpeg;base64,QUJD") && got.contains("Can I save more?"));
        let stream = "{\"type\":\"system\"}\n{\"type\":\"result\",\"is_error\":false,\"result\":\" Tea. \"}";
        assert_eq!(read_claude_result(stream).unwrap(), "Tea.");
        assert!(read_claude_result("{\"type\":\"result\",\"is_error\":true,\"result\":\"Please log in\"}").unwrap_err().contains("log in"));
        assert!(read_claude_result("{}").is_err());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn cli_gets_finances_on_stdin_and_errors_are_shown() {
        let dir = std::env::temp_dir();
        let path = "/usr/bin:/bin";
        let input = transcript("{\"left\":850}", &question());
        assert_eq!(run_cli("cat", "Cat", &[], input.clone(), &dir, path).await.unwrap(), input.trim());
        // Larger than a pipe buffer: must not hang.
        let big = "x".repeat(1_000_000);
        assert_eq!(run_cli("cat", "Cat", &[], big.clone(), &dir, path).await.unwrap().len(), big.len());

        let failed = run_cli("sh", "Sh", &["-c", "echo sign in again; exit 1"], big, &dir, path).await;
        assert!(failed.unwrap_err().contains("sign in again"));
        let missing = run_cli("no-such-ai", "Codex", &[], String::new(), &dir, path).await;
        assert!(missing.unwrap_err().contains("Codex was not found"));
    }

    #[test]
    fn reads_the_model_lists_and_nothing_about_the_account() {
        let greeting = concat!(
            "{\"type\":\"system\"}\nnot json\n",
            r#"{"type":"control_response","response":{"subtype":"success","response":{"account":{"email":"a@b.example"},"models":["#,
            r#"{"value":"default","displayName":"Default (recommended)","description":"Opus"},"#,
            r#"{"value":"haiku","displayName":"Haiku 5.5","description":"Fastest"}]}}}"#,
        );
        let model = |id: &str, name: &str, about: &str| Model { id: id.into(), name: name.into(), about: about.into() };
        assert_eq!(read_claude_models(greeting).unwrap(), [model("", "Default (recommended)", "Opus"), model("haiku", "Haiku 5.5", "Fastest")]);
        assert!(read_claude_models("{}").is_err());

        let catalog = r#"{"models":[
            {"slug":"b","display_name":"B","description":null,"visibility":"list","priority":2},
            {"slug":"secret","display_name":"S","visibility":"hide","priority":0},
            {"slug":"a","display_name":"A","description":"Quick","visibility":"list","priority":1}]}"#;
        assert_eq!(read_codex_models(catalog).unwrap()[1..], [model("a", "A", "Quick"), model("b", "B", "")]);
        assert!(read_codex_models("{\"models\":[]}").is_err() && read_codex_models("oops").is_err());
    }

    #[tokio::test]
    async fn endpoint_lists_its_models() {
        let (base, request) = serve("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{\"data\":[{\"id\":\"z\"},{\"id\":\"a\"},{}]}");
        let models = endpoint_models(&base, Some("k-123".into())).await.unwrap();
        assert_eq!(models.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["a", "z"]);
        let request = request.join().unwrap().to_lowercase();
        assert!(request.starts_with("get /v1/models ") && request.contains("authorization: bearer k-123"));

        let (base, _) = serve("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n<html>");
        assert!(endpoint_models(&base, None).await.unwrap_err().contains("404"));
        assert!(endpoint_models("http://ai.example/v1", None).await.unwrap_err().contains("https://"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn sign_in_reports_the_result_and_a_new_try_replaces_the_old() {
        let dir = std::env::temp_dir();
        let sh = |script: &'static str| {
            let dir = dir.clone();
            async move { browser_sign_in("sh", "Sh", &["-c", script], &dir, "/usr/bin:/bin").await }
        };
        assert!(sh("exit 0").await.is_ok());
        assert!(sh("echo no luck >&2; exit 1").await.unwrap_err().contains("no luck"));
        let started = std::time::Instant::now();
        let (old, new) = tokio::join!(sh("exec sleep 30"), async {
            tokio::time::sleep(Duration::from_millis(200)).await;
            sh("exit 0").await
        });
        assert!(old.unwrap_err().contains("Another sign-in"));
        assert!(new.is_ok() && started.elapsed() < Duration::from_secs(10));
        assert!(account("custom").is_err());
    }
}

// WorldForge Studio desktop (1.4.1): janela Tauri 2 + serviço local embarcado.
// Inicia `node/node(.exe) server/worldforge-server.mjs` (editor compilado + API local, só 127.0.0.1) com sessão aleatória,
// espera "WORLDFORGE_READY <url>" e navega a janela para lá. Intercepta fechamento para confirmar alterações não salvas
// (`worldforge-close` → `/desktop-exit`) e encerra o serviço junto com o app (stdin fechado + kill + wait, sem órfãos).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{create_dir_all, File};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{Manager, RunEvent, WindowEvent};

struct Server(Mutex<Option<Child>>);

fn strip_unc(p: PathBuf) -> PathBuf {
    let s = p.to_string_lossy().to_string();
    match s.strip_prefix(r"\\?\") {
        Some(rest) => PathBuf::from(rest),
        None => p,
    }
}

fn session_secret() -> String {
    let t = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let pid = std::process::id() as u128;
    let mixed = t.wrapping_mul(6364136223846793005).wrapping_add(pid.wrapping_mul(1442695040888963407));
    format!("{:032x}{:032x}", t, mixed)
}

fn start(res: &Path, logs: &Path) -> Result<(Child, String), String> {
    let node = res.join("node").join(if cfg!(windows) { "node.exe" } else { "node" });
    let script = res.join("server").join("worldforge-server.mjs");
    for f in [&node, &script] {
        if !f.exists() {
            return Err(format!("Arquivo da instalação ausente: {} (reinstale o WorldForge Studio)", f.display()));
        }
    }
    create_dir_all(logs).map_err(|e| e.to_string())?;
    let log = File::create(logs.join("server.log")).map_err(|e| e.to_string())?;
    let secret = session_secret();
    let mut cmd = Command::new(&node);
    cmd.arg(&script)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .env("WF_DESKTOP", "1")
        .env("WF_DESKTOP_SESSION", &secret)
        .env("WF_ROOT", res)
        .env("WF_DIST", res.join("server").join("dist"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::from(log));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().map_err(|e| format!("Não foi possível iniciar o serviço local: {e}"))?;
    let stdout = child.stdout.take().ok_or("sem stdout")?;
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Some(url) = line.strip_prefix("WORLDFORGE_READY ") {
                let _ = tx.send(url.trim().to_string());
            }
        } // continua drenando o stdout até o processo terminar
    });
    match rx.recv_timeout(Duration::from_secs(45)) {
        Ok(url) => Ok((child, url)),
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            Err(format!("O serviço local não respondeu em 45 s. Veja {}", logs.join("server.log").display()))
        }
    }
}

fn main() {
    tauri::Builder::default()
        .manage(Server(Mutex::new(None)))
        .setup(|app| {
            let res = strip_unc(app.path().resource_dir()?);
            let logs = app.path().app_log_dir()?;
            let handle = app.handle().clone();
            if let Some(win) = app.get_webview_window("main") {
                let view = win.clone();
                let close_handle = app.handle().clone();
                win.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        // Dispara o fluxo de fechamento seguro no editor; se o editor não responder (ex.: tela de carregamento), fecha direto.
                        let _ = view.eval("if(window.__wfCloseHandler){window.dispatchEvent(new Event('worldforge-close'))}else{window.location.assign('/desktop-exit')}");
                        let _ = &close_handle;
                    }
                });
            }
            std::thread::spawn(move || {
                let win = handle.get_webview_window("main");
                match start(&res, &logs) {
                    Ok((child, url)) => {
                        handle.state::<Server>().0.lock().unwrap().replace(child);
                        if let (Some(w), Ok(u)) = (win, url.parse()) {
                            let _ = w.navigate(u);
                        }
                    }
                    Err(e) => {
                        if let Some(w) = win {
                            let _ = w.eval(&format!("window.wfError({})", serde_json::to_string(&e).unwrap_or_default()));
                        }
                    }
                }
            });
            Ok(())
        })
        .on_page_load(|webview, payload| {
            if payload.url().path() == "/desktop-exit" {
                let h = webview.app_handle().clone();
                std::thread::spawn(move || h.exit(0));
            }
        })
        .build(tauri::generate_context!())
        .expect("falha ao iniciar o WorldForge Studio")
        .run(|app, ev| {
            if let RunEvent::Exit = ev {
                if let Some(mut c) = app.state::<Server>().0.lock().unwrap().take() {
                    drop(c.stdin.take());
                    let _ = c.kill();
                    let _ = c.wait();
                }
            }
        });
}

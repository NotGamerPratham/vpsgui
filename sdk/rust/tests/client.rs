//! The client against a small in-process HTTP server that answers like the agent.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::thread;
use std::time::Duration;

const TOKEN: &str = "test-token-0123456789";

fn serve() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            thread::spawn(move || {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                if reader.read_line(&mut line).is_err() {
                    return;
                }
                let mut parts = line.split_whitespace();
                let (method, target) = (
                    parts.next().unwrap_or("").to_string(),
                    parts.next().unwrap_or("").to_string(),
                );
                let (mut auth, mut len) = (String::new(), 0usize);
                loop {
                    let mut h = String::new();
                    if reader.read_line(&mut h).is_err() || h == "\r\n" || h.is_empty() {
                        break;
                    }
                    let lower = h.to_ascii_lowercase();
                    if lower.starts_with("authorization:") {
                        auth = h[14..].trim().to_string();
                    }
                    if lower.starts_with("content-length:") {
                        len = h[15..].trim().parse().unwrap_or(0);
                    }
                }
                let mut body = vec![0; len];
                let _ = reader.read_exact(&mut body);
                let body = String::from_utf8_lossy(&body).to_string();

                let path = target.split('?').next().unwrap_or("");
                let (status, out): (u16, String) = if path == "/api/v1/health" {
                    (200, r#"{"status":"ok"}"#.into())
                } else if auth != format!("Bearer {TOKEN}") {
                    (401, r#"{"error":"Unauthorized"}"#.into())
                } else {
                    match (method.as_str(), path) {
                        ("GET", "/api/v1/system/telemetry") => (200, r#"{"cpuPercent":12.5,"ramPercent":40,"tempC":null,"cpuCores":4,"loadAverage":[0.1,0.2,0.3],"futureField":true}"#.into()),
                        ("GET", "/api/v1/files") => {
                            assert_eq!(target, "/api/v1/files?path=/etc/a%20b%26c");
                            (200, r#"[{"name":"hosts","path":"/etc/hosts","type":"file","readable":true}]"#.into())
                        }
                        ("POST", "/api/v1/terminal/exec") => {
                            let v: serde_json::Value = serde_json::from_str(&body).unwrap();
                            (200, format!(r#"{{"success":true,"output":"ran {}"}}"#, v["command"].as_str().unwrap()))
                        }
                        ("POST", "/api/v1/auth/accounts") => {
                            let v: serde_json::Value = serde_json::from_str(&body).unwrap();
                            assert!(v.get("role").is_none(), "no role means the agent's default");
                            (200, r#"{"user":{"id":"u1","username":"alice","role":"owner"}}"#.into())
                        }
                        ("GET", "/api/v1/slow") => {
                            thread::sleep(Duration::from_millis(400));
                            (200, "{}".into())
                        }
                        ("GET", "/api/v1/proxy-error") => (502, "<html>bad gateway</html>".into()),
                        _ => (404, r#"{"error":"Not found"}"#.into()),
                    }
                };
                let mut s = reader.into_inner();
                let _ = write!(s, "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{out}", out.len());
                let _ = s.flush();
            });
        }
    });
    format!("http://{addr}/api/v1/")
}

#[test]
fn typed_calls_with_the_token() {
    let c = vpsgui::Client::new(&serve(), Some(TOKEN.into())).unwrap();
    assert_eq!(c.health().unwrap(), "ok");
    let t = c.telemetry().unwrap();
    assert_eq!(
        (t.cpu_percent, t.cpu_cores, t.temp_c, t.load_average.len()),
        (12.5, 4, None, 3)
    );
    let files = c.list_files("/etc/a b&c").unwrap();
    assert_eq!((files[0].kind.as_str(), files[0].readable), ("file", true));
    assert_eq!(c.exec("uptime").unwrap().output, "ran uptime");
    let a = c.create_account("alice", "a-long-password", None).unwrap();
    assert_eq!((a.username.as_str(), a.role.as_str()), ("alice", "owner"));
}

#[test]
fn errors_carry_the_status_and_the_agents_message() {
    let base = serve();
    let bad = vpsgui::Client::new(&base, Some("wrong".into())).unwrap();
    let e = bad.telemetry().unwrap_err();
    assert_eq!(
        (
            e.status,
            e.message.as_str(),
            e.endpoint.as_str(),
            e.is_auth()
        ),
        (401, "Unauthorized", "/system/telemetry", true)
    );

    let c = vpsgui::Client::new(&base, Some(TOKEN.into())).unwrap();
    let e = c
        .call::<serde_json::Value>("GET", "/proxy-error", None, None)
        .unwrap_err();
    assert_eq!(
        (e.status, e.message.as_str(), e.is_auth()),
        (502, "HTTP 502", false)
    );

    let e = c
        .call::<serde_json::Value>("GET", "/slow", None, Some(Duration::from_millis(80)))
        .unwrap_err();
    assert_eq!(e.status, 0);
    assert!(e.message.contains("timed out"), "{}", e.message);
}

#[test]
fn bad_base_urls_are_refused() {
    for u in ["", "vps.example.com", "ftp://x", "http://"] {
        assert!(vpsgui::Client::new(u, None).is_err(), "{u:?} accepted");
    }
}

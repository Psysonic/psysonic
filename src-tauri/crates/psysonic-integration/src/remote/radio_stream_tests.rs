use super::radio_stream::RadioStreamState;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use wiremock::matchers::path;
use wiremock::{Mock, MockServer, ResponseTemplate};

const LIVE_HEAD: &[u8] = b"HTTP/1.1 200 OK\r\ncontent-type: audio/mpeg\r\n\r\n";

/// A station that never announces a length, controlled byte by byte.
async fn live_station() -> (TcpListener, String) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/live", listener.local_addr().unwrap());
    (listener, url)
}

async fn accept(listener: &TcpListener) -> TcpStream {
    let (mut socket, _) = listener.accept().await.unwrap();
    let mut request = [0u8; 2048];
    let _ = socket.read(&mut request).await.unwrap();
    socket
}

#[tokio::test(flavor = "multi_thread")]
async fn delivers_live_bytes_in_order_and_an_empty_end() {
    let (listener, url) = live_station().await;
    let state = RadioStreamState::default();
    let (info, mut socket) = tokio::join!(state.open(&url), async {
        let mut socket = accept(&listener).await;
        socket.write_all(LIVE_HEAD).await.unwrap();
        socket
    });
    let info = info.unwrap();
    assert_eq!(info.content_type.as_deref(), Some("audio/mpeg"));
    assert_eq!(info.content_length, None);

    socket.write_all(b"one").await.unwrap();
    assert_eq!(state.read(info.id).await.unwrap(), b"one");
    socket.write_all(b"two").await.unwrap();
    assert_eq!(state.read(info.id).await.unwrap(), b"two");
    drop(socket);
    assert!(state.read(info.id).await.unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn collects_small_packets_and_keeps_the_end_separate() {
    let (listener, url) = live_station().await;
    let state = RadioStreamState::default();
    let (info, mut socket) = tokio::join!(state.open(&url), async {
        let mut socket = accept(&listener).await;
        socket.write_all(LIVE_HEAD).await.unwrap();
        socket
    });
    let id = info.unwrap().id;

    let (batch, ()) = tokio::join!(state.read(id), async {
        socket.write_all(b"one").await.unwrap();
        tokio::time::sleep(Duration::from_millis(50)).await;
        socket.write_all(b"two").await.unwrap();
        drop(socket);
    });
    assert_eq!(batch.unwrap(), b"onetwo");
    assert!(state.read(id).await.unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn follows_redirects_and_passes_the_length_on() {
    let server = MockServer::start().await;
    Mock::given(path("/station"))
        .respond_with(ResponseTemplate::new(302).insert_header("location", "/file"))
        .mount(&server)
        .await;
    Mock::given(path("/file"))
        .respond_with(ResponseTemplate::new(200).set_body_raw(b"abcd".to_vec(), "audio/mpeg"))
        .mount(&server)
        .await;

    let state = RadioStreamState::default();
    let info = state
        .open(&format!("{}/station", server.uri()))
        .await
        .unwrap();
    assert_eq!(info.content_length.as_deref(), Some("4"));
}

#[tokio::test(flavor = "multi_thread")]
async fn rejects_an_error_status() {
    let server = MockServer::start().await;
    Mock::given(path("/gone"))
        .respond_with(ResponseTemplate::new(404))
        .mount(&server)
        .await;
    let state = RadioStreamState::default();
    assert!(state.open(&format!("{}/gone", server.uri())).await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn closing_disconnects_from_the_station() {
    let (listener, url) = live_station().await;
    let state = RadioStreamState::default();
    let (info, mut socket) = tokio::join!(state.open(&url), async {
        let mut socket = accept(&listener).await;
        socket.write_all(LIVE_HEAD).await.unwrap();
        socket
    });
    let id = info.unwrap().id;

    state.close(id);
    assert!(state.read(id).await.is_err());
    let mut rest = [0u8; 8];
    let seen = tokio::time::timeout(Duration::from_secs(5), socket.read(&mut rest))
        .await
        .expect("the connection should be closed");
    assert!(matches!(seen, Ok(0) | Err(_)));
}

#[tokio::test(flavor = "multi_thread")]
async fn the_newest_station_wins_even_if_an_older_one_connects_later() {
    let (slow, slow_url) = live_station().await;
    let (fast, fast_url) = live_station().await;
    let state = RadioStreamState::default();

    let (first, second) = tokio::join!(state.open(&slow_url), async {
        let mut slow_socket = accept(&slow).await;
        let (second, mut fast_socket) = tokio::join!(state.open(&fast_url), async {
            let mut socket = accept(&fast).await;
            socket.write_all(LIVE_HEAD).await.unwrap();
            socket
        });
        slow_socket.write_all(LIVE_HEAD).await.unwrap();
        fast_socket.write_all(b"new").await.unwrap();
        (second.unwrap(), slow_socket, fast_socket)
    });

    assert!(first.is_err());
    let (info, _slow_socket, _fast_socket) = second;
    // A late close of the older station must not touch the new one.
    state.close(info.id - 1);
    assert_eq!(state.read(info.id).await.unwrap(), b"new");
}

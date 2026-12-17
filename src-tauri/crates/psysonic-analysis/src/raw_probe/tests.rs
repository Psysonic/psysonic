mod byte_match;
mod capability;
mod format;
mod http;
mod protocol;

#[tokio::test]
async fn probe_preserves_http_failure_category() {
    let result = probe_response(wiremock::ResponseTemplate::new(503)).await;
    assert_eq!(result, super::TrustedOriginalProbeResult::HttpStatus(503));
    assert!(result.is_retryable());
}

#[tokio::test]
async fn probe_preserves_invalid_range_body_and_auth_failures() {
    use super::TrustedOriginalProbeResult;
    use wiremock::ResponseTemplate;

    for (response, expected) in [
        (
            ResponseTemplate::new(401),
            TrustedOriginalProbeResult::HttpStatus(401),
        ),
        (
            ResponseTemplate::new(403),
            TrustedOriginalProbeResult::HttpStatus(403),
        ),
        (
            ResponseTemplate::new(206),
            TrustedOriginalProbeResult::InvalidRange,
        ),
        (
            ResponseTemplate::new(200),
            TrustedOriginalProbeResult::InvalidBody,
        ),
        (
            ResponseTemplate::new(200).set_body_bytes(b"<subsonic-response/>".to_vec()),
            TrustedOriginalProbeResult::InvalidBody,
        ),
    ] {
        let result = probe_response(response).await;
        assert_eq!(result, expected);
        assert!(!result.is_retryable());
    }
}

#[tokio::test]
async fn transport_failure_is_typed_but_legacy_wrapper_still_returns_none() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let endpoint = format!("http://{}", listener.local_addr().unwrap());
    drop(listener);
    let registry = probe_registry(endpoint.clone());
    let url = format!("{endpoint}/rest/stream.view?id=track&t=secret");
    let client = reqwest::Client::new();

    let result = super::probe_trusted_original_md5(
        &client,
        Some(&registry),
        Some("probe-test"),
        &url,
    )
    .await;

    assert_eq!(
        result,
        super::TrustedOriginalProbeResult::RequestFailed { retryable: true }
    );
    assert!(!result.to_string().contains(&endpoint));
    assert_eq!(
        super::fetch_trusted_original_md5(&client, Some(&registry), Some("probe-test"), &url).await,
        None
    );
}

fn probe_registry(endpoint: String) -> psysonic_core::server_http::ServerHttpRegistry {
    use psysonic_core::server_http::{
        EndpointKind, ServerHttpContextSyncWire, ServerHttpEndpointWire, ServerHttpRegistry,
    };
    let registry = ServerHttpRegistry::new();
    registry.sync(ServerHttpContextSyncWire {
        server_id: "probe-test".into(),
        app_server_id: "probe-test".into(),
        endpoints: vec![ServerHttpEndpointWire {
            url: endpoint,
            kind: EndpointKind::Local,
        }],
        custom_headers: Vec::new(),
        custom_headers_apply_to: None,
        supports_raw_stream: true,
    });
    registry
}

async fn probe_response(response: wiremock::ResponseTemplate) -> super::TrustedOriginalProbeResult {
    use wiremock::{Mock, MockServer};

    let server = MockServer::start().await;
    Mock::given(wiremock::matchers::method("GET"))
        .respond_with(response)
        .mount(&server)
        .await;
    let registry = probe_registry(server.uri());
    super::probe_trusted_original_md5(
        &reqwest::Client::new(),
        Some(&registry),
        Some("probe-test"),
        &format!("{}/rest/stream.view?id=track", server.uri()),
    )
    .await
}

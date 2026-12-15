def retryable_transport_status(status: int | None) -> bool:
    # The HTTP client has no status when the connection or response stream breaks.
    return status is None or status in {408, 429} or 500 <= status < 600

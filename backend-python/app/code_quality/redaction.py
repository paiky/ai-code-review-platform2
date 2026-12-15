def scrub_sensitive(value: str | None) -> str | None:
    if value is None:
        return None
    text = str(value)
    for marker in ("Authorization", "apiKey", "api_key", "token", "secret", "password", "x-api-key"):
        text = _mask_after_marker(text, marker)
    return text


def _mask_after_marker(text: str, marker: str) -> str:
    lower = text.lower()
    marker_lower = marker.lower()
    start = 0
    while True:
        index = lower.find(marker_lower, start)
        if index < 0:
            return text
        before = lower[index - 1] if index > 0 else ""
        after_index = index + len(marker_lower)
        after = lower[after_index] if after_index < len(lower) else ""
        if before.isalnum() or before == "_" or after.isalnum() or after == "_":
            start = after_index
            continue
        colon = text.find(":", index)
        equals = text.find("=", index)
        separator = min([pos for pos in (colon, equals) if pos >= 0], default=-1)
        if separator < 0:
            start = index + len(marker)
            continue
        end = separator + 1
        while end < len(text) and text[end] in " \t'\"":
            end += 1
        value_end = end
        while value_end < len(text) and text[value_end] not in ", \n\r\t'\"}":
            value_end += 1
        text = text[:end] + "****" + text[value_end:]
        lower = text.lower()
        start = end + 4

from __future__ import annotations

import re


_WORD_NUMBERS = {
    "zero": "0", "one": "1", "two": "2", "three": "3", "four": "4",
    "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9",
    "ten": "10", "eleven": "11", "twelve": "12", "thirteen": "13",
    "fourteen": "14", "fifteen": "15", "sixteen": "16", "seventeen": "17",
    "eighteen": "18", "nineteen": "19", "twenty": "20",
}


def _normalise_number(value: str) -> str:
    value = value.strip().lower()
    value = re.sub(r"(?:st|nd|rd|th)$", "", value)
    return _WORD_NUMBERS.get(value, value)


def check_numbers(text: str, allowed_numbers: set[str]) -> bool:
    """Reject numeric facts in generated text that are not present in trusted facts."""
    if not text:
        return True

    if re.search(r"\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b|(?:\+?\d[\d ().-]{7,}\d)", text):
        return False
    if re.search(r"\b(?=[A-Z0-9]{6,10}\b)(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\d)[A-Z0-9]+\b", text):
        return False

    allowed = {_normalise_number(str(item)) for item in allowed_numbers}
    # Compare clock times as both 12-hour and 24-hour values.
    clock_pattern = re.compile(r"\b(\d{1,2}):(\d{2})(?:\s*(AM|PM))?\b", re.I)
    matches = list(clock_pattern.finditer(text))
    scrubbed = text
    for match in reversed(matches):
        hour, minute = int(match.group(1)), int(match.group(2))
        suffix = (match.group(3) or "").upper()
        if minute > 59 or hour > 23 or (suffix and not 1 <= hour <= 12):
            return False
        hour24 = hour % 12 + (12 if suffix == "PM" else 0) if suffix else hour
        time24 = f"{hour24:02d}:{minute:02d}"
        hour12 = hour24 % 12 or 12
        time12 = f"{hour12}:{minute:02d}"
        accepted = {time24, time12, f"{time12} {('PM' if hour24 >= 12 else 'AM')}"}
        if not any(_normalise_number(x) in allowed for x in accepted):
            return False
        scrubbed = scrubbed[:match.start()] + " " * (match.end() - match.start()) + scrubbed[match.end():]

    tokens = re.findall(r"\b\d+(?:st|nd|rd|th)?\b|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b", scrubbed, re.I)
    for token in tokens:
        if _normalise_number(token) not in allowed:
            return False
    return True

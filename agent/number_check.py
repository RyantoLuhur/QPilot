from __future__ import annotations

import re


def check_numbers(text: str, allowed_numbers: set[str]) -> bool:
    """Reject LLM text containing numbers or clock times absent from tool outputs."""
    if not text:
        return True

    # Extract clock times like 3:17, 15:30, 3:32 PM
    times = re.findall(r"\b\d{1,2}:\d{2}\b", text)
    for t in times:
        if t not in allowed_numbers:
            return False

    # Extract standalone integers (excluding parts of already-checked clock times)
    scrubbed = re.sub(r"\b\d{1,2}:\d{2}\b", " ", text)
    nums = re.findall(r"\b\d+\b", scrubbed)
    for n in nums:
        if n not in allowed_numbers:
            return False
    return True

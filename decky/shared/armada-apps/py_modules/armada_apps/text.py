# Text written to files and Steam doesn't follow the UI language.
def english(text):
    if isinstance(text, dict):
        text = text.get("en")
    return text if isinstance(text, str) else ""

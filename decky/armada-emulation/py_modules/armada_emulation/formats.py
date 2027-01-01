"""Get and set one setting in config text, per format. Pure string work: the
caller reads and writes the files. Runs only in the user worker, whose Python
has the full standard library."""

from __future__ import annotations

import configparser
import json
import re
import struct
import tomllib
import xml.etree.ElementTree as ET
from typing import Any, Callable

Value = Any


def clean_section(section: str | None) -> str:
    """The name inside [section] or <section>; "" for none or root."""
    value = (section or "").strip()
    if (value.startswith("[") and value.endswith("]")) or (value.startswith("<") and value.endswith(">")):
        value = value[1:-1].strip()
    return "" if value.lower() == "root" else value


def _plain(value: Value) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def _quoted(text: str, quote: str = '"') -> str:
    return quote + text.replace("\\", "\\\\").replace(quote, "\\" + quote) + quote


def _is_quoted(text: str) -> bool:
    return len(text) >= 2 and text[0] == text[-1] and text[0] in "\"'"


def _newline(text: str) -> str:
    return "\r\n" if "\r\n" in text else "\n"


def _join(lines: list[str], original: str) -> str:
    output = _newline(original).join(lines)
    if original.endswith(("\n", "\r\n")) or not lines:
        output += _newline(original)
    return output


# key = value under [section] headers: INI, sectioned .cfg and TOML ---------

# [[name]] too: a TOML array of tables also ends the section before it.
_HEADER = re.compile(r"^\s*\[\[?(?P<name>[^\]]+)\]\]?\s*(?:[;#].*)?$")


def has_sections(text: str) -> bool:
    return any(_HEADER.match(line.strip()) for line in text.lstrip("\ufeff").splitlines()
               if line.strip() and not line.strip().startswith((";", "#")))


def _split_comment(rest: str) -> tuple[str, str]:
    """Value and trailing comment. A ; or # starts a comment only after
    whitespace and outside quotes, so values like #FF0000 survive."""
    quote, escaped = None, False
    for index, char in enumerate(rest):
        if quote:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = None
        elif char in "\"'":
            quote = char
        elif char in ";#" and index > 0 and rest[index - 1].isspace():
            value = rest[:index].rstrip()
            return value, rest[len(value):]
    value = rest.rstrip()
    return value, rest[len(value):]


def _section_bounds(lines: list[str], section: str) -> tuple[int, int, int | None]:
    """Lines [start, end) of the section and its header index; the top of the file for none."""
    headers = [(index, match.group("name").strip()) for index, line in enumerate(lines)
               if (match := _HEADER.match(line.lstrip("\ufeff").strip()))]
    if not section:
        return 0, headers[0][0] if headers else len(lines), None
    for position, (index, name) in enumerate(headers):
        if name.lower() == section.lower():
            end = headers[position + 1][0] if position + 1 < len(headers) else len(lines)
            return index + 1, end, index
    return len(lines), len(lines), None


def _toml_value_end(lines: list[str], index: int, rest: str) -> int:
    """The last line of a TOML value starting with rest: arrays, inline tables
    and multi-line strings run on until they close."""
    depth, quote, position, line = 0, None, 0, index
    text = rest
    while True:
        if position >= len(text):
            if depth == 0 and quote is None or line + 1 >= len(lines):
                return line
            line, text, position = line + 1, lines[line + 1], 0
            continue
        char = text[position]
        if quote:
            if text.startswith(quote, position):
                position += len(quote) - 1
                quote = None
            elif char == "\\" and not quote.startswith("'"):
                position += 1
        elif text.startswith(('"""', "'''"), position):
            quote = text[position:position + 3]
            position += 2
        elif char in "\"'":
            quote = char
        elif char == "#":
            position = len(text) - 1
        elif char in "[{":
            depth += 1
        elif char in "]}":
            depth -= 1
        position += 1


def _set_sectioned(text: str | None, section: str, prop: str, value_text: str, keep_quotes: bool = False,
                   toml: bool = False) -> str:
    original = text or ""
    lines = original.splitlines()
    name = clean_section(section)
    start, end, header = _section_bounds(lines, name)
    key = re.compile(rf"^(\s*{re.escape(prop)}\s*[:=]\s*)(.*)$")
    for index in range(start, end):
        match = key.match(lines[index])
        if not match:
            continue
        last = _toml_value_end(lines, index, match.group(2)) if toml else index
        old, comment = _split_comment(match.group(2)) if last == index else (match.group(2), "")
        new = value_text
        if keep_quotes and _is_quoted(old.strip()):
            new = _quoted(value_text[1:-1] if _is_quoted(value_text) else value_text, old.strip()[0])
        lines[index:last + 1] = [f"{match.group(1)}{new}{comment}"]
        return _join(lines, original)
    if name and header is None:
        if lines and lines[-1].strip():
            lines.append("")
        lines += [f"[{name}]", f"{prop} = {value_text}"]
    else:
        # Before the blank lines that end the section, not after them.
        while end > start and not lines[end - 1].strip():
            end -= 1
        lines.insert(end, f"{prop} = {value_text}")
    return _join(lines, original)


# QSettings keeps some numbers as a QVariant in QDataStream's Qt 4.0 format: a
# big-endian type id (Qt 4's), then the value, with no null flag. long (129,
# 132) is 8 bytes on 64-bit Linux.
_QT_NUMBERS = {1: ("bool", (1,)), 2: ("signed", (4,)), 3: ("unsigned", (4,)), 4: ("signed", (8,)), 5: ("unsigned", (8,)),
               6: ("double", (8,)), 129: ("signed", (4, 8)), 130: ("signed", (2,)), 131: ("signed", (1,)),
               132: ("unsigned", (4, 8)), 133: ("unsigned", (2,)), 134: ("unsigned", (1,)), 135: ("float", (4,))}
_QT_VARIANT = re.compile(r"@Variant\((.*)\)")
_QT_ESCAPE = re.compile(r"\\x([0-9a-fA-F]{1,2})|\\([0abfnrtv\\\"])|(.)", re.S)


def _qt_variant(text: str) -> str:
    """A number QSettings wrote as @Variant(...) as plain text; anything else as it is."""
    found = _QT_VARIANT.fullmatch(text.strip())
    if not found:
        return text
    named = {"0": 0, "a": 7, "b": 8, "f": 12, "n": 10, "r": 13, "t": 9, "v": 11, "\\": 92, '"': 34}
    data = bytearray()
    for hex_code, escape, char in _QT_ESCAPE.findall(found.group(1)):
        if hex_code:
            data.append(int(hex_code, 16))
        elif escape:
            data.append(named[escape])
        elif ord(char) > 255:
            return text
        else:
            data.append(ord(char))
    kind = _QT_NUMBERS.get(int.from_bytes(data[:4], "big")) if len(data) > 4 else None
    value = bytes(data[4:])
    if kind is None or len(value) not in kind[1]:
        return text
    if kind[0] == "bool":
        return "true" if value[0] else "false"
    if kind[0] in ("double", "float"):
        number = struct.unpack(">d" if kind[0] == "double" else ">f", value)[0]
        return f"{number:g}"
    return str(int.from_bytes(value, "big", signed=kind[0] == "signed"))


def _get_ini(text: str, section: str, prop: str) -> Value:
    parser = configparser.ConfigParser(interpolation=None, strict=False)
    parser.optionxform = str  # type: ignore[assignment]
    body = text.lstrip("\ufeff")
    try:
        parser.read_string(body)
    except configparser.MissingSectionHeaderError:
        # Some configs, PPSSPP's among them, start with keys before the first section.
        parser.read_string(f"[__root__]\n{body}")
    name = clean_section(section)
    owner = name if name and parser.has_option(name, prop) else None
    if not name:
        owner = next((each for each in parser.sections() if parser.has_option(each, prop)), None)
    # Same comment rule as the writer: configparser's own would cut "#FF0000".
    return _qt_variant(_split_comment(parser.get(owner, prop))[0]) if owner else None


def _set_ini(text: str | None, section: str, prop: str, value: Value) -> str:
    return _set_sectioned(text, section, prop, _plain(value))


def _toml_key(key: Any) -> str:
    text = str(key)
    return text if re.fullmatch(r"[A-Za-z0-9_-]+", text) else _quoted(text)


def _toml_value(value: Value) -> str:
    if isinstance(value, list):
        return "[" + ", ".join(_toml_value(item) for item in value) + "]"
    if isinstance(value, dict):
        items = ", ".join(f"{_toml_key(key)} = {_toml_value(item)}" for key, item in value.items())
        return "{ " + items + " }" if items else "{}"
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    text = _plain(value)
    if text.lower() in ("true", "false"):
        return text.lower()
    if re.match(r"^-?\d+(?:\.\d+)?$", text):
        return text
    return _quoted(text)


def _get_toml(text: str, section: str, prop: str) -> Value:
    node: Any = tomllib.loads(text)
    name = clean_section(section)
    for part in name.split(".") if name else []:
        node = node.get(part) if isinstance(node, dict) else None
    return node.get(prop) if isinstance(node, dict) else None


def _set_toml(text: str | None, section: str, prop: str, value: Value) -> str:
    return _set_sectioned(text, section, prop, _toml_value(value), keep_quotes=isinstance(value, str), toml=True)


# Plain key = value: RetroArch's .cfg and the like ---------------------------

def _get_kv(text: str, section: str, prop: str) -> Value:
    wanted = clean_section(section).lower()
    key = re.compile(rf"^\s*{re.escape(prop)}\s*[:=]\s*(.+?)\s*$")
    current = ""
    for line in text.splitlines():
        header = _HEADER.match(line.strip())
        if header:
            current = header.group("name").strip().lower()
        elif not wanted or current == wanted:
            match = key.match(line)
            if match:
                return match.group(1).strip().strip('"').strip("'")
    return None


def _prefers_quotes(text: str) -> bool:
    quoted = unquoted = 0
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith(("#", ";")):
            continue
        match = re.match(r"^[^=:#]+[:=]\s*(.+?)\s*(?:[;#].*)?$", stripped)
        if match:
            if _is_quoted(match.group(1).strip()):
                quoted += 1
            else:
                unquoted += 1
    return quoted > 0 and quoted >= unquoted


def _set_kv(text: str | None, section: str, prop: str, value: Value, keep_quotes: bool = False) -> str:
    original = text or ""
    text_value = _plain(value)
    quote_new = keep_quotes and (not text or _prefers_quotes(original)) and isinstance(value, str)
    key = re.compile(rf"^(\s*{re.escape(prop)}\s*[:=]\s*).*$", re.MULTILINE)
    match = key.search(original)
    if match:
        replacement = text_value
        if keep_quotes:
            existing = re.match(rf"^\s*{re.escape(prop)}\s*[:=]\s*(.*?)\s*(?:[;#].*)?$", match.group(0))
            old = existing.group(1).strip() if existing else ""
            if _is_quoted(old):
                replacement = _quoted(text_value, old[0])
            elif quote_new:
                replacement = _quoted(text_value)
        return key.sub(lambda found: found.group(1) + replacement, original, count=1)
    if quote_new:
        text_value = _quoted(text_value)
    base = original.rstrip("\n")
    return f"{base}\n{prop} = {text_value}\n" if base else f"{prop} = {text_value}\n"


def _get_cfg(text: str, section: str, prop: str) -> Value:
    return _get_ini(text, section, prop) if has_sections(text) else _get_kv(text, section, prop)


def _set_cfg(text: str | None, section: str, prop: str, value: Value) -> str:
    # A .cfg is INI-style only when it has sections; a new one is when the setting names a section.
    sectioned = has_sections(text) if text is not None else bool(clean_section(section))
    if sectioned:
        return _set_ini(text, section, prop, value)
    if isinstance(value, str) and _is_quoted(value.strip()):
        value = value.strip()[1:-1]
    return _set_kv(text, section, prop, value, keep_quotes=True)


# YAML: the indented key: value subset emulator configs use ------------------

def _get_yaml(text: str, section: str, prop: str) -> Value:
    root: dict[str, Any] = {}
    stack: list[tuple[int, dict[str, Any]]] = [(-1, root)]
    opened: tuple[dict[str, Any], str] | None = None  # the last key with nothing after its colon
    for line in text.splitlines():
        content = line.strip()
        if opened and (content == "-" or content.startswith("- ")):
            parent, key = opened
            if not isinstance(parent[key], list):
                parent[key] = []
            parent[key].append(content[1:].strip().strip('"').strip("'"))
            continue
        if not content or content.startswith("#") or ":" not in content:
            continue
        indent = len(line) - len(line.lstrip(" "))
        key, value = content.split(":", 1)
        key, value = key.strip().strip('"').strip("'"), value.strip()
        while len(stack) > 1 and indent <= stack[-1][0]:
            stack.pop()
        if value == "":
            child: dict[str, Any] = {}
            stack[-1][1][key] = child
            stack.append((indent, child))
            opened = (stack[-2][1], key)
        else:
            stack[-1][1][key] = value.strip('"').strip("'")
            opened = None
    name = clean_section(section)
    node: Any = _yaml_section(root, name) if name else root
    return node.get(prop) if isinstance(node, dict) else None


def _yaml_section(node: dict[str, Any], name: str) -> Any:
    """The first section of that name at any depth, as the writer finds it."""
    for key, value in node.items():
        if key == name:
            return value
        found = _yaml_section(value, name) if isinstance(value, dict) else None
        if found is not None:
            return found
    return None


def _yaml_value(value: Value) -> str:
    if isinstance(value, list):
        return "[" + ", ".join(_yaml_value(item) for item in value) + "]"
    if isinstance(value, dict):
        return "{" + ", ".join(f"{key}: {_yaml_value(item)}" for key, item in value.items()) + "}"
    text = _plain(value)
    if text.lower() in ("true", "false"):
        return text.lower()
    # Quote what YAML could read as something else.
    if text == "" or text != text.strip() or any(char in text for char in ":#{}[],&*?|>@`"):
        return _quoted(text)
    return text


def _yaml_key(line: str) -> tuple[int, str, str] | None:
    stripped = line.lstrip(" ")
    if not stripped or stripped.startswith("#") or ":" not in stripped:
        return None
    raw = stripped.split(":", 1)[0].strip()
    return len(line) - len(stripped), raw.strip('"').strip("'"), raw


def _yaml_entry(indent: int, key: str, value: Value) -> list[str]:
    """A list as a block sequence, the style emulators write; the rest inline."""
    pad = " " * indent
    if isinstance(value, list) and value:
        return [f"{pad}{key}:"] + [f"{pad}  - {_yaml_value(item)}" for item in value]
    return [f"{pad}{key}: {_yaml_value(value)}"]


def _yaml_value_end(lines: list[str], index: int, indent: int) -> int:
    """The line after the key at index and its value: deeper lines, and a
    sequence's "- " items at the key's own indent."""
    end = index + 1
    while end < len(lines):
        stripped = lines[end].strip()
        if stripped and not stripped.startswith("#"):
            depth = len(lines[end]) - len(lines[end].lstrip(" "))
            if depth < indent or (depth == indent and not (stripped == "-" or stripped.startswith("- "))):
                break
        end += 1
    while end > index + 1 and (not lines[end - 1].strip() or lines[end - 1].strip().startswith("#")):
        end -= 1
    return end


def _set_yaml(text: str | None, section: str, prop: str, value: Value) -> str:
    original = text or ""
    lines = original.splitlines()
    name = clean_section(section)

    def replace_or_insert(indent: int, start: int, end: int) -> None:
        for index in range(start, end):
            parsed = _yaml_key(lines[index])
            if parsed and parsed[0] == indent and parsed[1] == prop:
                lines[index:_yaml_value_end(lines, index, indent)] = _yaml_entry(indent, parsed[2], value)
                return
        lines[end:end] = _yaml_entry(indent, prop, value)

    if not name:
        replace_or_insert(0, 0, len(lines))
    else:
        found = next(((index, parsed[0]) for index, line in enumerate(lines)
                      if (parsed := _yaml_key(line)) and parsed[1] == name), None)
        if found is None:
            if lines and lines[-1].strip():
                lines.append("")
            lines += [f"{name}:", *_yaml_entry(2, prop, value)]
        else:
            index, indent = found
            end = next((after for after in range(index + 1, len(lines))
                        if lines[after].strip() and not lines[after].strip().startswith("#")
                        and len(lines[after]) - len(lines[after].lstrip(" ")) <= indent), len(lines))
            replace_or_insert(indent + 2, index + 1, end)
    output = _newline(original).join(lines)
    return output + _newline(original) if original.endswith(("\n", "\r\n")) else output


# XML: Cemu's settings.xml and controller profiles ---------------------------

def _xml_parts(section: str, prop: str) -> list[str]:
    parts = [part.strip() for part in re.split(r"[./]", prop) if part.strip()]
    name = clean_section(section)
    if name and (not parts or parts[0].lower() != name.lower()):
        parts = [name, *parts]
    return parts


def _xml_child(node: Any, tag: str) -> Any:
    return next((child for child in node if isinstance(child.tag, str) and child.tag.lower() == tag.lower()), None)


def _xml_walk(root: Any, parts: list[str]) -> tuple[list[str], Any]:
    """The path below the root, and the deepest existing element along it."""
    if parts and parts[0].lower() == root.tag.lower():
        parts = parts[1:]
    node = root
    for part in parts:
        child = _xml_child(node, part)
        if child is None:
            return parts, None
        node = child
    return parts, node


def _get_xml(text: str, section: str, prop: str) -> Value:
    try:
        root = ET.fromstring(text.lstrip("\ufeff"))
    except ET.ParseError:
        return None
    parts, node = _xml_walk(root, _xml_parts(section, prop))
    if node is not None and node.text is not None:
        return node.text.strip()
    # Configs whose layout differs from the declared path: the first tag of that name.
    terminal = parts[-1].lower() if parts else ""
    return next((element.text.strip() for element in root.iter()
                 if isinstance(element.tag, str) and element.tag.lower() == terminal and element.text is not None), None)


def _set_xml(text: str | None, section: str, prop: str, value: Value) -> str:
    if text is None:
        root = ET.Element(clean_section(section) or "root")
        declaration = False
    else:
        body = text.lstrip("\ufeff")
        declaration = body.lstrip().startswith("<?xml")
        try:
            root = ET.fromstring(body, parser=ET.XMLParser(target=ET.TreeBuilder(insert_comments=True)))
        except ET.ParseError as error:
            raise ValueError(f"Not valid XML: {error}") from error
    parts, _ = _xml_walk(root, _xml_parts(section, prop))
    if not parts:
        root.text = _plain(value)
    else:
        *parents, terminal = parts
        _, parent = _xml_walk(root, parents)
        if parent is not None:
            leaf = _xml_child(parent, terminal)
            if leaf is None:
                leaf = ET.SubElement(parent, terminal)
        else:
            # Configs whose layout differs from the declared path: the first tag of that name.
            leaf = next((element for element in root.iter()
                         if isinstance(element.tag, str) and element.tag.lower() == terminal.lower()), None)
            if leaf is None:
                leaf = root
                for part in parts:
                    child = _xml_child(leaf, part)
                    leaf = child if child is not None else ET.SubElement(leaf, part)
        leaf.text = _plain(value)
    output = ET.tostring(root, encoding="unicode")
    return "<?xml version='1.0' encoding='UTF-8'?>\n" + output if declaration else output


# JSON: BigPEmu -------------------------------------------------------------

def _get_json(text: str, section: str, prop: str) -> Value:
    data = json.loads(text.lstrip("\ufeff"))
    if not isinstance(data, dict):
        return None
    node: Any = data
    for part in [part for part in prop.split(".") if part]:
        node = node.get(part) if isinstance(node, dict) else None
    if node is not None:
        return node
    return data.get(prop)


def _as_json(value: Value, current: Any) -> Any:
    """Text in the type of the value it replaces: JSON configs such as BigPEmu's
    reject a number or true written as text."""
    if isinstance(value, str) and isinstance(current, (bool, int, float)):
        try:
            parsed = json.loads(value.lower())
        except ValueError:
            return value
        if isinstance(current, bool) == isinstance(parsed, bool) and isinstance(parsed, (bool, int, float)):
            return parsed
    return value


def _set_json(text: str | None, section: str, prop: str, value: Value) -> str:
    data = json.loads(text.lstrip("\ufeff")) if text else {}
    if not isinstance(data, dict):
        data = {}
    parts = [part for part in prop.split(".") if part]
    node: Any = data
    for part in parts[:-1]:
        node = node.setdefault(part, {}) if isinstance(node, dict) else None
    place, key = (node, parts[-1]) if isinstance(node, dict) and parts else (data, prop)
    place[key] = _as_json(value, place.get(key))
    indent = re.search(r"\n( +)\S", text or "")
    return json.dumps(data, indent=len(indent.group(1)) if indent else 2, ensure_ascii=True) + "\n"


# key<spaces>value with no sections: MAME's ini files ------------------------

def _get_spaced(text: str, section: str, prop: str) -> Value:
    key = re.compile(rf"^\s*{re.escape(prop)}(?:\s+(.*?))?\s*$")
    for line in text.splitlines():
        match = key.match(line)
        if match and not line.lstrip().startswith("#"):
            return match.group(1) or ""
    return None


def _set_spaced(text: str | None, section: str, prop: str, value: Value) -> str:
    original = text or ""
    lines = original.splitlines()
    key = re.compile(rf"^(\s*{re.escape(prop)})(\s+)?(.*?)\s*$")
    for index, line in enumerate(lines):
        match = key.match(line)
        if match and not line.lstrip().startswith("#") and (match.group(2) or not match.group(3)):
            # MAME pads keys to a column; keep the existing gap.
            lines[index] = f"{match.group(1)}{match.group(2) or ' '}{_plain(value)}"
            return _join(lines, original)
    lines.append(f"{prop:<25} {_plain(value)}")
    return _join(lines, original)


def _remove_sectioned(text: str, section: str, prop: str, toml: bool = False) -> str:
    lines = text.splitlines()
    start, end, _ = _section_bounds(lines, clean_section(section))
    key = re.compile(rf"^\s*{re.escape(prop)}\s*[:=]\s*(.*)$")
    for index in range(start, end):
        match = key.match(lines[index])
        if match:
            last = _toml_value_end(lines, index, match.group(1)) if toml else index
            del lines[index:last + 1]
            return _join(lines, text)
    return text


def _remove_xml(text: str, section: str, prop: str) -> str:
    body = text.lstrip("\ufeff")
    root = ET.fromstring(body, parser=ET.XMLParser(target=ET.TreeBuilder(insert_comments=True)))
    *parents, terminal = _xml_walk(root, _xml_parts(section, prop))[0]
    parent = _xml_walk(root, parents)[1]
    leaf = _xml_child(parent, terminal) if parent is not None else None
    if leaf is None:
        return text
    parent.remove(leaf)
    output = ET.tostring(root, encoding="unicode")
    return "<?xml version='1.0' encoding='UTF-8'?>\n" + output if body.lstrip().startswith("<?xml") else output


def _remove_json(text: str, section: str, prop: str) -> str:
    data = json.loads(text.lstrip("\ufeff"))
    *parents, terminal = prop.split(".")
    node: Any = data
    for part in parents:
        node = node.get(part) if isinstance(node, dict) else None
    if not isinstance(node, dict) or terminal not in node:
        return text
    del node[terminal]
    indent = re.search(r"\n( +)\S", text)
    return json.dumps(data, indent=len(indent.group(1)) if indent else 2, ensure_ascii=True) + "\n"


REMOVERS: dict[str, Callable[[str, str, str], str]] = {
    "ini": _remove_sectioned,
    "cfg": _remove_sectioned,
    "toml": lambda text, section, prop: _remove_sectioned(text, section, prop, toml=True),
    "xml": _remove_xml,
    "json": _remove_json,
}


FORMATS: dict[str, tuple[Callable[[str, str, str], Value], Callable[[str | None, str, str, Value], str]]] = {
    "ini": (_get_ini, _set_ini),
    "cfg": (_get_cfg, _set_cfg),
    "kv": (_get_kv, lambda text, section, prop, value: _set_kv(text, section, prop, value)),
    "toml": (_get_toml, _set_toml),
    "yaml": (_get_yaml, _set_yaml),
    "xml": (_get_xml, _set_xml),
    "json": (_get_json, _set_json),
    "spaced": (_get_spaced, _set_spaced),
}


def get(config_type: str, text: str, setting: dict[str, Any]) -> Value:
    prop = setting.get("property")
    if config_type not in FORMATS or not isinstance(prop, str) or not prop:
        return None
    return FORMATS[config_type][0](text, str(setting.get("section", "")), prop)


def remove(config_type: str, text: str, setting: dict[str, Any], clear_qt_default: bool = False) -> str:
    """The text without the setting, for one the emulator has no line for by default."""
    if config_type not in REMOVERS:
        raise ValueError(f"Cannot remove from config type: {config_type!r}")
    section, prop = str(setting.get("section", "")), setting["property"]
    text = REMOVERS[config_type](text, section, prop)
    return REMOVERS[config_type](text, section, prop + "\\default") if clear_qt_default else text


def set(config_type: str, text: str | None, setting: dict[str, Any], value: Value, clear_qt_default: bool = False) -> str:
    """The text with the setting changed. clear_qt_default is for Citra
    style Qt configs, which ignore a key while its key\\default is true."""
    prop = setting.get("property")
    if config_type not in FORMATS:
        raise ValueError(f"Unknown config type: {config_type!r}")
    if not isinstance(prop, str) or not prop:
        raise ValueError("Setting metadata is missing a property name")
    section = str(setting.get("section", ""))
    write = FORMATS[config_type][1]
    text = write(text, section, prop, value)
    return write(text, section, prop + "\\default", "false") if clear_qt_default else text

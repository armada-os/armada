"""One rule for every speaker.

The profile writes one fixed gain when the speaker is enabled, the same for
every board with the same amplifier. The kernel limits equal it, the volume is
software and one filter makes every WSA speaker louder.
"""

import re
import shutil
import subprocess
import tempfile
import unittest
from collections import namedtuple
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DTS = ROOT / "packages/kernel/dts"
PATCHES = ROOT / "packages/kernel/patches"
UCM = ROOT / "system_files/usr/share/alsa/ucm2"
LOUDNESS = ROOT / "system_files/usr/share/wireplumber/wireplumber.conf.d/60-armada-speaker-loudness.conf"

DIGITAL = ("WSA_RX0 Digital Volume", "WSA_RX1 Digital Volume")
COMPANDERS = ("WSA_COMP1 Switch", "WSA_COMP2 Switch")

# compatible: device tree compatible of the amplifier.
# file: the one file that holds the family's gain, or None.
# level: value of the amplifier's own control, "{amp}" is its sound-name-prefix.
# A WSA amplifier runs without speaker protection. Raising its level needs a
# voltage reading at a speaker, not a listening test. Loudness comes from the
# filter, which only these amplifiers get.
Family = namedtuple("Family", "compatible file level")
FAMILIES = {
    # The value the driver sets at every power-up. It ignores kernel limits.
    "wsa881x": Family("sdw10217201000", "/Armada/speaker-wsa881x.conf", ("{amp} PA Volume", 8)),
    # The limit of the upstream machine driver.
    "wsa884x": Family("sdw20217020400", "/Armada/speaker-wsa884x.conf", ("{amp} PA Volume", 17)),
    # The level of the amplifier's firmware file. These controls only attenuate.
    "aw88166": Family("awinic,aw88166", None, ("{amp} PCM Playback Volume", 0)),
    "aw88261": Family("awinic,aw88261", None, ("{amp} PCM Playback Volume", 360)),
}

# Boards with another value, and why.
EXCEPTIONS = {
    # Inherited, not measured. It loads a file made for other speakers.
    "sm8250-ayn-thorlite": 50,
}

# Limits of the upstream machine drivers; our patches add to these.
LIMITS = {
    "sc8280xp.c": {
        "WSA_RX0 Digital Volume": 81,
        "WSA_RX1 Digital Volume": 81,
        "SpkrLeft PA Volume": 17,
        "SpkrRight PA Volume": 17,
    },
    "sm8250.c": {},
}

# Our levels rely on the upstream amplifier drivers.
AMPLIFIER_DRIVERS = ("sound/soc/codecs/wsa881x.c", "sound/soc/codecs/wsa884x.c")

# Upstream files a speaker may include. Checked by hand: none writes a gain.
ROUTING = {
    "/codecs/qcom-lpass/wsa-macro/SpeakerEnableSeq.conf",
    "/codecs/qcom-lpass/wsa-macro/SpeakerDisableSeq.conf",
    "/codecs/wsa881x/DefaultEnableSeq.conf",
    "/codecs/wsa881x/SpeakerDisableSeq.conf",
}

INCLUDE = re.compile(r'^[ \t]*Include\.[\w-]+\.File[ \t]+"([^"]+)"[ \t]*$', re.M)
CSET = re.compile(r"cset\s+\"name='([^']+)'\s+([^\"]+)\"")
HARDWARE_VOLUME = re.compile(r"Playback(MixerElem|MasterElem|Volume|Switch)\b")
SPEAKER = re.compile(r'SectionDevice\."Speaker[^"]*"\s*\{')


def block(text, opening):
    """The text from an opening bracket to its match."""
    pairs = {"{": "}", "[": "]"}
    depth = 0
    for end in range(opening, len(text)):
        if text[end] == text[opening]:
            depth += 1
        elif text[end] == pairs[text[opening]]:
            depth -= 1
            if not depth:
                return text[opening : end + 1]
    raise ValueError("unbalanced bracket")


def blocks(text, pattern):
    return [block(text, match.end() - 1) for match in re.finditer(pattern, text)]


def config(path):
    """A profile or WirePlumber file without its comment lines."""
    return re.sub(r"^[ \t]*#.*\n?", "", path.read_text(), flags=re.M)


def dts_source(path):
    def include(match):
        local = path.parent / match[1]
        return dts_source(local) if local.exists() else ""

    text = re.sub(r"/\*.*?\*/|//[^\n]*", "", path.read_text(), flags=re.S)
    return re.sub(r'^#include "([^"/]+\.dtsi?)"$', include, text, flags=re.M)


def amplifiers(source):
    """(family, sound-name-prefix) of each speaker amplifier of a board."""
    found = []
    for name, family in FAMILIES.items():
        for match in re.finditer(rf'compatible = "{family.compatible}"', source):
            opening = match.start()
            depth = 0
            while depth or source[opening] != "{":
                depth += {"}": 1, "{": -1}.get(source[opening], 0)
                opening -= 1
            prefix = re.search(r'sound-name-prefix = "([^"]+)"', block(source, opening))
            found.append((name, prefix[1] if prefix else None))
    return found


def ucm_source(path):
    """A profile file with our own includes in place."""

    def include(match):
        target = UCM / match[1].lstrip("/")
        return ucm_source(target) if target.exists() else match[0]

    return INCLUDE.sub(include, config(path))


def sound_card(source):
    """The profile link of a board's sound card, named after the card."""
    for model in reversed(re.findall(r'model = "([^"]+)"', source)):
        for card in sorted((UCM / "conf.d").glob(f"*/{model}.conf")):
            return card
    return None


def profile(source):
    """The card file of a board and the files of its verbs."""
    card = sound_card(source)
    if not card:
        return None, []
    card = card.resolve()
    verbs = re.findall(r'SectionUseCase\."[^"]+"\s*\{\s*File\s+"([^"]+)"', config(card))
    return card, [card] + [UCM / verb.lstrip("/") for verb in verbs]


def series():
    lines = (PATCHES / "series").read_text().splitlines()
    return [PATCHES / line for line in lines if line.endswith(".patch") and not line.startswith("#")]


def limits():
    found = {driver: dict(values) for driver, values in LIMITS.items()}
    for patch in series():
        driver = None
        for line in patch.read_text(errors="replace").splitlines():
            if line.startswith("+++ "):
                driver = line.rsplit("/", 1)[-1]
            match = re.match(r'\+\s*snd_soc_limit_volume\([^,]+, "([^"]+)", (\d+)\);', line)
            if match and driver in found:
                found[driver][match[1]] = int(match[2])
    return found


def patched_dts(root):
    """The device trees as the kernel build leaves them."""
    target = Path(root) / "arch/arm64/boot/dts/qcom"
    target.mkdir(parents=True)
    for path in DTS.glob("*.dts*"):
        if path.suffix != ".patch":
            shutil.copy(path, target)
    for path in sorted(DTS.glob("*.patch")):
        subprocess.run(["patch", "-p1", "-s", "-F0", "-d", root, "-i", path], check=True)
    return target


class SpeakerVolumeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = tempfile.TemporaryDirectory()
        cls.addClassCleanup(root.cleanup)
        cls.dts = patched_dts(root.name)

    def test_every_speaker_follows_the_rule(self):
        kernel_limits = limits()
        for board in sorted(self.dts.glob("*.dts")):
            with self.subTest(board=board.stem):
                source = dts_source(board)
                amps = amplifiers(source)
                self.assertEqual(len({name for name, _ in amps}), 1, "one known speaker amplifier family per board")
                self.assertEqual(len(amps), 2, "a known amplifier for the left and the right speaker")
                family = FAMILIES[amps[0][0]]
                control, level = family.level
                level = EXCEPTIONS.get(board.stem, level)
                expected = {control.format(amp=prefix): level for _, prefix in amps}
                driver = "sm8250.c" if "qcom,sm8250-sndcard" in source else "sc8280xp.c"
                limited = kernel_limits[driver]
                if family.file:
                    expected |= {name: limited[name] for name in DIGITAL} | dict.fromkeys(COMPANDERS, 0)
                    for name in expected.keys() & limited.keys():
                        self.assertEqual(expected[name], limited[name], "the kernel limit is the level")

                card, files = profile(source)
                self.assertIsNotNone(card, "no profile for the sound card")
                written = {}
                for path in files:
                    text = ucm_source(path)
                    for speaker in blocks(text, SPEAKER):
                        self.assertIsNone(HARDWARE_VOLUME.search(speaker), "the speaker volume is software")
                        self.assertLessEqual(set(INCLUDE.findall(speaker)), ROUTING)
                        for sequence in blocks(speaker, r"EnableSequence\s*\["):
                            for name, value in CSET.findall(sequence):
                                if name in expected:
                                    self.assertNotIn(name, written, "a gain is written once")
                                    written[name] = int(value)
                        text = text.replace(speaker, "")
                    stray = [pair for pair in CSET.findall(text) if pair[0] in expected]
                    self.assertEqual(stray, [], "a gain is written outside the speaker")
                self.assertEqual(written, expected)

    def test_the_loudness_filter_finds_every_wsa_speaker(self):
        # It matches the name PipeWire builds from the verb and the device.
        text = config(LOUDNESS)
        self.assertIn('node.name = "alsa_output.platform-sound.HiFi__Speaker__sink"', text)
        cards = re.compile(re.search(r'alsa\.card_name = "~([^"]+)"', text)[1])
        self.assertLess(len(block(text, text.index("{\n    nodes"))), 512)
        self.assertIn("ladspa-swh-plugins", (ROOT / "build_files/10-base-packages.sh").read_text())
        for board in sorted(self.dts.glob("*.dts")):
            with self.subTest(board=board.stem):
                source = dts_source(board)
                self.assertRegex(source, r"(?m)^[\t&]sound \{")
                card, files = profile(source)
                self.assertIn('SectionUseCase."HiFi"', config(card))
                names = {match[0] for path in files for match in SPEAKER.finditer(ucm_source(path))}
                self.assertEqual(names, {'SectionDevice."Speaker" {'})
                wsa = FAMILIES[amplifiers(source)[0][0]].file is not None
                self.assertEqual(bool(cards.search(sound_card(source).stem)), wsa)

    def test_the_amplifier_drivers_are_upstream(self):
        for patch in series():
            text = patch.read_text(errors="replace")
            for driver in AMPLIFIER_DRIVERS:
                self.assertNotIn(f"+++ b/{driver}", text, patch.name)


if __name__ == "__main__":
    unittest.main()

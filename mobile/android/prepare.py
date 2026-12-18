"""Populate ignored native sources and offline model. Requires Python 3.12+."""
import hashlib
from pathlib import Path
import shutil
import sys
import tarfile
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parent
VENDOR = ROOT / "vendor"
MODEL = ROOT / "app/src/main/assets/ggml-base-q5_1.bin"
VERSION = "1.8.3"
ARCHIVE = VENDOR / f"whisper.cpp-{VERSION}.tar.gz"
MODEL_SHA = "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898"
SOURCE_SHA = "870ba21409cdf66697dc4db15ebdb13bc67037d76c7cc63756c81471d8f1731a"
REVISION = "5359861c739e955e79d9a303bcbc70fb988958b1"


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def fetch(url, output, expected):
    if output.is_file() and digest(output) == expected:
        return
    print("Downloading", output.name, flush=True)
    temp = output.with_suffix(".part")
    try:
        with urllib.request.urlopen(url, timeout=120) as response, temp.open("wb") as stream:
            shutil.copyfileobj(response, stream)
        if digest(temp) != expected:
            raise ValueError(f"Checksum mismatch for {output.name}")
        temp.replace(output)
    finally:
        temp.unlink(missing_ok=True)


def main():
    if sys.version_info < (3, 12):
        sys.exit("Run with Python 3.12 or newer.")
    VENDOR.mkdir(exist_ok=True)
    fetch(f"https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/refs/tags/v{VERSION}",
          ARCHIVE, SOURCE_SHA)
    dest = VENDOR / "whisper.cpp"
    if dest.exists():
        if not (dest / ".source-sha256").is_file() or (dest / ".source-sha256").read_text() != SOURCE_SHA:
            sys.exit("Move the existing vendor/whisper.cpp aside and run prepare.py again.")
    else:
        with tempfile.TemporaryDirectory(dir=VENDOR) as folder:
            with tarfile.open(ARCHIVE, "r:gz") as src:
                src.extractall(folder, filter="data")
            child = Path(folder) / f"whisper.cpp-{VERSION}"
            (child / ".source-sha256").write_text(SOURCE_SHA)
            child.rename(dest)
    fetch(f"https://huggingface.co/ggerganov/whisper.cpp/resolve/{REVISION}/{MODEL.name}",
          MODEL, MODEL_SHA)
    print("Verified Whisper sources and Base multilingual model.")


if __name__ == "__main__":
    main()

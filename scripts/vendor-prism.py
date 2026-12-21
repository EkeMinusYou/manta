import base64
import hashlib
import json
from pathlib import Path
import sys
import tarfile

# https://registry.npmjs.org/prismjs/-/prismjs-1.30.0.tgz
VERSION = "1.30.0"
SHA512 = "DEvV2ZF2r2/63V+tK8hQvrR2ZGn10srHbXviTlcv7Kpzw8jWiNTqbVgjO3IY8RxrrOUF8VPMQQFysYYYv0YZxw=="
DEST = Path(__file__).resolve().parents[1] / "Sources/Manta/Syntax/Prism"

# Load optional integrations (markup, CSS, regex, YAML) before their consumers.
LANGUAGES = """
markup css scss less clike regex javascript typescript jsx tsx
swift c cpp objectivec csharp fsharp java kotlin scala groovy dart
go go-module rust zig python ruby php perl lua r elixir haskell
bash shell-session powershell batch makefile cmake docker nginx hcl
json json5 yaml toml ini properties markdown sql graphql protobuf
diff git ignore http latex mermaid
""".split()


def vendor(archive):
    if hashlib.sha512(archive.read_bytes()).digest() != base64.b64decode(SHA512):
        raise ValueError("Expected the published prismjs-" + VERSION + ".tgz archive")
    with tarfile.open(archive) as package:
        def read(path):
            return package.extractfile("package/" + path).read()

        metadata = json.loads(read("components.json"))["languages"]
        scripts = {"core": read("components/prism-core.min.js")}

        def include(name):
            if name in scripts:
                return
            required = metadata[name].get("require", [])
            for item in [required] if isinstance(required, str) else required:
                include(item)
            scripts[name] = read("components/prism-" + name + ".min.js")

        for language in LANGUAGES:
            include(language)
        parts = [f"/*! PrismJS {VERSION} | MIT | See LICENSE */\n".encode()]
        for name, script in scripts.items():
            parts.extend([f"/* {name} */\n".encode(), script.rstrip(), b";\n"])
        DEST.mkdir(parents=True, exist_ok=True)
        (DEST / "prism.min.js").write_bytes(b"".join(parts))
        (DEST / "LICENSE").write_bytes(read("LICENSE"))


if __name__ == "__main__":
    vendor(Path(sys.argv[1]))

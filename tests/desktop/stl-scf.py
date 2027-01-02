"""Optional offline cross-check of the synthetic desktop export, not a delivery certificate."""

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import xml.etree.ElementTree as ET

# IRT-Open-Source/scf, dc839a1d9178986a313f687eb8742bae53b41535.
CONVERTER = "25d1fa63fc7751e17b6bd4679547fbba9de1bbd7a8b5b67e3791ef2edcdc22dd"
SCHEMA = "ff9700f53e0f841b10ec1d52e292597b2b591e3573d4d043c5044f37b644f88c"
# New Python versions normalize the name before SCF's codec lookup. Use SCF's
# own decoder, registering only an alias in this isolated child interpreter.
RUN = """import codecs, runpy, sys
codecs.register(lambda name: codecs.lookup('iso6937') if name == 'iso_6937_2' else None)
sys.argv = sys.argv[1:]
runpy.run_path(sys.argv[0], run_name='__main__')"""


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check(root, export):
    converter = root / "modules/STL2STLXML/stl2stlxml.py"
    schema = root / "modules/STLXML-XSD/stlxml.xsd"
    for path, digest in [(converter, CONVERTER), (schema, SCHEMA)]:
        require(hashlib.sha256(path.read_bytes()).hexdigest() == digest, f"Unexpected {path.name}")
    data = export.read_bytes()
    xml = subprocess.run(
        [sys.executable, "-IBS", "-c", RUN, str(converter), "-s", ""],
        input=data, stdout=subprocess.PIPE, check=True, timeout=15,
    ).stdout
    subprocess.run(
        ["xmllint", "--nonet", "--noout", "--schema", str(schema), "-"],
        input=xml, check=True, timeout=15,
    )
    document = ET.fromstring(xml)
    blocks = document.findall("./BODY/TTICONTAINER/TTI")
    # XSD alone does not relate TNB to the number of records in the binary.
    require(len(data) == 1024 + 128 * len(blocks) and len(blocks) == 2, "TTI count")
    for key, value in {"TNB": "00002", "DSC": "1", "RN": "02", "CO": "FRA"}.items():
        require(document.findtext("./HEAD/GSI/" + key) == value, f"Unexpected {key}")
    for block, expected in zip(blocks, ["Café du matin.", "Au revoir."]):
        field = block.find("TF")
        require(field is not None, "Missing text field")
        text = (field.text or "") + "".join(
            (" " if node.tag == "space" else "") + (node.tail or "") for node in field
        )
        require(text == expected, "Unexpected SCF text")
    return {"blocks": len(blocks), "outputSha256": hashlib.sha256(data).hexdigest(),
            "xmlSha256": hashlib.sha256(xml).hexdigest()}


if __name__ == "__main__":
    print(json.dumps(check(Path(sys.argv[1]), Path(sys.argv[2]))))

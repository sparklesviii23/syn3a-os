from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path


def data_dir() -> Path:
    env = os.environ.get("SYN3A_DATA")
    if env:
        return Path(env)
    return Path(__file__).resolve().parents[2] / "data" / "processed"


@dataclass
class Bundle:
    model: dict
    genes: list[dict]
    pathways: list[dict]
    media: list[dict]
    meta: dict = field(default_factory=dict)

    @classmethod
    def load(cls, path: Path | None = None) -> "Bundle":
        d = path or data_dir()
        rd = lambda f: json.loads((d / f).read_text())
        return cls(rd("model.json"), rd("genes.json"), rd("pathways.json"), rd("media.json"), rd("meta.json"))

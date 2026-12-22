"""Salva PNG via CDP, sem executar o agente nem chamar APIs de modelos."""

import base64
import sys
from pathlib import Path

from jev_ultrafast.browser import Browser


def salvar_png(url: str, destino: str) -> None:
    navegador = Browser(url)
    try:
        captura = navegador.call("Page.captureScreenshot", format="png")
        Path(destino).write_bytes(base64.b64decode(captura["data"]))
    finally:
        navegador.close()


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Uso: python capturar-png.py URL DESTINO.png")
    salvar_png(sys.argv[1], sys.argv[2])

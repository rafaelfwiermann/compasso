"""Le a aba JA ABERTA (sem navegar, sem clicar): salva PNG e o texto visivel. So leitura, sem modelo.

Uso: python ler-aba.py <prefixo-url> <destino.png> <destino.txt>
"""

import base64
import sys
from pathlib import Path

from browser_harness.admin import ensure_daemon
from browser_harness.helpers import cdp
from jev_ultrafast.browser import Browser

from escolher_aba import escolher


def anexar(self, url):
    ensure_daemon()
    paginas = [t for t in cdp("Target.getTargets")["targetInfos"] if t["type"] == "page"]
    self.target = escolher(paginas, url)
    self.session = cdp("Target.attachToTarget", targetId=self.target, flatten=True)["sessionId"]
    self.after_input = None


def soltar(self):
    self.target = None  # nao fecha a aba do dono


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit("Uso: python ler-aba.py PREFIXO-URL DESTINO.png DESTINO.txt")
    Browser.__init__ = anexar
    Browser.close = soltar
    nav = Browser(sys.argv[1])
    try:
        png = nav.call("Page.captureScreenshot", format="png")
        Path(sys.argv[2]).write_bytes(base64.b64decode(png["data"]))
        txt = nav.call("Runtime.evaluate", expression="document.body.innerText", returnByValue=True)
        Path(sys.argv[3]).write_text(txt["result"]["value"], encoding="utf-8")
    finally:
        nav.close()

"""Escolhe a aba ja aberta para `ler` e `aba`: mesma origem (esquema, host, porta) e inicio do restante da URL.

Quais hosts podem ser pedidos e regra do browser-jev.ps1 (Test-Localhost); exigir a mesma origem a estende a aba.
"""

from urllib.parse import urlsplit, urlunsplit


def _partes(url):
    u = urlsplit(url)
    porta = u.port or {"http": 80, "https": 443}.get(u.scheme)
    return (u.scheme, u.hostname, porta), urlunsplit(("", "", u.path or "/", u.query, u.fragment))


def escolher(paginas, pedido):
    """targetId da primeira pagina que casa com a URL pedida; encerra com erro se nenhuma casar."""
    origem, inicio = _partes(pedido)
    for pagina in paginas:
        origem_da_aba, resto = _partes(pagina["url"])
        if origem_da_aba == origem and resto.startswith(inicio):
            return pagina["targetId"]
    raise SystemExit(f"Nenhuma aba aberta com URL iniciando em {pedido}")

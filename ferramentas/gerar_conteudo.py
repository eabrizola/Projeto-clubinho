# -*- coding: utf-8 -*-
"""
Cultura Castro - Gerador de conteúdo do site
=============================================

Lê os arquivos simples da pasta  conteudo/  e gera tudo o que o site usa:

    conteudo/jornalzinho/*.txt (+ foto)   ->  data/noticias.json   + assets/noticias/
    conteudo/eventos/*.txt                ->  data/eventos.json
    conteudo/galeria/<pasta do evento>/   ->  data/galeria.json    + assets/galeria/
    conteudo/clubinho/<pasta da revista>/ ->  data/sapolandia.json + assets/clubinho/

Não é preciso editar nada aqui: veja  conteudo/COMO USAR.txt.
Rodar:  dois cliques em  "conteudo/GERAR PASSATEMPOS.bat"  (só gera e confere)
        ou em  "ATUALIZAR O SITE.bat"  (gera e publica)  (ou: python ferramentas/gerar_conteudo.py)

Regras de segurança:
  - se a pasta de uma seção não existir, o JSON daquela seção NÃO é alterado;
  - um item com problema é pulado e explicado no relatório; os outros seguem;
  - as pastas assets/noticias, assets/galeria e assets/clubinho são do gerador:
    arquivos que não vêm mais de conteudo/ são apagados de lá.
"""
import datetime
import hashlib
import io
import json
import re
import site
import subprocess
import sys
import unicodedata
import urllib.parse
import warnings
from pathlib import Path

warnings.filterwarnings('ignore')

RAIZ = Path(__file__).resolve().parent.parent
CONTEUDO = RAIZ / 'conteudo'
DATA = RAIZ / 'data'
ASSETS = RAIZ / 'assets'

EXT_IMAGEM = {'.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff'}
LADO_FOTO = 1600        # fotos de notícia e galeria (px no lado maior)
LADO_PAGINA = 1500      # páginas e quadros de revistinha
LADO_COLORIR = 2400     # folha para colorir (boa para imprimir)
FUSO = 'America/Sao_Paulo'

# Pastas que o gerador controla (arquivos antigos que sobrarem são apagados)
PASTAS_GERADAS = [ASSETS / 'noticias', ASSETS / 'galeria', ASSETS / 'clubinho']

problemas = []          # itens pulados (precisam de correção)
avisos = []             # funcionou, mas vale melhorar (ex.: foto sem descrição)
arquivos_gerados = set()


# ----------------------------------------------------------------------------
# Ferramentas de imagem e PDF (instaladas sozinhas na primeira vez)
# ----------------------------------------------------------------------------
def instalar(pacote):
    subprocess.check_call([sys.executable, '-m', 'pip', 'install', '--user', '--quiet',
                           '--disable-pip-version-check', pacote])
    site.addsitedir(site.getusersitepackages())


def garantir_dependencias():
    """A ferramenta de imagens (Pillow) é usada sempre; a de PDF só quando precisa (veja ferramenta_pdf)."""
    try:
        from PIL import Image  # noqa: F401
    except ImportError:
        print('Instalando a ferramenta de imagens (só na primeira vez)...')
        instalar('pillow')


_pymupdf = None


def ferramenta_pdf():
    """
    Carrega a ferramenta de PDF (pymupdf) só quando um PDF novo ou alterado
    precisa ser lido. Alguns computadores bloqueiam essa ferramenta (política de
    segurança do Windows); nesse caso o resto do site continua sendo atualizado.
    """
    global _pymupdf
    if _pymupdf is None:
        try:
            import pymupdf
        except ImportError:
            try:
                print('Instalando a ferramenta de PDF (só na primeira vez)...')
                instalar('pymupdf')
                import pymupdf
            except Exception:
                raise RuntimeError('este computador não conseguiu abrir a ferramenta de PDF (pode ser bloqueio '
                                   'de segurança do Windows). Use outro computador para este PDF, ou coloque as '
                                   'páginas como imagens (pagina-01.png, pagina-02.png...) no lugar do PDF')
        _pymupdf = pymupdf
    return _pymupdf


garantir_dependencias()
from PIL import Image, ImageChops, ImageFilter, ImageOps, ImageStat  # noqa: E402


# ----------------------------------------------------------------------------
# Utilitários
# ----------------------------------------------------------------------------
def sem_acentos(texto):
    return ''.join(c for c in unicodedata.normalize('NFD', texto) if unicodedata.category(c) != 'Mn')


def slug(texto):
    """'Visita ao Museu!' -> 'visita-ao-museu' (nomes de arquivo seguros para a web)."""
    texto = sem_acentos(str(texto)).lower()
    return re.sub(r'[^a-z0-9]+', '-', texto).strip('-') or 'item'


def chave(texto):
    """Nome de campo normalizado: 'Descrição da imagem' -> 'descricao da imagem'."""
    return re.sub(r'\s+', ' ', sem_acentos(texto).strip().lower())


def ler_texto(caminho):
    """Lê .txt salvo no Bloco de Notas (UTF-8, com ou sem BOM, ou ANSI)."""
    dados = caminho.read_bytes()
    for codificacao in ('utf-8-sig', 'cp1252', 'latin-1'):
        try:
            texto = dados.decode(codificacao)
            break
        except UnicodeDecodeError:
            continue
    return texto.replace('\r\n', '\n').replace('\r', '\n')


def ignorado(caminho):
    """Arquivos de instrução/modelo começam com '_' ou se chamam LEIA-ME / COMO USAR."""
    nome = caminho.name.lower()
    return nome.startswith(('_', '.', '~')) or nome.startswith(('leia-me', 'leiame', 'como usar', 'relatorio'))


def separar_cabecalho(texto):
    """
    Cabeçalho = linhas 'Campo: valor' no topo, até a primeira linha em branco.
    O resto é o corpo do texto.
    """
    linhas = texto.split('\n')
    campos, i = {}, 0
    while i < len(linhas) and not linhas[i].strip():
        i += 1
    while i < len(linhas) and linhas[i].strip():
        m = re.match(r'^\s*([^:]{1,40}):\s*(.*)$', linhas[i])
        if not m:
            break
        campos[chave(m.group(1))] = m.group(2).strip()
        i += 1
    return campos, '\n'.join(linhas[i:]).strip()


def paragrafos(corpo):
    """Parágrafos separados por linha em branco; quebras simples viram espaço."""
    return [' '.join(l.strip() for l in p.split('\n') if l.strip())
            for p in re.split(r'\n\s*\n', corpo) if p.strip()]


CHAVES_BLOCO = {'legenda', 'descricao', 'descricao da imagem', 'credito', 'texto', 'fala', 'evento', 'data'}


def ler_blocos(caminho):
    """
    Blocos no formato:
        [nome]
        Legenda: ...
        Descrição: ...
        Texto:
        Seo Jonas: fala...
    Tudo depois de 'Texto:' (até o próximo [bloco]) pertence ao texto.
    """
    if not caminho.exists():
        return []
    blocos, atual, multilinha, ultima = [], None, None, None
    for linha in ler_texto(caminho).split('\n'):
        m = re.match(r'^\s*\[(.+?)\]\s*$', linha)
        if m:
            atual = {'_nome': m.group(1).strip()}
            blocos.append(atual)
            multilinha = ultima = None
            continue
        if atual is None:
            continue
        if multilinha:
            atual[multilinha] += '\n' + linha
            continue
        m = re.match(r'^\s*([^:]{1,30}):\s*(.*)$', linha)
        if m and chave(m.group(1)) in CHAVES_BLOCO:
            k = chave(m.group(1))
            k = {'fala': 'texto', 'descricao da imagem': 'descricao'}.get(k, k)
            atual[k] = m.group(2).strip()
            ultima = k
            if k == 'texto':
                multilinha = k
        elif linha.strip() and ultima:
            atual[ultima] += ' ' + linha.strip()      # continuação de uma descrição longa
    for b in blocos:
        for k, v in list(b.items()):
            if k == 'texto':
                b[k] = '\n'.join(l.strip() for l in v.split('\n') if l.strip())
            elif isinstance(v, str):
                b[k] = v.strip()
    return blocos


def ler_data(valor):
    valor = (valor or '').strip()
    for formato in ('%d/%m/%Y', '%d/%m/%y', '%Y-%m-%d', '%d-%m-%Y', '%d.%m.%Y'):
        try:
            return datetime.datetime.strptime(valor, formato).date()
        except ValueError:
            pass
    return None


def ler_hora(valor):
    """'10:00', '10h', '10h30', '9' -> (10, 0)."""
    m = re.match(r'^\s*(\d{1,2})\s*(?:[:hH]\s*(\d{2})?)?\s*$', valor or '')
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2) or 0)
    return (h, mi) if h < 24 and mi < 60 else None


def sim(valor):
    return chave(valor or '') in ('sim', 's', 'yes', 'x', 'verdadeiro')


def endereco(arquivo):
    """Caminho relativo para o site + ?v=impressão digital (atualiza o cache do celular)."""
    impressao = hashlib.md5(arquivo.read_bytes()).hexdigest()[:8]
    return './' + arquivo.relative_to(RAIZ).as_posix() + '?v=' + impressao


def atualizado(destino, *origens):
    return destino.exists() and all(destino.stat().st_mtime >= o.stat().st_mtime for o in origens)


def converter_imagem(origem, destino, lado_max, qualidade=82):
    """Converte qualquer imagem para .webp leve (gira pelo EXIF e reduz o tamanho)."""
    destino.parent.mkdir(parents=True, exist_ok=True)
    if not atualizado(destino, origem):
        with Image.open(origem) as img:
            img = ImageOps.exif_transpose(img)
            img = img.convert('RGBA' if img.mode in ('RGBA', 'LA', 'P') else 'RGB')
            img.thumbnail((lado_max, lado_max))
            img.save(destino, 'WEBP', quality=qualidade, method=6)
    arquivos_gerados.add(destino.resolve())
    return endereco(destino)


def achar_imagem(pasta, nome_base):
    for arquivo in pasta.iterdir():
        if arquivo.is_file() and arquivo.suffix.lower() in EXT_IMAGEM and arquivo.stem.lower() == nome_base.lower():
            return arquivo
    return None


def tamanho_legivel(caminho):
    mb = caminho.stat().st_size / 1e6
    return (f'{mb:.1f} MB' if mb >= 1 else f'{caminho.stat().st_size / 1e3:.0f} KB').replace('.', ',')


def gravar_json(nome, dados):
    """Só regrava se mudou (evita mudanças vazias no Git)."""
    caminho = DATA / nome
    novo = json.dumps(dados, ensure_ascii=False, indent=2) + '\n'
    if caminho.exists() and caminho.read_text(encoding='utf-8') == novo:
        return False
    caminho.write_text(novo, encoding='utf-8')
    return True


# ----------------------------------------------------------------------------
# Jornalzinho
# ----------------------------------------------------------------------------
def gerar_noticias():
    pasta = CONTEUDO / 'jornalzinho'
    itens = []
    for txt in sorted(pasta.glob('*.txt')):
        if ignorado(txt):
            continue
        campos, corpo = separar_cabecalho(ler_texto(txt))
        titulo, data = campos.get('titulo'), ler_data(campos.get('data'))
        if not titulo:
            problemas.append(f'Jornalzinho › {txt.name}: falta a linha "Título:".')
            continue
        if not data:
            problemas.append(f'Jornalzinho › {txt.name}: data inválida ("{campos.get("data", "")}"). Use 27/11/2026.')
            continue
        partes = paragrafos(corpo)
        resumo = campos.get('resumo') or (partes[0][:220] if partes else '')
        item = {
            'id': slug(txt.stem),
            'titulo': titulo,
            'data': data.isoformat(),
            'categoria': campos.get('categoria', ''),
            'resumo': resumo,
            'conteudo': '\n\n'.join(partes) or resumo,
        }
        foto = achar_imagem(pasta, txt.stem)
        if foto:
            item['imagem'] = converter_imagem(foto, ASSETS / 'noticias' / (slug(txt.stem) + '.webp'), LADO_FOTO)
            item['alt'] = campos.get('descricao da imagem') or campos.get('descricao') or ''
            if not item['alt']:
                avisos.append(f'Jornalzinho › {txt.name}: a foto não tem "Descrição da imagem:" (importante para quem usa leitor de tela).')
        itens.append(item)
    itens.sort(key=lambda n: n['data'], reverse=True)
    return itens


# ----------------------------------------------------------------------------
# Eventos
# ----------------------------------------------------------------------------
def link_google_agenda(titulo, inicio, fim, descricao, local, ultimo_dia=None):
    parametros = {
        'action': 'TEMPLATE',
        'text': titulo,
        'dates': inicio.strftime('%Y%m%dT%H%M%S') + '/' + fim.strftime('%Y%m%dT%H%M%S'),
        'ctz': FUSO,
        'details': descricao[:400],
        'location': local,
    }
    if ultimo_dia:
        # Evento de vários dias: repete todo dia, no mesmo horário, até o último dia
        parametros['recur'] = 'RRULE:FREQ=DAILY;UNTIL=' + ultimo_dia.strftime('%Y%m%d') + 'T235959'
    return 'https://calendar.google.com/calendar/render?' + urllib.parse.urlencode(parametros, quote_via=urllib.parse.quote, safe='/')


def gerar_eventos():
    pasta = CONTEUDO / 'eventos'
    itens = []
    for txt in sorted(pasta.glob('*.txt')):
        if ignorado(txt):
            continue
        campos, corpo = separar_cabecalho(ler_texto(txt))
        titulo, data = campos.get('titulo'), ler_data(campos.get('data'))
        hora = ler_hora(campos.get('hora') or campos.get('horario') or campos.get('inicio'))
        local = campos.get('local', '')
        if not titulo or not data or not hora:
            faltando = [n for n, v in (('Título', titulo), ('Data', data), ('Hora', hora)) if not v]
            problemas.append(f'Eventos › {txt.name}: confira {", ".join(faltando)} (ex.: "Data: 05/12/2026" e "Hora: 19:30").')
            continue
        inicio = datetime.datetime.combine(data, datetime.time(*hora))
        termino = ler_hora(campos.get('termino') or campos.get('fim'))
        fim = datetime.datetime.combine(data, datetime.time(*termino)) if termino else inicio + datetime.timedelta(hours=2)
        if fim <= inicio:
            fim = inicio + datetime.timedelta(hours=2)
        # Opcional: "Data final: 23/12/2026" para eventos de vários dias (ex.: atrações de Natal)
        texto_fim = campos.get('data final') or campos.get('data de termino') or campos.get('ate')
        ultimo_dia = ler_data(texto_fim)
        if texto_fim and not ultimo_dia:
            problemas.append(f'Eventos › {txt.name}: confira "Data final" (ex.: "Data final: 23/12/2026").')
            continue
        if ultimo_dia and ultimo_dia <= data:
            ultimo_dia = None
        descricao = ' '.join(paragrafos(corpo))
        item = {
            'id': slug(txt.stem),
            'titulo': titulo,
            'dataInicio': data.isoformat(),
            'horaInicio': f'{hora[0]:02d}:{hora[1]:02d}',
            'local': local,
            'descricao': descricao,
            'categoria': campos.get('categoria', ''),
            'linkAgenda': link_google_agenda(titulo, inicio, fim, descricao, local, ultimo_dia),
        }
        if termino and fim == datetime.datetime.combine(data, datetime.time(*termino)):
            item['horaFim'] = f'{termino[0]:02d}:{termino[1]:02d}'
        if ultimo_dia:
            item['dataFim'] = ultimo_dia.isoformat()
        if campos.get('gratuito'):
            item['gratuito'] = sim(campos['gratuito'])
        if campos.get('classificacao'):
            item['classificacao'] = campos['classificacao']
        if not local:
            avisos.append(f'Eventos › {txt.name}: sem "Local:".')
        itens.append(item)
    itens.sort(key=lambda e: (e['dataInicio'], e['horaInicio']))
    return itens


# ----------------------------------------------------------------------------
# Galeria
# ----------------------------------------------------------------------------
def gerar_galeria():
    raiz = CONTEUDO / 'galeria'
    itens = []
    for pasta in sorted(p for p in raiz.iterdir() if p.is_dir() and not ignorado(p)):
        # Nome da pasta: "2026-10-15 Nome do evento" ou "15-10-2026 Nome do evento"
        m = re.match(r'^(\d{4}-\d{2}-\d{2}|\d{2}[-.]\d{2}[-.]\d{4})\s*[-–]?\s*(.+)$', pasta.name)
        data = ler_data(m.group(1).replace('.', '-')) if m else None
        evento = (m.group(2) if m else pasta.name).strip()
        blocos = {Path(b['_nome']).stem.lower(): b for b in ler_blocos(pasta / 'legendas.txt')}
        if not data:
            datas = [ler_data(b.get('data')) for b in blocos.values() if b.get('data')]
            data = next((d for d in datas if d), None)
        if not data:
            problemas.append(f'Galeria › pasta "{pasta.name}": comece o nome da pasta com a data, ex.: "2026-10-15 {evento}".')
            continue

        fotos = sorted(f for f in pasta.iterdir() if f.is_file() and f.suffix.lower() in EXT_IMAGEM and not ignorado(f))
        nomes = [f.stem.lower() for f in fotos]
        # Fotos descritas no legendas.txt mas ainda não colocadas na pasta também entram
        # (o site mostra "foto não disponível" até o arquivo chegar)
        ordem = nomes + [n for n in blocos if n not in nomes]
        for nome in ordem:
            foto = next((f for f in fotos if f.stem.lower() == nome), None)
            bloco = blocos.get(nome, {})
            item = {
                'id': slug(pasta.name) + '-' + slug(nome),
                'evento': bloco.get('evento') or evento,
                'data': data.isoformat(),
                'legenda': bloco.get('legenda', ''),
                'imagem': converter_imagem(foto, ASSETS / 'galeria' / slug(pasta.name) / (slug(nome) + '.webp'), LADO_FOTO) if foto else '',
                'alt': bloco.get('descricao', ''),
            }
            if bloco.get('credito'):
                item['credito'] = bloco['credito']
            if not foto:
                avisos.append(f'Galeria › "{pasta.name}": a foto "{bloco.get("_nome", nome)}" está no legendas.txt mas o arquivo não está na pasta.')
            if not item['alt']:
                avisos.append(f'Galeria › "{pasta.name}" › {nome}: sem "Descrição:" (o site usa a legenda no lugar).')
            itens.append(item)
    itens.sort(key=lambda f: f['data'], reverse=True)
    return itens


# ----------------------------------------------------------------------------
# Clubinho (revistinhas em PDF ou imagens, e tirinhas)
# ----------------------------------------------------------------------------
def numero_do_bloco(nome):
    m = re.search(r'\d+', nome)
    return int(m.group()) if m else None


def rascunho_textos_pdf(documento, destino, unidade):
    """Cria um textos.txt inicial com o texto extraído do PDF, para a pessoa revisar."""
    linhas = ['# Revise este arquivo: descreva cada página e confira o texto dos balões.',
              '# Depois de "Texto:", escreva uma fala por linha, ex.: "Seo Jonas: Olá!"', '']
    for i, pagina in enumerate(documento, start=1):
        texto = [b[4].replace('\n', ' ').strip() for b in pagina.get_text('blocks', sort=True) if b[4].strip()]
        texto = [t for t in texto if len(t) > 2 and not t.isdigit()]
        linhas += [f'[{unidade} {i}]', 'Descrição: ', 'Texto:'] + texto + ['']
    destino.write_text('\n'.join(linhas), encoding='utf-8')


def tipo_do_jogo(nome_bloco):
    """Nome do bloco [..] do passatempos.txt -> tipo de jogo do site (ou None)."""
    nome = chave(nome_bloco)
    if 'quem' in nome:
        return 'quem-disse'
    if 'linha' in nome and 'tempo' in nome:
        return 'linha-do-tempo'
    if 'ordem' in nome or 'sequenc' in nome:
        return 'ordem'
    if 'embaralh' in nome:
        return 'embaralhada'
    if 'memoria' in nome:
        return 'memoria'
    if 'labirint' in nome:
        return 'labirinto'
    if 'quebra' in nome:
        return 'quebra-cabeca'
    if 'colorir' in nome or 'pint' in nome:
        return 'colorir'
    if 'caca' in nome:
        return 'caca-palavras'
    if 'cruzad' in nome:
        return 'cruzadas'
    if 'sudoku' in nome:
        return 'sudoku'
    if 'erro' in nome or 'diferenc' in nome:
        return 'sete-erros'
    return None


def ler_passatempos(caminho, nome_pasta, total_quadros, tem_figuras_prontas=False, contexto=None):
    """
    passatempos.txt, um bloco por jogo (veja o "_PASSATEMPOS - como usar.txt"
    em cada pasta de história). Linhas começando com # são ignoradas.
    contexto: falas, personagens, imagens dos quadros, folha para colorir e
    figuras da pasta "jogo da memoria" da história.
    """
    if not caminho.exists():
        return []
    contexto = contexto or {}
    blocos, atual = [], None
    for linha in ler_texto(caminho).split('\n'):
        if linha.strip().startswith('#'):
            continue
        m = re.match(r'^\s*\[(.+?)\]\s*$', linha)
        if m:
            atual = {'nome': m.group(1).strip(), 'linhas': []}
            blocos.append(atual)
        elif atual is not None and linha.strip():
            atual['linhas'].append(linha.strip())

    jogos = []
    for bloco in blocos:
        tipo = tipo_do_jogo(bloco['nome'])
        onde = f'Clubinho › "{nome_pasta}" › passatempos.txt › [{bloco["nome"]}]'
        if not tipo:
            problemas.append(f'{onde}: tipo de jogo desconhecido. Veja os nomes dos 12 jogos no "_PASSATEMPOS - como usar.txt".')
            continue
        campos, pistas, ultimo = {}, [], None
        for linha in bloco['linhas']:
            if tipo in ('cruzadas', 'embaralhada', 'linha-do-tempo') and '=' in linha:
                resposta, dica = (p.strip() for p in linha.split('=', 1))
                if resposta and dica:
                    pistas.append({'resposta': resposta if tipo == 'linha-do-tempo' else resposta.upper(), 'dica': dica})
                continue
            m = re.match(r'^([^:]{1,30}):\s*(.*)$', linha)
            if m:
                ultimo = chave(m.group(1))
                campos[ultimo] = m.group(2).strip()
            elif ultimo == 'palavras':
                campos['palavras'] += ', ' + linha      # lista de palavras em várias linhas
        # "Usar: não" deixa o jogo de fora; "Usar: 1" (2, 3...) escolhe e define a ordem.
        # Arquivo antigo, sem "Usar:", vale como antes: todos os blocos entram, na ordem do arquivo.
        if 'usar' in campos:
            numero_usar = re.sub(r'\D', '', campos['usar'])
            if numero_usar:
                ordem_no_site = int(numero_usar)
            elif sim(campos['usar']):
                ordem_no_site = 100 + blocos.index(bloco)
            else:
                continue
        else:
            ordem_no_site = 100 + blocos.index(bloco)
        jogo = {'tipo': tipo, '_ordem': ordem_no_site}
        if campos.get('titulo'):
            jogo['titulo'] = campos['titulo']
        numero = re.sub(r'\D', '', campos.get('pagina') or campos.get('quadro') or campos.get('imagem') or '')

        if tipo == 'caca-palavras':
            palavras = [p.strip().upper() for p in re.split(r'[,;]', campos.get('palavras', '')) if p.strip()]
            longas = [p for p in palavras if len(re.sub(r'[^A-Z]', '', sem_acentos(p))) > 14]
            if len(palavras) < 3 or longas:
                problemas.append(f'{onde}: escreva de 3 a 12 palavras de até 14 letras em "Palavras:".'
                                 + (f' Muito longas: {", ".join(longas)}.' if longas else ''))
                continue
            jogo['palavras'] = palavras
        elif tipo == 'cruzadas':
            if len(pistas) < 3:
                problemas.append(f'{onde}: escreva pelo menos 3 linhas no formato "RESPOSTA = dica".')
                continue
            jogo['pistas'] = pistas
        elif tipo == 'embaralhada':
            boas = [p for p in pistas if 3 <= len(letras_da_palavra(p['resposta'])) <= 12]
            if len(boas) < 3:
                problemas.append(f'{onde}: escreva pelo menos 3 linhas "PALAVRA = dica" (palavras de 3 a 12 letras).')
                continue
            jogo['pistas'] = boas
        elif tipo == 'linha-do-tempo':
            if len(pistas) < 3:
                problemas.append(f'{onde}: escreva pelo menos 3 linhas "ANO = o que aconteceu" (ex.: 1977 = Inauguração do Museu do Tropeiro).')
                continue
            anos = [re.sub(r'\D', '', p['resposta']) for p in pistas]
            if all(anos):                           # ordena pelos anos; senão, vale a ordem escrita
                pistas = [p for _, p in sorted(zip((int(a) for a in anos), pistas), key=lambda par: par[0])]
            jogo['fatos'] = [{'ano': p['resposta'], 'fato': p['dica']} for p in pistas]
        elif tipo == 'sudoku':
            jogo['tamanho'] = 6 if campos.get('tamanho', '').strip() == '6' else 4
        elif tipo == 'quem-disse':
            falas = contexto.get('falas', [])
            if len(falas) < 2:
                problemas.append(f'{onde}: o textos.txt precisa de pelo menos 2 falas com o nome de quem fala (ex.: "Cris: Olá!").')
                continue
            jogo['perguntas'] = [{'quem': q, 'fala': f} for q, f in falas]
            jogo['nomes'] = list(dict.fromkeys(contexto.get('personagens', []) + [q for q, _ in falas]))
            quantas = re.sub(r'\D', '', campos.get('quantas') or campos.get('perguntas') or '')
            if quantas:
                jogo['quantas'] = int(quantas)
        elif tipo == 'ordem':
            if total_quadros < 3:
                problemas.append(f'{onde}: a história precisa de pelo menos 3 quadros ou páginas.')
                continue
        elif tipo == 'memoria':
            pares = re.sub(r'\D', '', campos.get('pares', ''))
            if pares:
                jogo['pares'] = int(pares)
            if len(contexto.get('memoria', [])) >= 2:
                jogo['figuras'] = contexto['memoria']
        elif tipo == 'labirinto':
            tamanho = re.sub(r'\D', '', campos.get('tamanho', ''))
            if tamanho:
                jogo['tamanho'] = int(tamanho)
            if campos.get('personagem'):
                jogo['personagem'] = campos['personagem']
            if campos.get('chegada'):
                jogo['chegada'] = campos['chegada']
        elif tipo == 'quebra-cabeca':
            imagens = contexto.get('imagens', [])
            if numero and 1 <= int(numero) <= len(imagens) and imagens[int(numero) - 1]:
                jogo['imagem'] = imagens[int(numero) - 1]
            elif not numero and any(imagens):
                jogo['imagem'] = next(i for i in imagens if i)
            elif contexto.get('colorir') and (not numero or chave(campos.get('imagem', '')) == 'colorir'):
                jogo['imagem'] = contexto['colorir']
            else:
                problemas.append(f'{onde}: o quebra-cabeça precisa de uma imagem: um quadro/página com desenho '
                                 '(ex.: "Quadro: 2") ou a folha para colorir.')
                continue
            jogo['tamanho'] = 4 if campos.get('tamanho', '').strip() == '4' else 3
        elif tipo == 'colorir':
            if not contexto.get('colorir'):
                problemas.append(f'{onde}: coloque a folha para colorir (colorir.jpg ou colorir.png) na pasta da história.')
                continue
        else:   # 7 erros
            if tem_figuras_prontas:
                jogos.append(jogo)     # as figuras da pasta "7 erros" entram no lugar
                continue
            if not numero or not 1 <= int(numero) <= total_quadros:
                problemas.append(f'{onde}: diga qual página ou quadro usar, de 1 a {total_quadros} (ex.: "Página: 2"), '
                                 'ou coloque as imagens na pasta "7 erros".')
                continue
            jogo['quadro'] = int(numero)
        jogos.append(jogo)
    jogos.sort(key=lambda j: j['_ordem'])           # "Usar: 1" primeiro, depois 2, 3, 4
    for jogo in jogos:
        del jogo['_ordem']
    return jogos


def arquivo_com_escolha(caminho):
    """True se o passatempos.txt usa as linhas "Usar:" (o novo jeito de escolher os jogos)."""
    return caminho.exists() and bool(re.search(r'^\s*usar\s*:', ler_texto(caminho), re.IGNORECASE | re.MULTILINE))


def custo_encaixe(pa, pb, escala, dx, dy, margem):
    """Diferença média entre a figura pa e a pb ampliada/deslocada (quanto menor, melhor o encaixe)."""
    w, h = pa.size
    tb = pb.transform((w, h), Image.AFFINE, (escala, 0, dx, 0, escala, dy), resample=Image.BILINEAR)
    caixa = (margem, margem, w - margem, h - margem)
    return ImageStat.Stat(ImageChops.difference(pa.crop(caixa), tb.crop(caixa))).mean[0]


def encaixar(a, b):
    """
    Programas de desenho às vezes salvam a cópia um pouco maior ou deslocada
    (aí TODOS os contornos parecem diferentes). Procura a escala e o
    deslocamento que põem a figura b exatamente em cima de a.
    Devolve (b encaixada, com o tamanho de a; descrição do ajuste ou '').
    """
    if b.size != a.size:
        b = b.resize(a.size, Image.LANCZOS)
    W, H = a.size
    ga, gb = a.convert('L'), b.convert('L')

    def reduzir(img, largura):
        return img.resize((largura, max(1, round(largura * H / W))), Image.BILINEAR)

    # 1) busca grossa numa miniatura: escala de 94% a 106%, deslocamento de até 6% da largura
    l1 = 160
    a1, b1 = reduzir(ga, l1), reduzir(gb, l1)
    melhor = (custo_encaixe(a1, b1, 1.0, 0, 0, 6), 1.0, 0, 0)
    for escala in [x / 1000 for x in range(940, 1061, 10)]:
        for dx in range(-10, 11):
            for dy in range(-10, 11):
                c = custo_encaixe(a1, b1, escala, dx, dy, 6)
                if c < melhor[0]:
                    melhor = (c, escala, dx, dy)
    # 2) refino numa versão média, com passos cada vez menores
    l2 = 600
    a2, b2 = reduzir(ga, l2), reduzir(gb, l2)
    _, escala, dx, dy = melhor
    dx, dy = dx * l2 / l1, dy * l2 / l1
    for passo_escala, passo_desloc in ((0.004, 2.0), (0.002, 1.0), (0.001, 0.5)):
        melhor = (custo_encaixe(a2, b2, escala, dx, dy, 20), escala, dx, dy)
        for es in (-2, -1, 0, 1, 2):
            for ex in (-2, -1, 0, 1, 2):
                for ey in (-2, -1, 0, 1, 2):
                    tentativa = (escala + es * passo_escala, dx + ex * passo_desloc, dy + ey * passo_desloc)
                    c = custo_encaixe(a2, b2, *tentativa, 20)
                    if c < melhor[0]:
                        melhor = (c, *tentativa)
        _, escala, dx, dy = melhor
    dx, dy = dx * W / l2, dy * W / l2
    if abs(escala - 1) < 0.002 and abs(dx) < 1.5 and abs(dy) < 1.5:
        return b, ''
    ajustada = b.transform((W, H), Image.AFFINE, (escala, 0, dx, 0, escala, dy),
                           resample=Image.BICUBIC, fillcolor=(255, 255, 255))
    return ajustada, f'a imagem com as diferenças estava {abs(1 / escala - 1) * 100:.1f}% ' \
                     f'{"maior" if escala < 1 else "menor"} e deslocada; encaixei as duas automaticamente'


def regioes_brancas(mascara):
    """Manchas brancas ligadas entre si: [(x0, y0, x1, y1, pixels)]."""
    largura, altura = mascara.size
    px = mascara.load()
    visto = bytearray(largura * altura)
    regioes = []
    for y0 in range(altura):
        for x0 in range(largura):
            if visto[y0 * largura + x0] or not px[x0, y0]:
                continue
            pilha = [(x0, y0)]
            visto[y0 * largura + x0] = 1
            minx = maxx = x0
            miny = maxy = y0
            n = 0
            while pilha:
                x, y = pilha.pop()
                n += 1
                minx, maxx, miny, maxy = min(minx, x), max(maxx, x), min(miny, y), max(maxy, y)
                for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                    if 0 <= nx < largura and 0 <= ny < altura and not visto[ny * largura + nx] and px[nx, ny]:
                        visto[ny * largura + nx] = 1
                        pilha.append((nx, ny))
            regioes.append((minx, miny, maxx, maxy, n))
    return regioes


def achar_diferencas(a, b):
    """
    Compara a figura original (a) com a modificada (b, já encaixada) e devolve
    onde estão as diferenças: [{'x', 'y', 'r'}], frações da largura (x, r) e da
    altura (y). Ignora o "chiado" do JPEG, os traços finos que sobram do encaixe
    e a moldura; mudanças coladas uma na outra são separadas quando possível.
    """
    largura = 400
    altura = max(1, round(largura * a.height / a.width))
    pa = a.resize((largura, altura), Image.LANCZOS)
    pb = b.resize((largura, altura), Image.LANCZOS)
    canais = ImageChops.difference(pa, pb).split()
    dif = ImageChops.lighter(ImageChops.lighter(canais[0], canais[1]), canais[2])
    dif = dif.filter(ImageFilter.GaussianBlur(1.2))
    mascara = dif.point(lambda v: 255 if v > 40 else 0)
    borda = round(largura * 0.04)                            # moldura da figura fica de fora
    for caixa in ((0, 0, largura, borda), (0, altura - borda, largura, altura),
                  (0, 0, borda, altura), (largura - borda, 0, largura, altura)):
        mascara.paste(0, caixa)
    mascara = mascara.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(3))   # tira traços finos
    juntas = mascara.filter(ImageFilter.MaxFilter(5))        # junta pedaços da mesma mudança

    caixas = []
    for x0, y0, x1, y1, n in regioes_brancas(juntas):
        if n < 55:                                           # pontinho solto: sujeira
            continue
        partes = None
        if max(x1 - x0, y1 - y0) / 2 / largura > 0.08:
            # Região grande: podem ser duas mudanças encostadas (ex.: um chapéu ao lado
            # de uma árvore). Afina as ligações até ver se ela se divide em partes grandes.
            recorte = mascara.crop((x0, y0, x1 + 1, y1 + 1))
            for k in (5, 7, 9, 11, 13):
                pedacos = [r for r in regioes_brancas(recorte.filter(ImageFilter.MinFilter(k))) if r[4] >= 100]
                if len(pedacos) >= 2:
                    partes = [(x0 + p[0] - k // 2, y0 + p[1] - k // 2, x0 + p[2] + k // 2, y0 + p[3] + k // 2)
                              for p in pedacos]
                    break
        caixas.extend(partes or [(x0, y0, x1, y1)])

    diferencas = []
    for x0, y0, x1, y1 in caixas:
        raio = max(x1 - x0, y1 - y0) / 2 + 3
        diferencas.append({
            'x': round((x0 + x1) / 2 / largura, 4),
            'y': round((y0 + y1) / 2 / altura, 4),
            'r': round(min(0.2, max(0.035, raio / largura)), 4),
        })
    return sorted(diferencas, key=lambda d: (round(d['y'] * 5), d['x']))


def salvar_webp(img, destino, lado_max, qualidade):
    """
    Grava uma imagem já aberta como .webp, sempre (são só 2 por história).
    Assim, trocar as imagens da pasta por arquivos com data mais antiga também
    funciona; se nada mudou, o arquivo sai idêntico e o Git não vê mudança.
    """
    destino.parent.mkdir(parents=True, exist_ok=True)
    copia = img.copy()
    copia.thumbnail((lado_max, lado_max))
    copia.save(destino, 'WEBP', quality=qualidade, method=6)
    arquivos_gerados.add(destino.resolve())
    return endereco(destino)


MAXIMO_AUTOMATICO = 10      # mais que isso: a imagem foi redesenhada inteira (ruído), não dá para confiar


def ler_marcacoes(caminho):
    """
    diferencas.txt (feito pelo "MARCAR DIFERENÇAS (7 erros).html", ou à mão):
    uma diferença por linha, "horizontal %, vertical %, tamanho %", ex.: 22.5, 81.3, 7
    Linhas começando com # são comentários. Devolve a lista ou None se não houver arquivo.
    """
    if not caminho.exists():
        return None
    marcas = []
    for linha in ler_texto(caminho).split('\n'):
        linha = linha.split('#', 1)[0].strip()
        numeros = [float(n.replace(',', '.')) for n in re.findall(r'\d+(?:[.,]\d+)?', linha)]
        if len(numeros) >= 2:
            x, y = numeros[0], numeros[1]
            r = numeros[2] if len(numeros) >= 3 else 5
            if 0 <= x <= 100 and 0 <= y <= 100:
                marcas.append({'x': round(x / 100, 4), 'y': round(y / 100, 4),
                               'r': round(min(0.2, max(0.03, r / 100)), 4)})
    return marcas


def qual_e_a_original(imagens):
    """
    Das 2 imagens da pasta "7 erros", qual é a original:
    - a que tem "original" no nome (original.png + diferente.png); ou
    - a de número menor (figura 1.jpg + figura 2.jpg, "figura 2 (2).jpg" também vale).
    Devolve None se não der para saber.
    """
    if len(imagens) != 2:
        return None
    com_original = [f for f in imagens if 'original' in chave(f.stem)]
    if len(com_original) == 1:
        return com_original[0]
    numeros = [re.findall(r'\d+', f.stem) for f in imagens]
    if all(numeros) and int(numeros[0][0]) != int(numeros[1][0]):
        return min(zip(imagens, numeros), key=lambda par: int(par[1][0]))[0]
    return None


def gerar_sete_erros(pasta, destino, nome_pasta):
    """
    Subpasta "7 erros" de uma história, com duas imagens: a original (nome com
    "original") e a com as diferenças (qualquer outro nome). Devolve o jogo pronto
    ou None se a pasta não existir ou estiver vazia.
    """
    subpasta = next((p for p in pasta.iterdir() if p.is_dir()
                     and chave(p.name).replace(' ', '') in ('7erros', 'seteerros')), None)
    if not subpasta:
        return None
    imagens = sorted(f for f in subpasta.iterdir()
                     if f.is_file() and f.suffix.lower() in EXT_IMAGEM and not ignorado(f))
    marcacoes = ler_marcacoes(subpasta / 'diferencas.txt')
    if not imagens:
        return None
    onde = f'Clubinho › "{nome_pasta}" › pasta "{subpasta.name}"'
    # Terceira imagem (opcional): cópia com os erros circulados
    circulada = None
    if len(imagens) == 3:
        marcadas = [f for f in imagens if eh_circulada(f)]
        if len(marcadas) == 1:
            circulada = marcadas[0]
        else:
            numeros = [re.findall(r'\d+', f.stem) for f in imagens]
            if all(numeros):
                circulada = max(zip(imagens, numeros), key=lambda par: int(par[1][0]))[0]
        if circulada:
            imagens = [f for f in imagens if f != circulada]
    original = qual_e_a_original(imagens)
    if not original:
        problemas.append(f'{onde}: coloque a original (com "original" ou "1" no nome, ex.: figura 1.png), '
                         'a com as diferenças (ex.: figura 2.png) e, se quiser, a com os erros circulados '
                         f'(ex.: figura 3.png ou circulado.png). Encontrei: {", ".join(f.name for f in imagens + ([circulada] if circulada else []))}.')
        return None
    diferente = next(f for f in imagens if f != original)
    with Image.open(original) as a, Image.open(diferente) as b:
        a = ImageOps.exif_transpose(a).convert('RGB')
        b = ImageOps.exif_transpose(b).convert('RGB')
        if abs(a.width / a.height - b.width / b.height) > 0.02:
            problemas.append(f'{onde}: as duas imagens precisam ter o mesmo tamanho '
                             f'(a original tem {a.width}×{a.height} e a outra {b.width}×{b.height}).')
            return None
        b, ajuste = encaixar(a, b)
        if ajuste:
            avisos.append(f'{onde}: {ajuste}.')
        circulos = None
        if circulada and marcacoes is None:
            with Image.open(circulada) as c:
                c = ImageOps.exif_transpose(c).convert('RGB')
                if abs(a.width / a.height - c.width / c.height) > 0.02:
                    problemas.append(f'{onde}: a imagem com os círculos ("{circulada.name}") precisa ter o mesmo '
                                     f'tamanho das outras ({a.width}×{a.height}; ela tem {c.width}×{c.height}).')
                    return None
                c, _ = encaixar(a, c)
                # Os círculos podem ter sido feitos em cima da original ou da modificada:
                # usa a que deixa menos sobra (só os traços dos círculos)
                circulos = min((achar_circulos(base, c) for base in (b, a)), key=lambda l: (not l, len(l)))
            if not circulos:
                problemas.append(f'{onde}: não achei círculos em "{circulada.name}". Desenhe os círculos '
                                 'numa cópia da imagem 2 (ou da 1), com cor forte e traço grosso.')
                return None
            if len(circulos) > 12:
                problemas.append(f'{onde}: achei {len(circulos)} marcas em "{circulada.name}", parece que a '
                                 'imagem foi redesenhada. Faça os círculos numa cópia da imagem 2 (ou da 1), '
                                 'sem mudar mais nada.')
                return None
        if marcacoes is not None:
            diferencas = marcacoes      # marcadas por você: valem mais que a detecção automática
        elif circulos:
            diferencas = circulos       # círculos da imagem 3: o lugar exato de cada erro
        else:
            diferencas = achar_diferencas(a, b)
            if len(diferencas) > MAXIMO_AUTOMATICO:
                problemas.append(
                    f'{onde}: a comparação automática achou {len(diferencas)} diferenças. Parece que a imagem '
                    'foi redesenhada inteira (comum em imagens feitas por inteligência artificial), então '
                    'não dá para confiar. Abra o "MARCAR DIFERENÇAS (7 erros).html" (na pasta conteudo), '
                    'marque as diferenças e rode de novo. Enquanto isso, o site continua com o 7 erros anterior.')
                return None
        # A cópia é salva já encaixada: os círculos do jogo caem no mesmo lugar nas duas
        endereco_original = salvar_webp(a, destino / '7erros-original.webp', LADO_PAGINA, 90)
        endereco_diferente = salvar_webp(b, destino / '7erros-diferente.webp', LADO_PAGINA, 90)
    if not diferencas:
        problemas.append(f'{onde}: ' + ('o diferencas.txt não tem nenhuma marcação válida.' if marcacoes is not None else
                         'não encontrei diferenças entre as duas imagens. Confira se a segunda é mesmo a modificada.'))
        return None
    if marcacoes is not None:
        if len(diferencas) != 7:
            avisos.append(f'{onde}: o diferencas.txt tem {len(diferencas)} marcação(ões); o jogo vai pedir {len(diferencas)}.')
    elif circulos:
        if len(diferencas) != 7:
            avisos.append(f'{onde}: achei {len(diferencas)} círculo(s) em "{circulada.name}"; o jogo vai pedir '
                          f'{len(diferencas)}. Se você fez 7, talvez dois círculos estejam encostados.')
    elif len(diferencas) != 7:
        avisos.append(f'{onde}: encontrei {len(diferencas)} diferença(s), e o jogo vai pedir {len(diferencas)}. '
                      'Se você fez 7, talvez duas estejam muito juntas (contam como uma) ou alguma seja pequena demais.')
    return {
        'tipo': 'sete-erros',
        'original': endereco_original,
        'diferente': endereco_diferente,
        'diferencas': diferencas,
    }


# ----------------------------------------------------------------------------
# Passatempos automáticos (quando a história não tem passatempos.txt)
# ----------------------------------------------------------------------------
# Palavras comuns que não servem para jogo (artigos, pronomes, advérbios...)
PALAVRAS_VAZIAS = set('''
a o as os um uma uns umas de do da dos das no na nos nas num numa em por pelo pela pelos pelas para pra
com sem sob sobre entre ate até desde contra perto longe dentro fora cima baixo frente atras atrás
e ou mas nem que se porque pois quando onde como qual quais quem cujo enquanto entao então tambem também
ja já nao não sim so só mais menos muito muita muitos muitas pouco pouca poucos poucas tao tão tanto tanta
bem mal logo agora hoje ontem amanha amanhã sempre nunca ainda assim aqui ali la lá aí ai cá
eu tu ele ela nos nós vos eles elas voce você voces vocês gente me te lhe lhes mim ti si comigo contigo
meu minha meus minhas teu tua seu sua seus suas nosso nossa nossos nossas dele dela deles delas
este esta estes estas esse essa esses essas aquele aquela aqueles aquelas isto isso aquilo
todo toda todos todas tudo nada cada outro outra outros outras mesmo mesma mesmos mesmas algum alguma
alguns algumas nenhum nenhuma qualquer vez vezes coisa coisas lado parte tipo jeito metros metro
ser estar ter haver fazer ir vir dar ver dizer era foi sao são esta está estao estão tem têm tinha
tinham vai vao vão fica ficou continua estava estavam seria pode podia deve sera será havia
seo seu nho nhô dona senhor senhora dom sr sra dr taí tai ei oi olha ah oh opa
bom boa bons boas grande grandes pequeno pequena novo nova velho velha bonito bonita certo certa
primeiro primeira ultimo último proximo próximo enorme curioso curiosa tranquilo depressa pressa
quadro quadros pagina página historia história cena fundo
'''.split())

TERMINACOES_DE_VERBO = ('ar', 'er', 'ir', 'ando', 'endo', 'indo', 'ou', 'ava', 'avam', 'iam', 'am', 'ei')
TITULOS_DE_NOME = {'seo', 'seu', 'nho', 'nhô', 'dona', 'senhor', 'senhora', 'dom', 'sr', 'sra', 'dr', 'a', 'o', 'os', 'as'}


def letras_da_palavra(palavra):
    return re.sub(r'[^A-Z]', '', sem_acentos(palavra).upper())


def palavra_do_personagem(nome):
    """'Seo Nenê' -> 'NENÊ'; 'Dunkenfield Jones' -> 'DUNKENFIELD'; 'Dito “Super”' -> 'DITO'."""
    partes = [p for p in re.findall(r"[A-Za-zÀ-ÿ]+", nome) if p.lower() not in TITULOS_DE_NOME]
    if not partes:
        return None
    palavra = partes[0].upper()
    return palavra if 3 <= len(letras_da_palavra(palavra)) <= 12 else None


def frases_do_texto(texto):
    return [f.strip() for f in re.split(r'(?<=[.!?…])\s+|\n', texto) if f.strip()]


def dica_de_completar(palavra, frases):
    """Pista do tipo 'Complete: “Pescaria boa não tem ____.”' a partir da frase mais curta que tem a palavra."""
    padrao = re.compile(r'(?<![A-Za-zÀ-ÿ])' + re.escape(palavra) + r'(?![A-Za-zÀ-ÿ])', re.IGNORECASE)
    candidatas = sorted((f for f in frases if padrao.search(f) and '=' not in f), key=len)
    if not candidatas:
        return None
    frase = candidatas[0]
    if len(frase) > 110:                                 # frase longa: só o trecho em volta da palavra
        m = padrao.search(frase)
        inicio, fim = max(0, m.start() - 50), min(len(frase), m.end() + 50)
        frase = ('…' if inicio else '') + frase[inicio:fim].strip() + ('…' if fim < len(frase) else '')
    return 'Complete: “' + padrao.sub('____', frase, count=1) + '”'


def falas_da_historia(blocos):
    """[(quem, fala)] de todas as falas com nome do textos.txt ("Cris: Olá!")."""
    resultado = []
    for numero in sorted(blocos):
        for linha in blocos[numero].get('texto', '').split('\n'):
            m = re.match(r'^([^:\n]{1,40}):\s+(.+)$', linha.strip())
            if m:
                resultado.append((m.group(1).strip(), m.group(2).strip()))
    return resultado


# Os 12 jogos, na ordem em que aparecem no passatempos.txt e no guia
ORDEM_DOS_JOGOS = ['caca-palavras', 'cruzadas', 'sudoku', 'sete-erros', 'quem-disse', 'ordem',
                   'embaralhada', 'memoria', 'labirinto', 'quebra-cabeca', 'colorir', 'linha-do-tempo']
CABECALHO_DO_JOGO = {
    'caca-palavras': '[Caça-palavras]', 'cruzadas': '[Palavras cruzadas]', 'sudoku': '[Sudoku]',
    'sete-erros': '[7 erros]', 'quem-disse': '[Quem disse?]', 'ordem': '[Coloque em ordem]',
    'embaralhada': '[Palavra embaralhada]', 'memoria': '[Jogo da memória]', 'labirinto': '[Labirinto]',
    'quebra-cabeca': '[Quebra-cabeça]', 'colorir': '[Colorir no site]', 'linha-do-tempo': '[Linha do tempo]',
}
JOGOS_POR_HISTORIA = 4


def escrever_passatempos(destino, sugestoes, escolhidos=None):
    """
    Grava o passatempos.txt com os 12 jogos já preenchidos. Cada um tem a linha
    "Usar:": "não" (fica de fora) ou um número (1 = aparece de cara no site;
    2, 3, 4 = ficam no botão "Mais jogos").
    sugestoes: {tipo: [linhas do jogo, sem o cabeçalho]}
    escolhidos: {tipo: (posição, [linhas próprias])} para manter o que já estava escolhido.
    """
    escolhidos = escolhidos or {}
    linhas = ['# PASSATEMPOS DESTA HISTÓRIA',
              '# Os 12 jogos já estão preparados aqui embaixo. Escolha até 4:',
              '# em "Usar:", troque "não" por 1, 2, 3 ou 4.',
              '#   1 = o jogo que aparece de cara no site;',
              '#   2, 3 e 4 = ficam no botão "Mais jogos".',
              '# Pode mudar palavras, dicas e o resto à vontade. Linhas com # são ignoradas.',
              '# Detalhes de cada jogo: "_PASSATEMPOS - como usar.txt" (nesta pasta).',
              '# Se apagar este arquivo, ele é criado outra vez (com todos em "não").', '']
    # Escolhidos primeiro (1, 2, 3, 4), depois os outros na ordem dos 12 jogos
    if escolhidos:
        linhas += ['# ==================== JOGOS ESCOLHIDOS ====================', '']
    for tipo in sorted(escolhidos, key=lambda t: escolhidos[t][0]):
        posicao, conteudo = escolhidos[tipo]
        linhas += [CABECALHO_DO_JOGO[tipo], f'Usar: {posicao}'] + conteudo + ['']
    if escolhidos:
        linhas += ['# ==================== OUTROS JOGOS (Usar: não) ====================', '']
    for tipo in ORDEM_DOS_JOGOS:
        if tipo not in escolhidos:
            linhas += [CABECALHO_DO_JOGO[tipo], 'Usar: não'] + sugestoes.get(tipo, []) + ['']
    destino.write_text('\n'.join(linhas), encoding='utf-8')


def sugestoes_de_jogos(info, blocos, personagens, recursos=None):
    """
    Monta o conteúdo sugerido dos 12 jogos com as palavras e falas da história.
    Jogo que a história ainda não consegue ter vem com uma linha # explicando o que falta.
    recursos: {'imagens': [endereços dos quadros], 'colorir': bool, 'sete_erros_pronto': bool}
    """
    recursos = recursos or {}
    falas, descricoes = [], []
    for bloco in blocos.values():
        descricoes.append(bloco.get('descricao', ''))
        falas.append(bloco.get('texto', ''))
    linhas_fala = [l.strip() for f in falas for l in f.split('\n') if l.strip()]
    falas_por_quem = []                                  # [(quem, fala)]
    texto_falado = []
    for linha in linhas_fala:
        m = re.match(r'^([^:\n]{1,40}):\s+(.+)$', linha)
        if m:
            falas_por_quem.append((m.group(1).strip(), m.group(2).strip()))
            texto_falado.append(m.group(2).strip())
        else:
            texto_falado.append(linha)
    texto = '\n'.join(descricoes + texto_falado + [info.get('tema', '')])
    frases = frases_do_texto(texto)

    # 1) Personagens (com uma fala de cada para a pista das cruzadas)
    nomes = []
    for nome in personagens:
        palavra = palavra_do_personagem(nome)
        if not palavra or any(letras_da_palavra(palavra) == letras_da_palavra(n) for n, _ in nomes):
            continue
        fala = next((f for quem, f in falas_por_quem
                     if letras_da_palavra(palavra) in letras_da_palavra(quem)), None)
        if fala:
            fala = fala if len(fala) <= 80 else fala[:77].rsplit(' ', 1)[0] + '…'
            dica = f'Quem diz: “{fala}”'
        else:
            dica = dica_de_completar(palavra, frases) or 'Personagem desta história'
        nomes.append((palavra, dica))

    # 2) Palavras da história: substantivos prováveis, os mais repetidos e compridos primeiro
    nomes_letras = {letras_da_palavra(n) for n, _ in nomes} | {letras_da_palavra(p) for p in
                                                               re.findall(r'[A-Za-zÀ-ÿ]+', ' '.join(personagens))}
    todas = re.findall(r'[A-Za-zÀ-ÿ]+', texto)
    em_minuscula = {p for p in todas if p[0].islower()}  # palavra com maiúscula só vale se aparece também em minúscula
    contagem, forma = {}, {}
    for i, palavra in enumerate(todas):
        minuscula = palavra.lower()
        letras = letras_da_palavra(palavra)
        anterior = todas[i - 1] if i else ''
        # Logo depois de um nome ou de "se/não/nem/gente/ele/ela", quase sempre é verbo ("Rosinha estende")
        depois_de_sujeito = (anterior.lower() in ('se', 'não', 'nao', 'nem', 'gente', 'ele', 'ela', 'eles', 'elas', 'tudo')
                             or letras_da_palavra(anterior) in nomes_letras)
        if (minuscula in PALAVRAS_VAZIAS or not 4 <= len(letras) <= 12 or letras in nomes_letras
                or minuscula.endswith(TERMINACOES_DE_VERBO) or depois_de_sujeito
                or (palavra[0].isupper() and minuscula not in em_minuscula)):
            continue
        raiz_palavra = letras[:-1] if letras.endswith('S') else letras     # "bruacas" e "bruaca" contam juntas
        contagem[raiz_palavra] = contagem.get(raiz_palavra, 0) + 1
        forma.setdefault(raiz_palavra, minuscula)
    escolhidas = sorted(contagem, key=lambda r: (-contagem[r], -len(r)))
    palavras = [forma[r].upper() for r in escolhidas]

    caca = [n for n, _ in nomes][:4]
    caca += [p for p in palavras if p not in caca][:10 - len(caca)]

    cruzadas = nomes[:3]
    for palavra in palavras:
        if len(cruzadas) >= 8:
            break
        dica = dica_de_completar(palavra, frases)
        if dica and all(palavra != r for r, _ in cruzadas):
            cruzadas.append((palavra, dica))

    embaralhadas = [(r, d) for r, d in cruzadas if 3 <= len(letras_da_palavra(r)) <= 12][:6]
    falas_com_nome = falas_da_historia(blocos)
    imagens = recursos.get('imagens', [])
    com_desenho = [i for i, e in enumerate(imagens, start=1) if e]
    um_quadro = com_desenho[min(1, len(com_desenho) - 1)] if com_desenho else None
    total_quadros = max(len(blocos), len(imagens))

    def ou_falta(condicao, conteudo, falta):
        return conteudo if condicao else conteudo + ['# ATENÇÃO: ' + falta]

    return {
        'caca-palavras': ou_falta(len(caca) >= 3, ['Palavras: ' + ', '.join(caca)],
                                  'escreva de 3 a 12 palavras em "Palavras:".'),
        'cruzadas': ou_falta(len(cruzadas) >= 3, [f'{r} = {d}' for r, d in cruzadas],
                             'escreva pelo menos 3 linhas "RESPOSTA = dica".'),
        'sudoku': ['Tamanho: 4'],
        'sete-erros': (['# As figuras da pasta "7 erros" já estão prontas.'] if recursos.get('sete_erros_pronto') else
                       [f'Quadro: {um_quadro}', '# Ou coloque as figuras 1, 2 e 3 na pasta "7 erros" (veja o LEIA-ME de lá).']
                       if um_quadro else
                       ['# ATENÇÃO: coloque as figuras 1, 2 e 3 na pasta "7 erros" (veja o LEIA-ME de lá).']),
        'quem-disse': ou_falta(len(falas_com_nome) >= 2, ['Quantas: 5'],
                               'o textos.txt precisa de falas com nome (ex.: "Cris: Olá!").'),
        'ordem': ou_falta(3 <= total_quadros, [] if total_quadros <= 8 else
                          ['# Esta história tem muitos quadros/páginas: o jogo pode ficar comprido.'],
                          'a história precisa de pelo menos 3 quadros.'),
        'embaralhada': ou_falta(len(embaralhadas) >= 3, [f'{r} = {d}' for r, d in embaralhadas],
                                'escreva pelo menos 3 linhas "PALAVRA = dica".'),
        'memoria': ['Pares: 6', '# Para usar figuras próprias, coloque-as na pasta "jogo da memoria".'],
        'labirinto': ['Personagem: Chico', 'Chegada: o Pouso do Iapó', 'Tamanho: 8'],
        'quebra-cabeca': ([f'Quadro: {um_quadro}', 'Tamanho: 3'] if um_quadro else
                          ['Imagem: colorir', 'Tamanho: 3'] if recursos.get('colorir') else
                          ['Tamanho: 3', '# ATENÇÃO: precisa de um quadro com desenho ou da folha colorir.jpg.']),
        'colorir': ou_falta(recursos.get('colorir'), [],
                            'coloque a folha para colorir (colorir.jpg) nesta pasta.'),
        'linha-do-tempo': ['# Escreva os fatos, um por linha (ANO = o que aconteceu) e tire o # da frente:',
                           '# 1977 = Inauguração do Museu do Tropeiro',
                           '# ANO = outro fato',
                           '# ANO = outro fato'],
    }


def rascunho_passatempos(destino, info, blocos, personagens, numero=0, recursos=None):
    """Cria o passatempos.txt com os 12 jogos preparados, todos em "Usar: não". Devolve True."""
    escrever_passatempos(destino, sugestoes_de_jogos(info, blocos, personagens, recursos))
    return True


LEIA_ME_SETE_ERROS = '''JOGO DOS 7 ERROS COM DESENHOS PRÓPRIOS
======================================

Coloque nesta pasta as imagens do jogo:

  1) a original, com "original" ou "1" no nome     -> ex.: original.png ou figura 1.png
  2) a mesma imagem com as 7 diferenças           -> ex.: diferente.png ou figura 2.png
  3) (recomendado) uma cópia com os erros CIRCULADOS
     -> com "circulado", "gabarito" ou "3" no nome -> ex.: circulado.png ou figura 3.png

Depois, dê dois cliques no "GERAR PASSATEMPOS.bat" (pasta conteudo) para conferir.

Com a imagem 3, o gerador acha os círculos e usa cada um como o lugar
exato de um erro: é o jeito mais certeiro, e funciona mesmo quando a
imagem com as diferenças foi feita por inteligência artificial.

Dicas para a imagem com os círculos:
- Faça a partir de uma cópia da imagem 2 (ou da 1), sem mudar o tamanho.
- Use uma cor bem forte (vermelho é ótimo) e traço grosso.
- Um círculo (ou oval) em volta de cada erro, sem encostar um no outro.
- Não escreva números nem setas: só os círculos.

Sem a imagem 3, o gerador compara a 1 com a 2 e tenta achar as
diferenças sozinho. Se ele não conseguir, o relatório avisa.

As duas imagens precisam ter o MESMO tamanho. O relatório do .bat diz
quantos erros encontrou (o jogo pede esse número).

Se a pasta estiver vazia, a história fica sem o 7 erros (sem problema).
'''


LEIA_ME_MEMORIA = '''JOGO DA MEMÓRIA COM FIGURAS PRÓPRIAS (opcional)
================================================

Sem nada nesta pasta, o jogo da memória usa as figuras da turma
(Chico, Capy, Nhô Nenê, Capitão...).

Para usar outras figuras, coloque aqui de 2 a 8 imagens (.png, .jpg ou
.webp). O NOME do arquivo é o nome que aparece para quem usa leitor de
tela, então capriche:

   bruaca.png        -> "Bruaca"
   Seo Jonas.png     -> "Seo Jonas"
   mula com carga.jpg -> "Mula com carga"

Dicas: figuras com fundo branco ou transparente, todas parecidas no
tamanho. Cada figura vira um par de cartas.

Depois, dê dois cliques no "GERAR PASSATEMPOS.bat" (pasta conteudo) para conferir.
'''

GUIA_PASSATEMPOS = '''PASSATEMPOS DESTA HISTÓRIA: COMO USAR
=====================================

Os jogos ficam no arquivo passatempos.txt (nesta mesma pasta). Os 12
jogos já vêm preparados lá, com as palavras e as falas desta história.
VOCÊ ESCOLHE QUAIS APARECEM, pela linha "Usar:" de cada jogo:

   Usar: não    -> o jogo fica de fora
   Usar: 1      -> aparece de cara no site
   Usar: 2      -> fica no botão "Mais jogos" (e o 3 e o 4 também)

- O combinado são 4 jogos por história (1, 2, 3 e 4).
- Se nenhum estiver escolhido, a história fica sem passatempos (o
  relatório do "GERAR PASSATEMPOS" avisa).
- Se não houver passatempos.txt, o "GERAR PASSATEMPOS" cria um com os 12
  jogos preparados, todos em "Usar: não", para você escolher.
- Linhas com # na frente são ignoradas (avisos e exemplos).
- "Título: ..." é opcional em qualquer jogo (ex.: Título: Ache os bichos).

Este arquivo é só de instruções (começa com "_" e não vai para o site).
Ele é atualizado sozinho; não precisa editar.


OS 12 JOGOS
-----------

1) CAÇA-PALAVRAS
   [Caça-palavras]
   Palavras: TROPEIRO, MULA, BRUACA, CHARQUE, MUSEU
   (de 3 a 12 palavras, até 14 letras cada)

2) PALAVRAS CRUZADAS
   [Palavras cruzadas]
   MULA = Animal que carregava a carga das tropas
   BRUACA = Bolsa de couro cru para levar mantimentos
   (uma linha por palavra: RESPOSTA = dica; no mínimo 3)

3) SUDOKU (com as figuras da turma)
   [Sudoku]
   Tamanho: 4        (4 = figuras da turma; 6 = números, mais difícil)

4) 7 ERROS
   [7 erros]
   Com desenho próprio: coloque as imagens na pasta "7 erros" (veja o
   LEIA-ME de lá: figura 1, figura 2 e a figura 3 com os erros circulados).
   Sem imagens na pasta, escreva qual quadro usar e o site cria as
   diferenças sozinho:   Quadro: 2

5) QUEM DISSE?
   [Quem disse?]
   Quantas: 5
   Mostra falas da história e a criança escolhe quem falou. As falas vêm
   sozinhas do textos.txt (linhas como "Cris: Olá!").

6) COLOQUE EM ORDEM
   [Coloque em ordem]
   Os quadros (ou páginas) aparecem embaralhados para pôr na ordem.
   Sem desenho, usa a descrição de cada quadro. Precisa de 3 ou mais.

7) PALAVRA EMBARALHADA
   [Palavra embaralhada]
   BRUACA = Bolsa de couro que ia na mula
   CHARQUE = Carne seca, um tesouro na estrada
   (igual às cruzadas: PALAVRA = dica; de 3 a 12 letras; no mínimo 3)

8) JOGO DA MEMÓRIA
   [Jogo da memória]
   Pares: 6          (de 2 a 8)
   Usa as figuras da turma ou as imagens da pasta "jogo da memoria".

9) LABIRINTO
   [Labirinto]
   Personagem: Chico           (Chico, Capy, Nhô Nenê ou Capitão)
   Chegada: o Pouso do Iapó    (para onde o personagem precisa ir)
   Tamanho: 8                  (de 5 a 14; maior = mais difícil)
   O labirinto é sorteado: cada "Novo labirinto" é diferente.

10) QUEBRA-CABEÇA
   [Quebra-cabeça]
   Quadro: 2         (qual quadro/página vira o quebra-cabeça)
   Tamanho: 3        (3 = 9 peças; 4 = 16 peças)
   Sem desenho nos quadros, use a folha para colorir:  Imagem: colorir

11) COLORIR NO SITE
   [Colorir no site]
   Pinta a folha para colorir (colorir.jpg desta pasta) no próprio
   celular, com balde de tinta, e salva o desenho.

12) LINHA DO TEMPO
   [Linha do tempo]
   1704 = Primeiros tropeiros pousam às margens do Rio Iapó
   1977 = Inauguração do Museu do Tropeiro
   (uma linha por fato: ANO = o que aconteceu; no mínimo 3. O site
    embaralha e a criança põe do mais antigo ao mais recente.
    ATENÇÃO: os anos acima são só um exemplo de formato; confira as
    datas antes de usar.)


EXEMPLO: ESCOLHENDO 4 JOGOS
---------------------------

[Caça-palavras]
Usar: 2
Palavras: TROPEIRO, MULA, BRUACA, CHARQUE, MUSEU

[Palavras cruzadas]
Usar: não
...

[Quem disse?]
Usar: 1            <- este aparece de cara
Quantas: 5

[Labirinto]
Usar: 3
Personagem: Capy
Chegada: a beira do Rio Iapó

[7 erros]
Usar: 4
'''


def preparar_pastas_da_historia(pasta):
    """Garante, em cada história, as pastas "7 erros" e "jogo da memoria" e o guia dos passatempos."""
    def garantir(nomes_aceitos, nome_novo, leia_me_texto):
        subpasta = next((p for p in pasta.iterdir() if p.is_dir()
                         and chave(p.name).replace(' ', '') in nomes_aceitos), None)
        if not subpasta:
            subpasta = pasta / nome_novo
            subpasta.mkdir()
        leia_me = subpasta / 'LEIA-ME.txt'
        if not leia_me.exists() or ler_texto(leia_me) != leia_me_texto:
            leia_me.write_text(leia_me_texto, encoding='utf-8')
        return subpasta

    garantir(('7erros', 'seteerros'), '7 erros', LEIA_ME_SETE_ERROS)
    memoria = garantir(('jogodamemoria', 'memoria'), 'jogo da memoria', LEIA_ME_MEMORIA)
    guia = pasta / '_PASSATEMPOS - como usar.txt'
    if not guia.exists() or ler_texto(guia) != GUIA_PASSATEMPOS:
        guia.write_text(GUIA_PASSATEMPOS, encoding='utf-8')
    return memoria


def figuras_da_memoria(subpasta, destino):
    """Imagens da pasta "jogo da memoria" -> [{'nome', 'imagem'}] (no máximo 8)."""
    figuras = []
    arquivos = sorted(f for f in subpasta.iterdir()
                      if f.is_file() and f.suffix.lower() in EXT_IMAGEM and not ignorado(f))[:8]
    for i, arquivo in enumerate(arquivos, start=1):
        nome = re.sub(r'[-_]+', ' ', arquivo.stem).strip()
        nome = nome[:1].upper() + nome[1:]
        figuras.append({'nome': nome, 'imagem': converter_imagem(arquivo, destino / f'memoria-{i:02d}.webp', 400, 85)})
    return figuras


def eh_circulada(arquivo):
    nome = chave(arquivo.stem)
    return any(p in nome for p in ('circul', 'gabarito', 'marcad', 'resposta'))


def achar_circulos(base, circulada):
    """
    Compara a imagem com os erros circulados com a imagem de onde ela foi feita
    (já encaixadas): o que sobra são os traços dos círculos. Cada traço fechado
    vira um erro: centro e raio do círculo, em frações da largura/altura.
    """
    largura = 400
    altura = max(1, round(largura * base.height / base.width))
    pa = base.resize((largura, altura), Image.LANCZOS)
    pc = circulada.resize((largura, altura), Image.LANCZOS)
    canais = ImageChops.difference(pa, pc).split()
    dif = ImageChops.lighter(ImageChops.lighter(canais[0], canais[1]), canais[2])
    mascara = dif.point(lambda v: 255 if v > 60 else 0)
    mascara = mascara.filter(ImageFilter.MaxFilter(5))   # fecha falhas no traço do círculo
    circulos = []
    for x0, y0, x1, y1, n in regioes_brancas(mascara):
        lado = max(x1 - x0, y1 - y0)
        if n < 40 or lado < largura * 0.02:              # sujeira ou pontinho
            continue
        raio = lado / 2
        circulos.append({
            'x': round((x0 + x1) / 2 / largura, 4),
            'y': round((y0 + y1) / 2 / altura, 4),
            'r': round(min(0.2, max(0.035, raio / largura)), 4),
        })
    return sorted(circulos, key=lambda d: (round(d['y'] * 5), d['x']))


def gerar_clubinho():
    raiz = CONTEUDO / 'clubinho'
    historias = []
    pastas = sorted(p for p in raiz.iterdir() if p.is_dir() and not ignorado(p))
    for posicao, pasta in enumerate(pastas, start=1):
        info, _ = separar_cabecalho(ler_texto(pasta / 'info.txt')) if (pasta / 'info.txt').exists() else ({}, '')
        nome_limpo = re.sub(r'^\d+\s*[-.]?\s*', '', pasta.name).strip()
        identificador = slug(nome_limpo)
        destino = ASSETS / 'clubinho' / identificador
        titulo = info.get('titulo') or nome_limpo

        pdfs = sorted(f for f in pasta.glob('*.pdf') if not ignorado(f))
        imagens = sorted(f for f in pasta.iterdir() if f.is_file() and f.suffix.lower() in EXT_IMAGEM
                         and not ignorado(f) and f.stem.lower() not in ('colorir', 'capa'))
        formato_info = chave(info.get('formato', ''))
        formato = 'pagina' if (pdfs or formato_info in ('revista', 'pagina', 'paginas')
                               or (imagens and all(f.stem.lower().startswith('pagina') for f in imagens))) else 'quadro'
        unidade = 'Página' if formato == 'pagina' else 'Quadro'
        prefixo = 'pagina' if formato == 'pagina' else 'quadro'

        enderecos, pdf_download = [], None
        quer_pdf_leve = chave(info.get('pdf para baixar', 'sim')) not in ('nao', 'n', 'no')
        leve = destino / (identificador + '.pdf')
        prontas = sorted(destino.glob(f'{prefixo}-*.webp')) if pdfs else []
        if (pdfs and prontas and (pasta / 'textos.txt').exists()
                and all(atualizado(f, pdfs[0]) for f in prontas)
                and (not quer_pdf_leve or atualizado(leve, pdfs[0]))):
            # PDF não mudou desde a última vez: usa as páginas já convertidas
            # (não precisa abrir o PDF nem a ferramenta de PDF)
            for saida in prontas:
                arquivos_gerados.add(saida.resolve())
                enderecos.append(endereco(saida))
            if quer_pdf_leve:
                arquivos_gerados.add(leve.resolve())
                pdf_download = leve
        elif pdfs:
            pymupdf = ferramenta_pdf()
            pdf = pdfs[0]
            documento = pymupdf.open(pdf)
            for i, pagina in enumerate(documento, start=1):
                saida = destino / f'{prefixo}-{i:02d}.webp'
                destino.mkdir(parents=True, exist_ok=True)
                if not atualizado(saida, pdf):
                    escala = LADO_PAGINA / max(pagina.rect.width, pagina.rect.height)
                    pix = pagina.get_pixmap(matrix=pymupdf.Matrix(escala, escala), alpha=False)
                    Image.open(io.BytesIO(pix.tobytes('png'))).convert('RGB').save(saida, 'WEBP', quality=80, method=6)
                arquivos_gerados.add(saida.resolve())
                enderecos.append(endereco(saida))
            # Versão leve em PDF para baixar (padrão: sim)
            if quer_pdf_leve:
                if not atualizado(leve, pdf):
                    novo = pymupdf.open()
                    for i, pagina in enumerate(documento, start=1):
                        buffer = io.BytesIO()
                        Image.open(destino / f'{prefixo}-{i:02d}.webp').convert('RGB').save(buffer, 'JPEG', quality=82, optimize=True)
                        folha = novo.new_page(width=pagina.rect.width, height=pagina.rect.height)
                        folha.insert_image(folha.rect, stream=buffer.getvalue())
                    novo.set_metadata({'title': titulo, 'author': info.get('autor', ''), 'subject': 'Turminha da Cultura'})
                    novo.save(leve, garbage=4, deflate=True)
                arquivos_gerados.add(leve.resolve())
                pdf_download = leve
            if not (pasta / 'textos.txt').exists():
                rascunho_textos_pdf(documento, pasta / 'textos.txt', unidade)
                avisos.append(f'Clubinho › "{pasta.name}": criei um textos.txt com o texto tirado do PDF. Revise as descrições e as falas e rode de novo.')
        else:
            for i, imagem in enumerate(imagens, start=1):
                enderecos.append(converter_imagem(imagem, destino / f'{prefixo}-{i:02d}.webp', LADO_PAGINA))

        blocos = {numero_do_bloco(b['_nome']): b for b in ler_blocos(pasta / 'textos.txt') if numero_do_bloco(b['_nome'])}
        total = max([len(enderecos)] + list(blocos))
        if not total:
            problemas.append(f'Clubinho › "{pasta.name}": não achei PDF, imagens nem textos.txt.')
            continue

        quadros, sem_descricao = [], 0
        for i in range(1, total + 1):
            bloco = blocos.get(i, {})
            descricao = bloco.get('descricao', '')
            sem_descricao += 0 if descricao else 1
            quadros.append({
                'ordem': i,
                'imagem': enderecos[i - 1] if i <= len(enderecos) else '',
                'fala': bloco.get('texto', ''),
                'alt': descricao or f'{unidade} {i} de {titulo}.',
            })
        if sem_descricao:
            avisos.append(f'Clubinho › "{pasta.name}": {sem_descricao} {unidade.lower()}(s) sem "Descrição:" no textos.txt.')

        historia = {'id': identificador, 'titulo': titulo}
        # Ordem na lista: "Ordem:" do info.txt; se não houver, a ordem das pastas
        # (o número no começo do nome da pasta). 100+ deixa o "Ordem:" sempre na frente.
        ordem_info = info.get('ordem', '').strip()
        historia['ordem'] = int(ordem_info) if ordem_info.isdigit() else 100 + posicao
        if info.get('serie'):
            historia['serie'] = info['serie']
        edicao = info.get('edicao', '').strip()
        historia['edicao'] = int(edicao) if edicao.isdigit() else (edicao or 1)
        if formato == 'pagina':
            historia['formato'] = 'pagina'
        if info.get('tema'):
            historia['temaHistorico'] = info['tema']
        personagens = [p.strip() for p in re.split(r',|\s+e\s+', info.get('personagens', '')) if p.strip()]
        if personagens:
            historia['personagens'] = personagens
        if info.get('creditos'):
            historia['creditos'] = info['creditos']
        if pdf_download:
            historia['pdf'] = endereco(pdf_download)
            historia['pdfTamanho'] = tamanho_legivel(pdf_download)
        historia['quadros'] = quadros
        colorir = achar_imagem(pasta, 'colorir')
        if colorir:
            historia['folhaColorir'] = converter_imagem(colorir, destino / 'colorir.webp', LADO_COLORIR, qualidade=88)
        pasta_memoria = preparar_pastas_da_historia(pasta)
        sete_erros = gerar_sete_erros(pasta, destino, pasta.name)
        imagens_quadros = [q['imagem'] for q in quadros]
        if not (pasta / 'passatempos.txt').exists() and rascunho_passatempos(
                pasta / 'passatempos.txt', info, blocos, personagens, numero_do_bloco(pasta.name) or posicao,
                {'imagens': imagens_quadros, 'colorir': bool(historia.get('folhaColorir')),
                 'sete_erros_pronto': bool(sete_erros)}):
            avisos.append(f'Clubinho › "{pasta.name}": criei um passatempos.txt com os 12 jogos preparados. '
                          'Escolha até 4 trocando "Usar: não" por 1, 2, 3 ou 4.')
        contexto = {
            'falas': falas_da_historia(blocos),
            'personagens': personagens,
            'imagens': imagens_quadros,
            'colorir': historia.get('folhaColorir', ''),
            'memoria': figuras_da_memoria(pasta_memoria, destino),
        }
        passatempos = ler_passatempos(pasta / 'passatempos.txt', pasta.name, len(quadros), bool(sete_erros), contexto)
        escolha = arquivo_com_escolha(pasta / 'passatempos.txt')
        if escolha:
            if not passatempos:
                avisos.append(f'Clubinho › "{pasta.name}": nenhum passatempo escolhido. No passatempos.txt, '
                              'troque "Usar: não" por 1, 2, 3 ou 4 nos jogos que quiser.')
            elif len(passatempos) > JOGOS_POR_HISTORIA:
                avisos.append(f'Clubinho › "{pasta.name}": {len(passatempos)} passatempos escolhidos '
                              f'(o combinado são {JOGOS_POR_HISTORIA}). Todos vão aparecer.')
        if sete_erros:
            # Figuras da pasta "7 erros": ocupam o lugar do [7 erros] do passatempos.txt.
            # No arquivo antigo (sem "Usar:"), entram no fim mesmo sem o bloco; no novo, só se você escolheu.
            posicao = next((i for i, j in enumerate(passatempos) if j['tipo'] == 'sete-erros'), None)
            if posicao is None and not escolha:
                passatempos.append(sete_erros)
            elif posicao is None:
                pass
            else:
                passatempos[posicao] = dict(sete_erros, **({'titulo': passatempos[posicao]['titulo']} if 'titulo' in passatempos[posicao] else {}))
        if passatempos:
            historia['passatempos'] = passatempos
        historias.append(historia)
    return historias


# ----------------------------------------------------------------------------
# Limpeza e execução
# ----------------------------------------------------------------------------
def tentar(acao, caminho, tentativas=5):
    """
    O OneDrive às vezes "segura" um arquivo/pasta por alguns instantes enquanto
    sincroniza. Tentamos de novo algumas vezes antes de desistir (sem travar o resto).
    """
    import time
    for vez in range(tentativas):
        try:
            acao(caminho)
            return True
        except FileNotFoundError:
            return True
        except OSError:
            time.sleep(0.4 * (vez + 1))
    return False


def limpar_sobras():
    apagados, presos = 0, []
    for pasta in PASTAS_GERADAS:
        if not pasta.exists():
            continue
        for arquivo in sorted(pasta.rglob('*'), key=lambda p: len(p.parts), reverse=True):
            if arquivo.is_file() and arquivo.resolve() not in arquivos_gerados:
                if tentar(Path.unlink, arquivo):
                    apagados += 1
                else:
                    presos.append(arquivo)
            elif arquivo.is_dir() and not any(arquivo.iterdir()):
                # Pasta vazia presa pelo OneDrive não importa: o Git ignora pastas vazias
                tentar(Path.rmdir, arquivo, tentativas=2)
    for caminho in presos:
        avisos.append(f'Limpeza: não consegui apagar "{caminho.relative_to(RAIZ)}" agora (o OneDrive pode estar sincronizando). Rode de novo daqui a pouco.')
    return apagados


def gerar_previa_local():
    # O navegador bloqueia fetch de JSON quando o HTML abre por file://.
    dados = {f'./data/{p.name}': json.loads(p.read_text(encoding='utf-8-sig'))
             for p in sorted(DATA.glob('*.json'))
             if p.stem in ('noticias', 'eventos', 'galeria', 'sapolandia')}
    destino = DATA / 'previa-local.js'
    codigo = 'window.previaLocal = ' + json.dumps(dados, ensure_ascii=False, indent=2) + ';\n'
    if not destino.exists() or destino.read_text(encoding='utf-8') != codigo:
        destino.write_text(codigo, encoding='utf-8')


def main():
    if not CONTEUDO.exists():
        print('Não encontrei a pasta "conteudo". Nada foi alterado.')
        return 1
    secoes = [
        ('Jornalzinho', 'jornalzinho', 'noticias.json', gerar_noticias, 'notícia(s)'),
        ('Eventos', 'eventos', 'eventos.json', gerar_eventos, 'evento(s)'),
        ('Galeria', 'galeria', 'galeria.json', gerar_galeria, 'foto(s)'),
        ('Clubinho', 'clubinho', 'sapolandia.json', gerar_clubinho, 'revista(s)/tirinha(s)'),
    ]
    print()
    resumo_ok = True
    for nome, pasta, arquivo_json, funcao, rotulo in secoes:
        if not (CONTEUDO / pasta).exists():
            print(f'  -  {nome:12s} pasta conteudo/{pasta} não existe (seção não alterada)')
            # Mantém os arquivos já publicados desta seção
            for gerada in PASTAS_GERADAS:
                if gerada.name in ({'jornalzinho': 'noticias', 'galeria': 'galeria', 'clubinho': 'clubinho'}.get(pasta, ''),):
                    arquivos_gerados.update(p.resolve() for p in gerada.rglob('*') if p.is_file())
            continue
        try:
            itens = funcao()
        except Exception as erro:  # um erro inesperado não derruba as outras seções
            resumo_ok = False
            problemas.append(f'{nome}: erro inesperado: {erro}. Nada desta seção foi alterado.')
            gerada = {'jornalzinho': 'noticias', 'galeria': 'galeria', 'clubinho': 'clubinho'}.get(pasta)
            if gerada:
                arquivos_gerados.update(p.resolve() for p in (ASSETS / gerada).rglob('*') if p.is_file())
            print(f'  X  {nome:12s} ERRO (seção não alterada)')
            continue
        mudou = gravar_json(arquivo_json, itens)
        print(f'  OK {nome:12s} {len(itens):3d} {rotulo}' + ('   (atualizado)' if mudou else '   (sem mudanças)'))

    gerar_previa_local()
    apagados = limpar_sobras()
    if apagados:
        print(f'\n  Limpeza: {apagados} arquivo(s) antigo(s) removido(s) de assets/.')

    if problemas:
        print('\n  PRECISA CORRIGIR (estes itens ficaram de fora):')
        for p in problemas:
            print('   !', p)
    if avisos:
        print('\n  AVISOS (funcionou, mas vale melhorar):')
        for a in avisos:
            print('   ·', a)
    if not problemas and not avisos:
        print('\n  Tudo certo, sem avisos.')
    print()
    return 0 if resumo_ok else 1


if __name__ == '__main__':
    sys.exit(main())

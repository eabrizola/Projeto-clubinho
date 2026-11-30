/**
 * Cultura Castro - Gerador de PDF da folha para colorir (sem bibliotecas)
 *
 * Monta, no próprio navegador, um PDF de 1 página A4 com:
 *   - título no topo (ex.: "Sapolândia – Edição 1: O pouso das tropas");
 *   - a imagem da folha, centralizada e inteira (sem cortes);
 *   - um rodapé com o nome da Secretaria.
 *
 * Como funciona: a imagem (.webp, .png ou .jpg) é desenhada num <canvas> e
 * convertida em JPEG. O formato PDF aceita JPEG diretamente (filtro DCTDecode),
 * então basta escrever a estrutura do arquivo à mão. Funciona offline.
 *
 * Uso:
 *   const blob = window.PdfFolha.gerar({ imagem, titulo, rodape });
 *   window.PdfFolha.baixar(blob, 'nome-do-arquivo.pdf');
 * "imagem" deve ser um <img> já carregado e do mesmo site.
 */
(function () {
  'use strict';

  // Tamanho A4 em pontos (1 ponto = 1/72 de polegada)
  const A4 = { largura: 595.28, altura: 841.89 };
  const MARGEM = 36;            // 1,27 cm em cada lado
  const LADO_MAXIMO = 2480;     // ~300 dpi em A4: boa impressão sem arquivo gigante
  const QUALIDADE_JPEG = 0.92;

  // Caracteres fora do Latin-1 que existem na codificação WinAnsi do PDF
  const WIN_ANSI_EXTRA = {
    '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92,
    '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97
  };

  /** Converte texto em "string binária" (1 caractere = 1 byte). */
  function paraBytes(texto) {
    const bytes = new Uint8Array(texto.length);
    for (let i = 0; i < texto.length; i++) bytes[i] = texto.charCodeAt(i) & 0xFF;
    return bytes;
  }

  /**
   * Prepara um texto para aparecer no PDF com a fonte Helvetica:
   * acentos do português (Latin-1) passam direto; aspas curvas e travessões
   * usam o código WinAnsi; o resto vira "?". Parênteses e "\" são escapados.
   */
  function textoPdf(texto) {
    let saida = '';
    for (const caractere of String(texto).replace(/\s+/g, ' ')) {
      let codigo = caractere.codePointAt(0);
      if (WIN_ANSI_EXTRA[caractere]) codigo = WIN_ANSI_EXTRA[caractere];
      else if (codigo > 0xFF) codigo = 0x3F; // "?"
      const letra = String.fromCharCode(codigo);
      saida += (letra === '(' || letra === ')' || letra === '\\') ? '\\' + letra : letra;
    }
    return saida;
  }

  /** Corta textos longos para caberem em uma linha. */
  function limitar(texto, maximo) {
    const limpo = String(texto || '').trim();
    return limpo.length > maximo ? limpo.slice(0, maximo - 1) + '…' : limpo;
  }

  /** Desenha a imagem num canvas com fundo branco e devolve os bytes JPEG. */
  function imagemParaJpeg(imagem) {
    const larguraOriginal = imagem.naturalWidth;
    const alturaOriginal = imagem.naturalHeight;
    if (!larguraOriginal || !alturaOriginal) throw new Error('A imagem ainda não carregou.');

    const escala = Math.min(1, LADO_MAXIMO / Math.max(larguraOriginal, alturaOriginal));
    const largura = Math.max(1, Math.round(larguraOriginal * escala));
    const altura = Math.max(1, Math.round(alturaOriginal * escala));

    const canvas = document.createElement('canvas');
    canvas.width = largura;
    canvas.height = altura;
    const contexto = canvas.getContext('2d');
    // Fundo branco: partes transparentes do desenho ficariam pretas no JPEG
    contexto.fillStyle = '#FFFFFF';
    contexto.fillRect(0, 0, largura, altura);
    contexto.drawImage(imagem, 0, 0, largura, altura);

    const base64 = canvas.toDataURL('image/jpeg', QUALIDADE_JPEG).split(',')[1];
    return { bytes: paraBytes(atob(base64)), largura: largura, altura: altura };
  }

  /**
   * Gera o PDF e devolve um Blob.
   * opcoes: { imagem: HTMLImageElement, titulo?: string, rodape?: string }
   */
  function gerar(opcoes) {
    const jpeg = imagemParaJpeg(opcoes.imagem);
    const titulo = limitar(opcoes.titulo, 70);
    const rodape = limitar(opcoes.rodape, 120);

    // Desenho mais largo que alto: página deitada (paisagem)
    const paisagem = jpeg.largura > jpeg.altura;
    const paginaL = paisagem ? A4.altura : A4.largura;
    const paginaA = paisagem ? A4.largura : A4.altura;

    // Área livre para a imagem (descontando margens, título e rodapé)
    const espacoTitulo = titulo ? 34 : 0;
    const espacoRodape = rodape ? 20 : 0;
    const areaL = paginaL - 2 * MARGEM;
    const areaA = paginaA - 2 * MARGEM - espacoTitulo - espacoRodape;

    // Encaixa a imagem inteira na área, mantendo a proporção (como object-fit: contain)
    const escala = Math.min(areaL / jpeg.largura, areaA / jpeg.altura);
    const imagemL = jpeg.largura * escala;
    const imagemA = jpeg.altura * escala;
    const x = (paginaL - imagemL) / 2;
    const y = MARGEM + espacoRodape + (areaA - imagemA) / 2;

    const n = (valor) => valor.toFixed(2);

    // Comandos de desenho da página (a origem do PDF fica no canto inferior esquerdo)
    let conteudo = 'q ' + n(imagemL) + ' 0 0 ' + n(imagemA) + ' ' + n(x) + ' ' + n(y) + ' cm /Im1 Do Q\n';
    if (titulo) {
      conteudo += 'BT /F2 18 Tf 0.106 0.369 0.125 rg ' + n(MARGEM) + ' ' + n(paginaA - MARGEM - 18) +
        ' Td (' + textoPdf(titulo) + ') Tj ET\n';
    }
    if (rodape) {
      conteudo += 'BT /F1 9 Tf 0.29 0.29 0.29 rg ' + n(MARGEM) + ' ' + n(MARGEM) +
        ' Td (' + textoPdf(rodape) + ') Tj ET\n';
    }
    const bytesConteudo = paraBytes(conteudo);

    /* ---------- Escrita do arquivo PDF ---------- */
    const partes = [];
    const posicoes = [];   // posição (em bytes) de cada objeto, para a tabela xref
    let tamanho = 0;

    function escrever(dado) {
      const bytes = typeof dado === 'string' ? paraBytes(dado) : dado;
      partes.push(bytes);
      tamanho += bytes.length;
    }

    function objeto(numero, escreverCorpo) {
      posicoes[numero] = tamanho;
      escrever(numero + ' 0 obj\n');
      escreverCorpo();
      escrever('\nendobj\n');
    }

    // Cabeçalho (a 2ª linha com bytes altos indica arquivo binário)
    escrever('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

    objeto(1, () => escrever('<< /Type /Catalog /Pages 2 0 R >>'));
    objeto(2, () => escrever('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
    objeto(3, () => escrever(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + n(paginaL) + ' ' + n(paginaA) + ']' +
      ' /Resources << /XObject << /Im1 4 0 R >> /Font << /F1 6 0 R /F2 7 0 R >> >>' +
      ' /Contents 5 0 R >>'
    ));
    objeto(4, () => {
      escrever('<< /Type /XObject /Subtype /Image /Width ' + jpeg.largura + ' /Height ' + jpeg.altura +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpeg.bytes.length +
        ' >>\nstream\n');
      escrever(jpeg.bytes);
      escrever('\nendstream');
    });
    objeto(5, () => {
      escrever('<< /Length ' + bytesConteudo.length + ' >>\nstream\n');
      escrever(bytesConteudo);
      escrever('\nendstream');
    });
    // Fontes padrão do PDF: não precisam ser embutidas no arquivo
    objeto(6, () => escrever('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
    objeto(7, () => escrever('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'));
    objeto(8, () => escrever(
      '<< /Title (' + textoPdf(titulo || 'Folha para colorir') + ')' +
      ' /Producer (Cultura Castro - Secretaria Municipal de Cultura de Castro) >>'
    ));

    // Tabela de referências: cada linha tem exatamente 20 bytes
    const totalObjetos = 9;
    const inicioXref = tamanho;
    let xref = 'xref\n0 ' + totalObjetos + '\n0000000000 65535 f \n';
    for (let i = 1; i < totalObjetos; i++) {
      xref += String(posicoes[i]).padStart(10, '0') + ' 00000 n \n';
    }
    escrever(xref +
      'trailer\n<< /Size ' + totalObjetos + ' /Root 1 0 R /Info 8 0 R >>\n' +
      'startxref\n' + inicioXref + '\n%%EOF\n');

    return new Blob(partes, { type: 'application/pdf' });
  }

  /** Inicia o download do Blob com o nome indicado. */
  function baixar(blob, nomeArquivo) {
    const endereco = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = endereco;
    link.download = nomeArquivo;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    // Libera a memória depois que o navegador já começou o download
    window.setTimeout(() => URL.revokeObjectURL(endereco), 60000);
  }

  window.PdfFolha = { gerar: gerar, baixar: baixar };
})();

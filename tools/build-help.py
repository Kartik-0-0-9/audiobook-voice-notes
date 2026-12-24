"""Builds help.html from docs/SETUP-GUIDE.md (simple Markdown only). Run after editing the guide."""
import html, os, re
ROOT = os.path.join(os.path.dirname(__file__), '..')
md = open(os.path.join(ROOT, 'docs', 'SETUP-GUIDE.md'), encoding='utf-8').read()
parts = md.split('\n---\n')

def convert(text, first):
    out, para, lst = [], [], None
    def flush():
        nonlocal para, lst
        if para: out.append('<p>' + inline(' '.join(para)) + '</p>'); para = []
        if lst: out.append(f'<{lst[0]}>' + ''.join(f'<li>{inline(i)}</li>' for i in lst[1]) + f'</{lst[0]}>'); lst = None
    for line in text.splitlines():
        s = line.strip()
        if not s: flush(); continue
        m = re.match(r'^(#{1,3}) (.*)', s)
        if m:
            flush(); level = len(m.group(1)) + (0 if first else 0)
            out.append(f'<h{level}>{inline(m.group(2))}</h{level}>'); continue
        m = re.match(r'^(\d+)\. (.*)', s)
        if m:
            if para: flush()
            if not lst or lst[0] != 'ol': flush(); lst = ['ol', []]
            lst[1].append(m.group(2)); continue
        m = re.match(r'^- (.*)', s)
        if m:
            if para: flush()
            if not lst or lst[0] != 'ul': flush(); lst = ['ul', []]
            lst[1].append(m.group(1)); continue
        if lst: flush()
        para.append(s)
    flush()
    return '\n'.join(out)

def inline(s):
    return html.escape(s, quote=False)

en = convert(parts[0], True)
hi = convert(parts[1], False) if len(parts) > 1 else ''
# Only one h1 per page: the Hindi title becomes an h2-level section heading by demoting its headings.
hi = re.sub(r'<(/?)h([1-5])>', lambda m: f'<{m.group(1)}h{int(m.group(2)) + 1}>', hi)
page = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Audiobook Voice Notes setup guide</title>
<link rel="stylesheet" href="css/app.css">
<link rel="icon" href="icons/icon.svg" type="image/svg+xml">
<script>try {{ const t = localStorage.getItem('hashiya-theme'); if (t) document.documentElement.dataset.theme = t; }} catch (e) {{}}</script>
</head>
<body>
<a class="skip-link" href="#hi-guide" lang="hi">हिन्दी गाइड पर जाएँ</a>
<header class="topbar"><p class="app-title"><a href="./" style="color:inherit">Back to Audiobook Voice Notes</a> <span lang="hi">(ऑडियोबुक वॉइस नोट पर वापस जाएँ)</span></p></header>
<main id="main">
<article lang="en">
{en}
</article>
<article lang="hi" id="hi-guide" tabindex="-1">
{hi}
</article>
</main>
</body>
</html>
'''
open(os.path.join(ROOT, 'help.html'), 'w', encoding='utf-8').write(page)
print('help.html written')

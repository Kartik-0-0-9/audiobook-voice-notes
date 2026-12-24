"""Makes small test files in tests/fixtures. Needs Python 3 and ffmpeg.
Run: python3 tools/make-fixtures.py
"""
import os, subprocess, zipfile, wave, struct, math
OUT = os.path.join(os.path.dirname(__file__), '..', 'tests', 'fixtures')
os.makedirs(OUT, exist_ok=True)

def tone_mp3(path, seconds, freq):
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', f'sine=frequency={freq}:duration={seconds}',
                    '-ac', '1', '-ar', '16000', '-b:a', '24k', path], check=True)

for name, secs, f in [('Chapter 1 Introduction.mp3', 30, 300), ('Chapter 2 Plants.mp3', 30, 400), ('Chapter 10 Review.mp3', 12, 500)]:
    tone_mp3(os.path.join(OUT, name), secs, f)

with open(os.path.join(OUT, 'broken.mp3'), 'wb') as fh:
    fh.write(b'This is not really an MP3 file. ' * 200)

tmp = os.path.join(OUT, '_tmp'); os.makedirs(tmp, exist_ok=True)
for i in range(1, 4):
    tone_mp3(os.path.join(tmp, f'aud{i:03}.mp3'), 8, 300 + i * 100)

ncc = """<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Science Class 8</title>
<meta name="dc:title" content="Science Class 8"/></head><body>
<h1 class="title" id="t1"><a href="s001.smil#p1">Science &amp; Technology</a></h1>
<h1 id="h2"><a href="s002.smil#p2">1. Crop Production and Management</a></h1>
<h2 id="h3"><a href="s003.smil#p3">2. Microorganisms: Friend and Foe</a></h2>
</body></html>"""
smil = lambda mp3: f'<smil><body><seq><par id="p"><text src="ncc.html#x"/><audio src="{mp3}" clip-begin="npt=0.000s" clip-end="npt=8.000s" id="a1"/></par></seq></body></smil>'
with zipfile.ZipFile(os.path.join(OUT, 'Science_Class_8_DAISY.zip'), 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('Science_Class_8/ncc.html', ncc)
    # deliberately reversed file numbers vs. reading order, to prove ncc order wins
    z.writestr('Science_Class_8/s001.smil', smil('aud003.mp3'))
    z.writestr('Science_Class_8/s002.smil', smil('aud001.mp3'))
    z.writestr('Science_Class_8/s003.smil', smil('aud002.mp3'))
    for i in range(1, 4):
        z.write(os.path.join(tmp, f'aud{i:03}.mp3'), f'Science_Class_8/aud{i:03}.mp3', compress_type=zipfile.ZIP_STORED if i == 2 else zipfile.ZIP_DEFLATED)

ncx = """<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>
<navPoint id="n1" playOrder="1"><navLabel><text>पाठ 1: हम पंछी उन्मुक्त गगन के</text></navLabel><content src="text/p1.smil#a"/>
  <navPoint id="n1a" playOrder="2"><navLabel><text>Section 1.1</text></navLabel><content src="text/p1.smil#b"/></navPoint>
</navPoint>
<navPoint id="n2" playOrder="3"><navLabel><text>पाठ 2: दादी माँ</text></navLabel><content src="text/p2.smil#a"/></navPoint>
</navMap></ncx>"""
with zipfile.ZipFile(os.path.join(OUT, 'Vasant_1_Class_6.zip'), 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('book.ncx', ncx)
    z.writestr('text/p1.smil', '<smil><body><audio src="../audio/b.mp3" clipBegin="0s"/><audio src="../audio/b.mp3" clipBegin="4s"/><audio src="../audio/c.mp3"/></body></smil>')
    z.writestr('text/p2.smil', '<smil><body><audio src="../audio/a.mp3"/></body></smil>')
    z.write(os.path.join(tmp, 'aud001.mp3'), 'audio/a.mp3')
    z.write(os.path.join(tmp, 'aud002.mp3'), 'audio/b.mp3')
    z.write(os.path.join(tmp, 'aud003.mp3'), 'audio/c.mp3')
    z.writestr('readme.txt', 'not audio')

with zipfile.ZipFile(os.path.join(OUT, 'plain_numbered.zip'), 'w', zipfile.ZIP_DEFLATED) as z:
    z.write(os.path.join(tmp, 'aud001.mp3'), 'Lesson 10.mp3')
    z.write(os.path.join(tmp, 'aud002.mp3'), 'Lesson 2.mp3')

for f in os.listdir(tmp): os.remove(os.path.join(tmp, f))
os.rmdir(tmp)
print('fixtures made in', os.path.abspath(OUT))

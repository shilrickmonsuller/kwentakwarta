"""Rebuilds index.html from the files in src/. Run: python3 build.py"""
import pathlib
R = pathlib.Path(__file__).parent
read = lambda n: (R / 'src' / n).read_text(encoding='utf-8')
js = '\n'.join(read(n) for n in ('helpers.js', 'engine.js', 'store.js', 'app.js'))
assert '</script' not in js
(R / 'index.html').write_text(read('index.html').replace('/*CSS*/', read('styles.css')).replace('/*JS*/', js), encoding='utf-8')

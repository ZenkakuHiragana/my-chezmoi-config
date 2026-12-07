(function () {
  var toc = document.querySelector('.side .toc ol');
  var heads = Array.prototype.slice.call(document.querySelectorAll('main h2[id]'));
  if (toc && heads.length > 1) {
    heads.forEach(function (h) {
      var li = document.createElement('li');
      var a = document.createElement('a');
      a.href = '#' + h.id;
      a.textContent = h.getAttribute('data-short') || h.textContent;
      li.appendChild(a);
      toc.appendChild(li);
    });
    var links = toc.querySelectorAll('a');
    var mark = function () {
      var y = window.scrollY + 120;
      var idx = 0;
      heads.forEach(function (h, i) { if (h.offsetTop <= y) idx = i; });
      Array.prototype.forEach.call(links, function (a, i) { a.classList.toggle('current', i === idx); });
    };
    window.addEventListener('scroll', mark, { passive: true });
    mark();
  } else if (toc) {
    toc.parentNode.style.display = 'none';
  }
  // スキル本文の抜粋（Python 風）を行ごとに組み、字下げを保って折り返し、色を付ける。色がなくても読める。
  var esc = function (s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
  var span = function (cls, s) { return '<span class="' + cls + '">' + esc(s) + '</span>'; };
  var re = /("""|"(?:[^"\\]|\\.)*")|(#.*$)|\b(def|if|else|while|with|and|or|not|break)\b|\b(define|do|condition|context|constraint)(?=\()/g;
  document.querySelectorAll('pre code.py').forEach(function (el) {
    var inTriple = false;
    var lines = el.textContent.replace(/\n$/, '').split('\n');
    var out = lines.map(function (line) {
      var indent = line.match(/^ */)[0].length;
      var rest = line.slice(indent), html = '', last = 0, m;
      if (inTriple) {
        var end = rest.indexOf('"""');
        if (end < 0) return '<span class="ln" style="--i:' + indent + '">' + span('tok-s', rest) + '</span>';
        html += span('tok-s', rest.slice(0, end + 3));
        last = end + 3;
        inTriple = false;
      }
      re.lastIndex = last;
      while ((m = re.exec(rest)) !== null) {
        html += esc(rest.slice(last, m.index));
        if (m[1] === '"""') {
          var close = rest.indexOf('"""', m.index + 3);
          if (close < 0) { html += span('tok-s', rest.slice(m.index)); last = rest.length; inTriple = true; break; }
          html += span('tok-s', rest.slice(m.index, close + 3)); last = close + 3; re.lastIndex = last; continue;
        }
        var cls = m[1] ? 'tok-s' : m[2] ? 'tok-c' : m[3] ? 'tok-k' : 'tok-b';
        html += span(cls, m[0]);
        last = re.lastIndex;
      }
      html += esc(rest.slice(last));
      return '<span class="ln" style="--i:' + indent + '">' + (html || ' ') + '</span>';
    });
    el.innerHTML = out.join('');
    el.parentNode.classList.add('lines');
  });
})();

(function () {
  // 狭い画面で縦に積む表では、各欄に列の見出しを写しておく
  document.querySelectorAll('table.stack').forEach(function (t) {
    var heads = Array.prototype.map.call(t.querySelectorAll('thead th'), function (th) { return th.textContent; });
    t.querySelectorAll('tbody tr').forEach(function (tr) {
      Array.prototype.forEach.call(tr.children, function (td, i) { if (heads[i]) td.setAttribute('data-label', heads[i]); });
    });
  });
})();
